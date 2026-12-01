import dayjs from 'dayjs';
import { HOLD_FULL_DAYS, HOLD_HALF_DAYS, holdDueText, releasedShare, type DecidedBonusLine } from './payrollBonusDecisions';

// End-of-payslip summary: A (base) + B (all bonuses earned) − C (fines,
// deductions, deducted bonuses) − D (bonuses on hold) = E. E must equal finalSalary.
export type PayslipSummaryInput = {
    salaryBase?: number;
    packIncome?: number;
    mBonus?: number;
    salesBonus?: number;
    myFines?: number;
    leaveDeduction?: number;
    extraAdjust?: number;
    adjustNote?: string;
    finalSalary?: number;
    bonusLines?: DecidedBonusLine[];
};
export type HoldState = 'open' | 'overdue' | 'released' | 'deducted';
export type SummaryItem = { label: string; amount: number; count: number; note?: string; state?: HoldState };

const num = (value: unknown) => Number(value) || 0;

export function buildPayslipSummary(row: PayslipSummaryInput, opts: { fines?: Array<{ label: string; amount: number; count?: number }> } = {}) {
    const base = num(row.salaryBase);
    const bonusItems: SummaryItem[] = [];
    const addBonus = (label: string, amount: number, count = 1) => {
        if (!amount) return;
        const existing = bonusItems.find(item => item.label === label);
        if (existing) { existing.amount += amount; existing.count += count; } else bonusItems.push({ label, amount, count });
    };
    const heldItems: SummaryItem[] = [];
    const deductedItems: SummaryItem[] = [];
    const lines = Array.isArray(row.bonusLines) ? row.bonusLines : null;
    if (lines) {
        for (const line of lines) {
            const amount = num(line.amount);
            addBonus(line.label || 'Thưởng khác', amount);
            const reason = line.decision?.reason || '';
            if (line.status === 'hold') {
                // Frozen as held in this statement; show how it was settled afterwards.
                const decision = line.decision;
                const on = decision?.resolvedAt ? ` ${dayjs(decision.resolvedAt).format('DD/MM/YYYY')}` : '';
                const state: HoldState = decision?.resolution === 'released' ? 'released' : decision?.resolution === 'deducted' || line.autoDeducted ? 'deducted' : line.expired ? 'overdue' : 'open';
                const share = releasedShare(decision) < 1 ? ` ${Math.round(releasedShare(decision) * 100)}%` : '';
                const status = { open: holdDueText(decision).toLocaleLowerCase('vi'),
                    overdue: holdDueText(decision).toLocaleLowerCase('vi'),
                    released: `đã trả lại riêng${share}${on}`,
                    deducted: line.autoDeducted ? `tự trừ do quá ${HOLD_HALF_DAYS} ngày` : `đã trừ${on}` }[state];
                heldItems.push({ label: line.label, amount, count: 1, state, note: [status, reason].filter(Boolean).join(' · ') });
            }
            if (line.status === 'deduct') deductedItems.push({ label: line.label, amount, count: 1,
                note: [line.expired && line.decision?.action === 'hold' && !line.decision.resolution ? `tự trừ do quá ${HOLD_HALF_DAYS} ngày` : '', reason].filter(Boolean).join(' · ') });
            // Released after day 10: only half was paid, the rest is deducted.
            const unpaid = line.status === 'pay' ? amount - num(line.paid ?? amount) : 0;
            if (unpaid > 0) deductedItems.push({ label: line.label, amount: unpaid, count: 1,
                note: [`trả lại sau ${HOLD_FULL_DAYS} ngày, chỉ nhận ${Math.round(releasedShare(line.decision) * 100)}%`, reason].filter(Boolean).join(' · ') });
        }
    } else {
        // Statements frozen before per-line decisions existed.
        addBonus('Lương năng suất (Đóng gói)', num(row.packIncome));
        addBonus('Thưởng khác', num(row.mBonus));
        addBonus('Thưởng doanh số', num(row.salesBonus));
    }
    const adjust = num(row.extraAdjust);
    if (adjust > 0) addBonus(row.adjustNote ? `Điều chỉnh cộng: ${row.adjustNote}` : 'Điều chỉnh cộng', adjust);
    const bonusTotal = bonusItems.reduce((sum, item) => sum + item.amount, 0);

    const fineItems: SummaryItem[] = (opts.fines || []).filter(item => num(item.amount)).map(item => ({ label: item.label, amount: num(item.amount), count: item.count || 1 }));
    const fineListed = fineItems.reduce((sum, item) => sum + item.amount, 0);
    if (num(row.myFines) && fineListed !== num(row.myFines)) {
        // Fall back to one line when the grouped list does not add up exactly.
        fineItems.length = 0;
        fineItems.push({ label: 'Phạt vi phạm', amount: num(row.myFines), count: 1 });
    }
    const otherDeductions: SummaryItem[] = [];
    if (num(row.leaveDeduction)) otherDeductions.push({ label: 'Khấu trừ nghỉ', amount: num(row.leaveDeduction), count: 1 });
    if (adjust < 0) otherDeductions.push({ label: row.adjustNote ? `Điều chỉnh trừ: ${row.adjustNote}` : 'Điều chỉnh trừ', amount: -adjust, count: 1 });
    const held = heldItems.reduce((sum, item) => sum + item.amount, 0);
    const deducted = deductedItems.reduce((sum, item) => sum + item.amount, 0);
    // C: fines, deductions and deducted bonuses. D: bonuses still on hold (its own line).
    const deductionTotal = num(row.myFines) + otherDeductions.reduce((sum, item) => sum + item.amount, 0) + deducted;

    const net = base + bonusTotal - deductionTotal - held;
    return {
        base, bonusItems, bonusTotal,
        fineItems, otherDeductions, heldItems, deductedItems, held, deducted, deductionTotal,
        net, matchesFinal: Math.round(net) === Math.round(num(row.finalSalary)),
    };
}
