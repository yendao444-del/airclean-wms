import dayjs from 'dayjs';

// Admin decisions on individual payroll bonus lines, stored per employee/month
// in payrollOverrides[`${empId}_${YYYY-MM}`].bonusDecisions[lineKey].
// Decisions are made before the period is locked; the lock freezes the result.
export type BonusDecision = {
    action: 'hold' | 'deduct';
    reason: string;
    deadline?: string; // YYYY-MM-DD; for holds, the last day to receive the full amount
    resolution?: 'released' | 'deducted';
    // Share of the held amount paid on release: 1 within 10 days of the hold,
    // 0.5 from day 11 to day 20. The rest is deducted.
    releasedRatio?: number;
    decidedAt?: string;
    decidedBy?: string;
    resolvedAt?: string;
    resolvedBy?: string;
    // Resolved after the period was locked: the money was settled outside
    // that month's payroll (paid by a separate transfer, or written off).
    settledAfterLock?: boolean;
    // Snapshot of the line when it was put on hold, so open holds can be
    // listed across months without recomputing old payrolls.
    amount?: number;
    label?: string;
};
export type BonusDecisionMap = Record<string, BonusDecision>;
export type BonusLineStatus = 'pay' | 'hold' | 'deduct';

export const PACKING_LINE_KEY = 'packing';
export const SALES_LINE_KEY = 'sales';
export const bonusRecordLineKey = (bonusId: string) => `bonus:${bonusId}`;

// Counted from the day the bonus was put on hold: finished within 10 days ->
// the full amount; day 11 to day 20 -> 50%; after 20 days -> nothing (the
// hold is deducted automatically). Keep in step with
// electron/attendance-bonus-decisions.cjs.
export const HOLD_FULL_DAYS = 10;
export const HOLD_HALF_DAYS = 20;
export const HOLD_HALF_RATIO = 0.5;
export type HoldPhase = 'full' | 'half' | 'lost';

export function holdMilestones(decision?: BonusDecision) {
    const start = dayjs(String(decision?.decidedAt || decision?.deadline || ''));
    if (!start.isValid()) return null;
    const day = start.startOf('day');
    return { start: day, fullUntil: day.add(HOLD_FULL_DAYS, 'day').endOf('day'), halfUntil: day.add(HOLD_HALF_DAYS, 'day').endOf('day') };
}

export function holdPhase(decision?: BonusDecision, now: dayjs.Dayjs = dayjs()): HoldPhase {
    const milestones = holdMilestones(decision);
    if (!milestones || !now.isAfter(milestones.fullUntil)) return 'full';
    return now.isAfter(milestones.halfUntil) ? 'lost' : 'half';
}

export const holdReleaseRatio = (decision?: BonusDecision, now: dayjs.Dayjs = dayjs()) =>
    ({ full: 1, half: HOLD_HALF_RATIO, lost: 0 })[holdPhase(decision, now)];

// The moment an unresolved hold is deducted automatically (end of day 20).
export const holdAutoDeductAt = (decision?: BonusDecision) => holdMilestones(decision)?.halfUntil || null;

// Share actually paid for a released hold (older releases paid in full).
export const releasedShare = (decision?: BonusDecision) => {
    const ratio = Number(decision?.releasedRatio);
    return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : 1;
};

// One-line state of an open hold, e.g. "Nhận đủ đến 11/12 · còn 3 ngày".
export function holdDueText(decision?: BonusDecision, now: dayjs.Dayjs = dayjs()) {
    const milestones = holdMilestones(decision);
    if (!milestones) return '';
    const phase = holdPhase(decision, now);
    if (phase === 'lost') return `Quá ${HOLD_HALF_DAYS} ngày · đã mất`;
    const until = phase === 'full' ? milestones.fullUntil : milestones.halfUntil;
    const daysLeft = until.startOf('day').diff(now.startOf('day'), 'day');
    const left = daysLeft <= 0 ? 'hết hôm nay' : `còn ${daysLeft} ngày`;
    return phase === 'full'
        ? `Nhận đủ đến ${until.format('DD/MM')} · ${left}`
        : `Quá ${HOLD_FULL_DAYS} ngày · chỉ nhận 50% đến ${until.format('DD/MM')} · ${left}`;
}

