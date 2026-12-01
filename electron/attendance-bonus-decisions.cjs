'use strict';
const { updateAttendanceBranches } = require('./attendance-branch-store.cjs');

// Trả / Tạm giữ / Trừ decisions for payroll bonus lines, stored in
// payrollOverrides[`${empId}_${periodKey}`].bonusDecisions[lineKey].
// One call may cover several lines of one employee/month; they are written
// together or not at all.
const LINE_KEY = /^(packing|sales|bonus:[A-Za-z0-9_.:-]{1,160})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LINES = 100;
// Keep in step with HOLD_AUTO_DEDUCT_GRACE_DAYS in src/lib/payrollBonusDecisions.ts.
const HOLD_AUTO_DEDUCT_GRACE_DAYS = 5;

// An unresolved hold more than 5 days past its deadline is deducted
// automatically; it can no longer be released (Trả lại).
function isAutoDeducted(decision, nowMs) {
  if (!decision || decision.action !== 'hold' || decision.resolution || !DAY.test(String(decision.deadline || ''))) return false;
  const endOfDeadline = new Date(`${decision.deadline}T23:59:59.999`);
  endOfDeadline.setDate(endOfDeadline.getDate() + HOLD_AUTO_DEDUCT_GRACE_DAYS);
  return nowMs > endOfDeadline.getTime();
}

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
  if (op === 'hold' && (!DAY.test(deadline) || Number.isNaN(Date.parse(`${deadline}T00:00:00Z`)))) {
    throw new Error('Hạn hoàn thành không hợp lệ.');
  }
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
          throw new Error(`Có khoản đã quá hạn hơn ${HOLD_AUTO_DEDUCT_GRACE_DAYS} ngày và đã tự trừ, không thể trả lại.`);
        }
        decisions[lineKey] = { ...previous, resolution: request.op === 'release' ? 'released' : 'deducted',
          resolvedAt: now, resolvedBy: actor.username, ...(locked ? { settledAfterLock: true } : {}) };
      } else {
        decisions[lineKey] = {
          action: request.op, reason: request.reason,
          ...(request.op === 'hold' ? { deadline: request.deadline, ...(request.lineInfo[lineKey] || {}) } : {}),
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

module.exports = { saveBonusDecision, normalizeBonusDecisionRequest: normalizeRequest };
