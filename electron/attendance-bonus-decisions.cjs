'use strict';
const { updateAttendanceBranches } = require('./attendance-branch-store.cjs');

// Trả / Tạm giữ / Trừ decisions for payroll bonus lines, stored in
// payrollOverrides[`${empId}_${periodKey}`].bonusDecisions[lineKey].
// One call may cover several lines of one employee/month; they are written
// together or not at all.
const LINE_KEY = /^(packing|sales|bonus:[A-Za-z0-9_.:-]{1,160})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LINES = 100;
// Counted from the day of the hold (Vietnam calendar): released within 10
// days -> full amount; day 11 to 20 -> 50%; after 20 days the hold is
// deducted automatically and can no longer be released. Keep in step with
// HOLD_FULL_DAYS / HOLD_HALF_DAYS in src/lib/payrollBonusDecisions.ts.
const HOLD_FULL_DAYS = 10;
const HOLD_HALF_DAYS = 20;
const HOLD_HALF_RATIO = 0.5;
const DAY_MS = 86400000;

const vietnamDay = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
};
// End (23:59:59.999 Vietnam time) of the day `days` after the hold day.
function holdDayEnd(decision, days) {
  // Legacy holds without decidedAt fall back to their deadline day.
  const start = vietnamDay(decision?.decidedAt || '') || (DAY.test(String(decision?.deadline || '')) ? decision.deadline : '');
  if (!start) return null;
  return Date.parse(`${start}T23:59:59.999+07:00`) + days * DAY_MS;
}
function holdReleaseRatio(decision, nowMs) {
  const fullUntil = holdDayEnd(decision, HOLD_FULL_DAYS);
  const halfUntil = holdDayEnd(decision, HOLD_HALF_DAYS);
  if (fullUntil == null || nowMs <= fullUntil) return 1;
  return nowMs <= halfUntil ? HOLD_HALF_RATIO : 0;
}
function isAutoDeducted(decision, nowMs) {
  if (!decision || decision.action !== 'hold' || decision.resolution) return false;
  return holdReleaseRatio(decision, nowMs) === 0;
}
const fullAmountDeadline = nowDate => vietnamDay(nowDate.getTime() + HOLD_FULL_DAYS * DAY_MS);

function normalizeRequest(payload = {}) {
  const empId = Number(payload.empId);
  const periodKey = String(payload.periodKey || '').trim();
  const rawKeys = Array.isArray(payload.lineKeys) ? payload.lineKeys : [payload.lineKey];
  const lineKeys = rawKeys.map(key => String(key || '').trim());
  const op = String(payload.op || '').trim();
  if (!Number.isSafeInteger(empId) || empId <= 0) throw new Error('Nhân viên không hợp lệ.');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) throw new Error('Kỳ lương không hợp lệ.');
  if (!lineKeys.length || lineKeys.length > MAX_LINES || new Set(lineKeys).size !== lineKeys.length
    || lineKeys.some(key => !LINE_KEY.test(key))) {
    throw new Error('Khoản thưởng không hợp lệ.');
  }
  if (!['pay', 'hold', 'deduct', 'release', 'forfeit'].includes(op)) throw new Error('Thao tác không hợp lệ.');
  const reason = String(payload.reason || '').trim().slice(0, 300);
  const deadline = String(payload.deadline || '').trim();
  if ((op === 'hold' || op === 'deduct') && !reason) throw new Error('Cần nhập lý do.');
  // The hold deadline is no longer chosen by hand: it is set from the hold
  // day (see HOLD_FULL_DAYS). A deadline sent by an older client is ignored.
  // Optional amount/label of each line, stored on holds so open holds can be
  // listed (công nợ tạm giữ) without recomputing older payrolls.
  const lineInfo = {};
  const rawInfo = payload.lineInfo && typeof payload.lineInfo === 'object' && !Array.isArray(payload.lineInfo) ? payload.lineInfo : {};
  for (const key of lineKeys) {
    const info = rawInfo[key];
    if (!info || typeof info !== 'object') continue;
    const amount = Number(info.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000000) throw new Error('Số tiền khoản thưởng không hợp lệ.');
    lineInfo[key] = { amount: Math.round(amount), label: String(info.label || '').trim().slice(0, 120) };
  }
  return { empId, periodKey, lineKeys, op, reason, deadline, lineInfo };
}

async function saveBonusDecision(client, payload, { actor, isMonthLocked, now: nowOverride }) {
  const request = normalizeRequest(payload);
  const overrideKey = `${request.empId}_${request.periodKey}`;
  return updateAttendanceBranches(client, ['payrollOverrides'], data => {
    // A locked month is frozen, except that a bonus still on hold may be
    // settled afterwards (Trả lại by separate transfer, or Trừ).
    const locked = isMonthLocked(data, request.periodKey);
    if (locked && request.op !== 'release' && request.op !== 'forfeit') {
      throw new Error('Kỳ lương này đã khóa. Chỉ còn xử lý Trả lại / Trừ cho khoản đang tạm giữ.');
    }
    const current = data.payrollOverrides;
    if (current != null && (typeof current !== 'object' || Array.isArray(current))) {
      throw new Error('Dữ liệu điều chỉnh lương không hợp lệ. Chưa thực hiện thay đổi.');
    }
    const payrollOverrides = { ...(current || {}) };
    const override = { ...(payrollOverrides[overrideKey] || {}) };
    const decisions = { ...(override.bonusDecisions && typeof override.bonusDecisions === 'object' ? override.bonusDecisions : {}) };
    const nowDate = nowOverride ? new Date(nowOverride) : new Date();
    const now = nowDate.toISOString();
    for (const lineKey of request.lineKeys) {
      const previous = decisions[lineKey];
      if (request.op === 'pay') {
        delete decisions[lineKey];
      } else if (request.op === 'release' || request.op === 'forfeit') {
        if (!previous || previous.action !== 'hold' || previous.resolution) {
          throw new Error('Có khoản không còn ở trạng thái tạm giữ. Hãy mở lại phiếu lương để kiểm tra.');
        }
        if (request.op === 'release' && isAutoDeducted(previous, nowDate.getTime())) {
          throw new Error(`Có khoản đã tạm giữ quá ${HOLD_HALF_DAYS} ngày và đã tự trừ, không thể trả lại.`);
        }
        const ratio = request.op === 'release' ? holdReleaseRatio(previous, nowDate.getTime()) : 0;
        decisions[lineKey] = { ...previous, resolution: request.op === 'release' ? 'released' : 'deducted',
          resolvedAt: now, resolvedBy: actor.username, ...(locked ? { settledAfterLock: true } : {}),
          ...(request.op === 'release' ? { releasedRatio: ratio } : {}) };
      } else {
        decisions[lineKey] = {
          action: request.op, reason: request.reason,
          ...(request.op === 'hold' ? { deadline: fullAmountDeadline(nowDate), ...(request.lineInfo[lineKey] || {}) } : {}),
          decidedAt: now, decidedBy: actor.username,
        };
      }
    }
    if (Object.keys(decisions).length) override.bonusDecisions = decisions;
    else delete override.bonusDecisions;
    override.updatedAt = now;
    override.updatedBy = actor.username;
    payrollOverrides[overrideKey] = override;
    return { patch: { payrollOverrides }, result: { ...request, payrollOverrides } };
  });
}

module.exports = { saveBonusDecision, normalizeBonusDecisionRequest: normalizeRequest, holdReleaseRatio, HOLD_FULL_DAYS, HOLD_HALF_DAYS };