// pay: paid in this payroll (a late release pays only its share). hold: not
// paid in this payroll (waiting, or paid separately after the lock). deduct:
// not paid. An unresolved hold older than 20 days is deducted automatically
// (expired = true); expired on a hold means it is in the 50% stage.
export function bonusLineStatus(decision: BonusDecision | undefined, now: dayjs.Dayjs = dayjs()): { status: BonusLineStatus; expired: boolean } {
    if (!decision) return { status: 'pay', expired: false };
    if (decision.action === 'deduct') return { status: 'deduct', expired: false };
    if (decision.resolution === 'deducted') return { status: 'deduct', expired: false };
    // Released after the lock was paid by a separate transfer: never count it
    // in the month's payroll again, even if the month is later unlocked.
    if (decision.resolution === 'released') return decision.settledAfterLock ? { status: 'hold', expired: false } : { status: 'pay', expired: false };
    const phase = holdPhase(decision, now);
    if (phase === 'lost') return { status: 'deduct', expired: true };
    return { status: 'hold', expired: phase === 'half' };
}

// A hold that still needs an admin decision (not released, deducted or auto-deducted).
export const isOpenHold = (decision?: BonusDecision, now: dayjs.Dayjs = dayjs()) => {
    if (!decision || decision.action !== 'hold' || decision.resolution) return false;
    return holdPhase(decision, now) !== 'lost';
};

export type BonusLine = { key: string; label: string; amount: number };
export type DecidedBonusLine = BonusLine & { status: BonusLineStatus; expired: boolean; paid: number; decision?: BonusDecision; autoDeducted?: boolean };

export function applyBonusDecisions(lines: readonly BonusLine[], decisions: BonusDecisionMap | undefined, now: dayjs.Dayjs = dayjs()): {
    lines: DecidedBonusLine[];
    paid: number;
    held: number;
    deducted: number;
} {
    let paid = 0;
    let held = 0;
    let deducted = 0;
    const decided = lines.map((line) => {
        const decision = decisions?.[line.key];
        const { status, expired } = bonusLineStatus(decision, now);
        const amount = Number(line.amount) || 0;
        // A release after day 10 pays half; the other half is deducted.
        const linePaid = status === 'pay' ? Math.round(amount * releasedShare(decision)) : 0;
        paid += linePaid;
        if (status === 'hold') held += amount;
        if (status === 'deduct') deducted += amount;
        if (status === 'pay') deducted += amount - linePaid;
        return { ...line, amount, status, expired, paid: linePaid, decision };
    });
    return { lines: decided, paid, held, deducted };
}

export function describeBonusDecision(line: Pick<DecidedBonusLine, 'status' | 'expired' | 'decision'>): string {
    const decision = line.decision;
    if (!decision) return '';
    const reason = decision.reason ? `: ${decision.reason}` : '';
    const resolvedOn = decision.resolvedAt ? ` ngày ${dayjs(decision.resolvedAt).format('DD/MM/YYYY')}` : '';
    const share = releasedShare(decision) < 1 ? ` ${Math.round(releasedShare(decision) * 100)}% (trả lại sau ${HOLD_FULL_DAYS} ngày)` : '';
    if (decision.resolution === 'released') return decision.settledAfterLock ? `Đã trả lại riêng${share}${resolvedOn}${reason}` : `Đã trả lại${share} sau tạm giữ${reason}`;
    if (decision.resolution === 'deducted') return `Đã trừ sau tạm giữ${resolvedOn}${reason}`;
    if (line.status === 'hold') return `Tạm giữ từ ${holdMilestones(decision)?.start.format('DD/MM/YYYY') || ''} · ${holdDueText(decision)}${reason}`;
    if (line.status === 'deduct' && decision.action === 'hold' && line.expired) {
        return `Tự trừ do quá ${HOLD_HALF_DAYS} ngày chưa hoàn thành${reason}`;
    }
    if (line.status === 'deduct') return decision.action === 'hold' ? `Đã trừ sau tạm giữ${resolvedOn}${reason}` : `Trừ${reason}`;
    return '';
}

// A locked statement keeps its frozen amounts, but a hold settled after the
// lock must show its current state (Đã trả lại riêng / Đã trừ / Quá hạn).
export function overlayCurrentDecisions<T extends DecidedBonusLine>(lines: readonly T[], decisions: BonusDecisionMap | undefined, now: dayjs.Dayjs = dayjs()): T[] {
    return lines.map((line) => {
        const current = decisions?.[line.key];
        if (!current || line.decision?.action !== 'hold' || current.action !== 'hold') return line;
        const live = bonusLineStatus(current, now);
        // Status stays frozen (amounts never change after the lock); only an
        // auto-deducted hold is shown as deducted.
        return { ...line, decision: current, expired: live.expired, ...(line.status === 'hold' && live.status === 'deduct' && !current.resolution ? { autoDeducted: true } : {}) };
    });
}
