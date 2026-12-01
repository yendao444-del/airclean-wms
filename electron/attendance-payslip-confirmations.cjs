'use strict';
const { updateAttendanceBranches } = require('./attendance-branch-store.cjs');

// "Xác nhận đúng lương": an employee confirms their own payslip of a locked
// month. Stored in attendanceData.payslipConfirmations[`${empId}_${periodKey}`]
// with the lock identity and the confirmed amount, so a later unlock/re-lock
// with a different amount requires a new confirmation.
const FIELDS = ['employees', 'lockedPeriods', 'payslipConfirmations'];

const normalizeUser = value => String(value || '').trim().toLowerCase();
const bangkokMonth = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
};
// The branch store exposes locks as start/end only; together with the stored
// amount this detects an unlock + re-lock that changed the payslip.
const lockIdentity = lock => `${lock?.start || ''}|${lock?.end || ''}`;

async function confirmPayslip(client, payload = {}, { actor, now: nowOverride } = {}) {
  const periodKey = String(payload.periodKey || '').trim();
  const finalSalary = Number(payload.finalSalary);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) throw new Error('Kỳ lương không hợp lệ.');
  if (!Number.isFinite(finalSalary) || Math.abs(finalSalary) > 10000000000) throw new Error('Số tiền xác nhận không hợp lệ.');
  const username = normalizeUser(actor?.username);
  if (!username) throw new Error('Chưa đăng nhập');
  return updateAttendanceBranches(client, FIELDS, data => {
    const employees = Array.isArray(data.employees) ? data.employees : [];
    const employee = employees.find(item => normalizeUser(item?.username) === username);
    if (!employee || !Number.isSafeInteger(Number(employee.id))) {
      throw new Error('Tài khoản này chưa liên kết với nhân viên trong bảng công.');
    }
    const locks = Array.isArray(data.lockedPeriods) ? data.lockedPeriods : [];
    const lock = locks.find(item => item && bangkokMonth(item.start) === periodKey);
    if (!lock) throw new Error('Kỳ lương này chưa được chốt. Chỉ xác nhận được sau khi quản lý chốt lương.');
    const current = data.payslipConfirmations;
    if (current != null && (typeof current !== 'object' || Array.isArray(current))) {
      throw new Error('Dữ liệu xác nhận lương không hợp lệ. Chưa thực hiện thay đổi.');
    }
    const key = `${Number(employee.id)}_${periodKey}`;
    const existing = current?.[key];
    const amount = Math.round(finalSalary);
    if (existing && existing.lockedAt === lockIdentity(lock) && Math.round(Number(existing.finalSalary)) === amount) {
      return { patch: {}, result: { key, confirmation: existing, payslipConfirmations: current, unchanged: true } };
    }
    const confirmation = {
      empId: Number(employee.id),
      username: String(employee.username || actor.username),
      periodKey,
      finalSalary: amount,
      lockedAt: lockIdentity(lock),
      confirmedAt: (nowOverride ? new Date(nowOverride) : new Date()).toISOString(),
    };
    const payslipConfirmations = { ...(current || {}), [key]: confirmation };
    return { patch: { payslipConfirmations }, result: { key, confirmation, payslipConfirmations, unchanged: false } };
  });
}

// Read-only. Months this user confirmed whose locked payslip now shows a
// different amount (unlocked, edited and locked again). While a month is
// unlocked nothing is reported: the employee is asked once it is re-locked.
// loadSnapshot(lock) returns the frozen payroll snapshot ({ rows }) of a lock.
async function findPayslipReconfirmNotices(data = {}, username, loadSnapshot) {
  const user = normalizeUser(username);
  const employees = Array.isArray(data.employees) ? data.employees : [];
  const matches = employees.filter(item => normalizeUser(item?.username) === user);
  if (!user || matches.length !== 1) return [];
  const empId = Number(matches[0].id);
  const locks = Array.isArray(data.lockedPeriods) ? data.lockedPeriods : [];
  const confirmations = data.payslipConfirmations && typeof data.payslipConfirmations === 'object' && !Array.isArray(data.payslipConfirmations)
    ? Object.values(data.payslipConfirmations) : [];
  const notices = [];
  for (const confirmation of confirmations) {
    if (Number(confirmation?.empId) !== empId) continue;
    const lock = locks.find(item => item && bangkokMonth(item.start) === confirmation.periodKey);
    if (!lock) continue;
    let snapshot;
    try { snapshot = await loadSnapshot(lock); } catch { continue; }
    const row = (Array.isArray(snapshot?.rows) ? snapshot.rows : []).find(item => Number(item?.id) === empId);
    if (!row || !Number.isFinite(Number(row.finalSalary))) continue;
    const finalSalary = Math.round(Number(row.finalSalary));
    const confirmedSalary = Math.round(Number(confirmation.finalSalary));
    if (confirmation.lockedAt === lockIdentity(lock) && confirmedSalary === finalSalary) continue;
    notices.push({ periodKey: confirmation.periodKey, confirmedSalary, finalSalary, confirmedAt: confirmation.confirmedAt || null });
  }
  return notices.sort((a, b) => a.periodKey.localeCompare(b.periodKey));
}

module.exports = { confirmPayslip, findPayslipReconfirmNotices, payslipLockIdentity: lockIdentity };
