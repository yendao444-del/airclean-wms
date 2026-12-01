import dayjs from 'dayjs';

// Admin decisions on individual payroll bonus lines, stored per employee/month
// in payrollOverrides[`${empId}_${YYYY-MM}`].bonusDecisions[lineKey].
// Decisions are made before the period is locked; the lock freezes the result.
export type BonusDecision = {
    action: 'hold' | 'deduct';
    reason: string;
    deadline?: string; // YYYY-MM-DD, required for hold
    resolution?: 'released' | 'deducted';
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

// Days after the hold deadline during which an admin can still choose
// Trả lại or Trừ. After that the hold is deducted automatically.
export const HOLD_AUTO_DEDUCT_GRACE_DAYS = 5;

export const holdAutoDeductAt = (decision?: BonusDecision) => {
    const deadline = dayjs(String(decision?.deadline || ''));
    return deadline.isValid() ? deadline.endOf('day').add(HOLD_AUTO_DEDUCT_GRACE_DAYS, 'day') : null;
};

// pay: paid in this payroll. hold: not paid in this payroll (waiting, overdue
// within the grace period, or paid separately after the lock). deduct: not
// paid. An unresolved hold more than 5 days past its deadline is deducted
// automatically (expired = true).
export function bonusLineStatus(decision: BonusDecision | undefined, now: dayjs.Dayjs = dayjs()): { status: BonusLineStatus; expired: boolean } {
    if (!decision) return { status: 'pay', expired: false };
    if (decision.action === 'deduct') return { status: 'deduct', expired: false };
    if (decision.resolution === 'deducted') return { status: 'deduct', expired: false };
    // Released after the lock was paid by a separate transfer: never count it
    // in the month's payroll again, even if the month is later unlocked.
    if (decision.resolution === 'released') return decision.settledAfterLock ? { status: 'hold', expired: false } : { status: 'pay', expired: false };
    const deadline = dayjs(String(decision.deadline || ''));
    const autoAt = holdAutoDeductAt(decision);
    if (autoAt && now.isAfter(autoAt)) return { status: 'deduct', expired: true };
    return { status: 'hold', expired: deadline.isValid() && now.isAfter(deadline.endOf('day')) };
}

// A hold that still needs an admin decision (not released, deducted or auto-deducted).
export const isOpenHold = (decision?: BonusDecision, now: dayjs.Dayjs = dayjs()) => {
    if (!decision || decision.action !== 'hold' || decision.resolution) return false;
    const autoAt = holdAutoDeductAt(decision);
    return !(autoAt && now.isAfter(autoAt));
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
        const linePaid = status === 'pay' ? amount : 0;
        paid += linePaid;
        if (status === 'hold') held += amount;
        if (status === 'deduct') deducted += amount;
        return { ...line, amount, status, expired, paid: linePaid, decision };
    });
    return { lines: decided, paid, held, deducted };
}

export function describeBonusDecision(line: Pick<DecidedBonusLine, 'status' | 'expired' | 'decision'>): string {
    const decision = line.decision;
    if (!decision) return '';
    const reason = decision.reason ? `: ${decision.reason}` : '';
    const resolvedOn = decision.resolvedAt ? ` ngày ${dayjs(decision.resolvedAt).format('DD/MM/YYYY')}` : '';
    if (decision.resolution === 'released') return decision.settledAfterLock ? `Đã trả lại riêng${resolvedOn}${reason}` : `Đã trả lại sau tạm giữ${reason}`;
    if (decision.resolution === 'deducted') return `Đã trừ sau tạm giữ${resolvedOn}${reason}`;
    if (line.status === 'hold') return line.expired
        ? `Quá hạn ${dayjs(decision.deadline).format('DD/MM/YYYY')} — tự trừ sau ${holdAutoDeductAt(decision)!.format('DD/MM/YYYY')}${reason}`
        : `Tạm giữ đến ${dayjs(decision.deadline).format('DD/MM/YYYY')}${reason}`;
    if (line.status === 'deduct' && decision.action === 'hold' && line.expired) {
        return `Tự trừ do quá hạn ${HOLD_AUTO_DEDUCT_GRACE_DAYS} ngày (hạn ${dayjs(decision.deadline).format('DD/MM/YYYY')})${reason}`;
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
