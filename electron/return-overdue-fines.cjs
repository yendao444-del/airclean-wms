'use strict';
const { addDays, isRestDay } = require('./attendance-rewards');
const { loadResignedEmployeeCutoffs, isEmployeeResignedOn, normalizeIdentity } = require('./employment-status');
const { readCheckoutDeletedIds } = require('./attendance-checkout-fines.cjs');
const { updateAttendanceBranches } = require('./attendance-branch-store.cjs');

// Automatic backend recording starts here. Earlier months are never backfilled.
const AUTO_RECORD_FROM = '2026-12-01';
const FIRST_AMOUNT = 30000;
const DAILY_INCREMENT = 10000;
const MAX_STAGES = 366;
const CORRECTION_LOG_PREFIX = 'flog-return-overdue-correction-';
const KINDS = {
  return: {
    source: 'returns_overdue', responsible: 'nguyendinhtoan', firstFineAfterDays: 10,
    closed: ['completed', 'complete', 'hoan thanh'],
    type: 'Trả hàng quá hạn',
    fineId: (id, stage, day) => `return-overdue-${id}-stage-${stage}-day10-workday-${day.replace(/-/g, '')}`,
    detail: (record, stage) => `Phiếu ${record.code || `#${record.id}`}${record.orderNumber ? ` - đơn ${record.orderNumber}` : ''} quá 10 ngày chưa Hoàn thành - phạt lần ${stage}`,
  },
  refund: {
    source: 'refunds_overdue', responsible: 'nguyenvankhanh', firstFineAfterDays: 8,
    closed: ['completed', 'complete', 'hoan thanh', 'received', 'da nhan', 'lost', 'mat hang', 'cancelled', 'canceled'],
    type: 'Hàng hoàn quá hạn',
    fineId: (id, stage, day) => `refund-overdue-${id}-stage-${stage}-workday-${day.replace(/-/g, '')}`,
    detail: (record, stage) => {
      const code = record.code || record.orderNumber || `#${record.id}`;
      return `Phiếu ${code}${record.orderNumber && record.orderNumber !== code ? ` - đơn ${record.orderNumber}` : ''} quá 7 ngày chưa nhận hàng - phạt lần ${stage}`;
    },
  },
};

const normalizeStatus = value => String(value || '').trim().toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const bangkokDay = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
};
const nextWorkday = day => {
  let cursor = day;
  while (isRestDay(cursor)) cursor = addDays(cursor, 1);
  return cursor;
};

/** Chargeable days through `untilDay` (inclusive), using calendar-day strings only. */
function overdueStages(kind, openedDay, untilDay) {
  const stages = [];
  let day = nextWorkday(addDays(openedDay, KINDS[kind].firstFineAfterDays));
  while (day <= untilDay && stages.length < MAX_STAGES) {
    stages.push({ stage: stages.length + 1, day, amount: FIRST_AMOUNT + stages.length * DAILY_INCREMENT });
    day = nextWorkday(addDays(day, 1));
  }
  return stages;
}

/** First recorded moment each document reached a closing status. */
function closingTimes(logs) {
  const result = new Map();
  const note = (kind, id, status, at) => {
    if (!KINDS[kind].closed.includes(normalizeStatus(status))) return;
    const key = `${kind}:${Number(id)}`;
    const time = new Date(at);
    if (!result.has(key) || time < result.get(key)) result.set(key, time);
  };
  for (const log of logs || []) {
    const kind = log.module === 'returns' ? 'return' : log.module === 'refunds' ? 'refund' : '';
    if (!kind) continue;
    let changes = null;
    try { changes = JSON.parse(log.changes || 'null'); } catch {}
    if (log.action === 'UPDATE_WORKFLOW_BULK' && Array.isArray(changes)) {
      for (const item of changes) if (item?.field === 'status') note(kind, item.id, item.value, log.timestamp);
      continue;
    }
    const match = String(log.description || '').match(/#(\d+)(?::\s*(.+))?$/);
    if (!match) continue;
    const status = log.action === 'UPDATE_STATUS' ? match[2] : changes?.status;
    if (status) note(kind, match[1], status, log.timestamp);
  }
  return result;
}

/** Admin deletions are final; only the renderer's faulty auto-correction may be undone. */
function deletionState(auditLog, patchDeletedIds = []) {
  const deleted = new Set(patchDeletedIds.map(String));
  const autoRemoved = new Set();
  for (const entry of auditLog || []) {
    if (entry?.action === 'delete' && entry.before?.id) {
      const id = String(entry.before.id);
      if (String(entry.id || '').startsWith(CORRECTION_LOG_PREFIX)) autoRemoved.add(id);
      else deleted.add(id);
    } else if (entry?.restoresDeletedFine === true && entry.after?.id) {
      deleted.delete(String(entry.after.id));
    }
  }
  return { deleted, autoRemoved };
}

// Pure plan. Closed documents without a recorded closing time are reported,
// never charged by guesswork.
function planOverdueFines(data, { records, closings, cutoffs, patchDeletedIds = [], now }) {
  for (const field of ['employees', 'extraFines', 'fineAuditLog', 'lockedPeriods']) {
    if (data?.[field] != null && !Array.isArray(data[field])) throw new Error(`Dữ liệu ${field} không hợp lệ. Chưa ghi phạt.`);
  }
  const today = bangkokDay(now);
  if (!today) throw new Error('Giờ đối soát phiếu quá hạn không hợp lệ.');
  const fines = data.extraFines || [];
  const existingIds = new Set(fines.map(fine => String(fine?.id || '')));
  const { deleted, autoRemoved } = deletionState(data.fineAuditLog, patchDeletedIds);
  const locked = day => (data.lockedPeriods || []).some(period =>
    day >= bangkokDay(period.start) && day <= bangkokDay(period.end));
  const created = [];
  const removed = [];
  const unknown = [];
  for (const record of records) {
    const kind = KINDS[record.kind];
    const employee = (data.employees || []).find(item => normalizeIdentity(item?.username) === kind.responsible);
    if (!employee) continue;
    const openedDay = new Date(record.openedAt).toISOString().slice(0, 10);
    const isClosed = kind.closed.includes(normalizeStatus(record.status));
    const closedAt = isClosed ? closings.get(`${record.kind}:${record.id}`) : null;
    const allStages = overdueStages(record.kind, openedDay, today);

    // An admin date correction moves the deadline. Compare day keys, not
    // timestamps, so a workstation time zone can never invalidate a fine.
    const expectedIds = new Set(allStages.map(item => kind.fineId(record.id, item.stage, item.day)));
    const prefix = `${record.kind}-overdue-${record.id}-stage-`;
    for (const fine of fines) {
      const id = String(fine?.id || '');
      const day = id.match(/-workday-(\d{4})(\d{2})(\d{2})$/)?.slice(1).join('-');
      if (fine?.source === kind.source && id.startsWith(prefix) && day >= AUTO_RECORD_FROM
        && !expectedIds.has(id) && !locked(day)) removed.push(fine);
    }

    const chargeable = allStages.filter(item => item.day >= AUTO_RECORD_FROM);
    if (isClosed && !closedAt) {
      // Untouched since recording began means it closed earlier: not chargeable.
      if (chargeable.length && bangkokDay(record.updatedAt || now) >= AUTO_RECORD_FROM) unknown.push(`${record.kind}:${record.id}`);
      continue;
    }
    const untilDay = closedAt ? bangkokDay(closedAt) : today;
    for (const { stage, day, amount } of chargeable) {
      const id = kind.fineId(record.id, stage, day);
      if (day > untilDay || existingIds.has(id) || deleted.has(id) || locked(day)
        || isEmployeeResignedOn(employee, day, cutoffs)) continue;
      created.push({
        fine: {
          id, empId: Number(employee.id), type: kind.type, detail: kind.detail(record, stage), amount,
          date: new Date(`${day}T00:00:00+07:00`).toISOString(), source: kind.source,
        },
        restored: autoRemoved.has(id),
      });
    }
  }
  return { created, removed, unknown };
}

async function loadOverdueInputs(client) {
  const since = new Date(`${addDays(AUTO_RECORD_FROM, -MAX_STAGES)}T00:00:00Z`);
  const [returns, refunds, logs, clock, cutoffs, patchDeletedIds] = await Promise.all([
    client.return.findMany({ where: { returnDate: { gte: since } }, select: { id: true, returnCode: true, orderNumber: true, returnDate: true, status: true, updatedAt: true } }),
    client.refund.findMany({ where: { refundDate: { gte: since } }, select: { id: true, refundCode: true, orderNumber: true, refundDate: true, status: true, updatedAt: true } }),
    client.activityLog.findMany({
      where: {
        module: { in: ['returns', 'refunds'] },
        action: { in: ['UPDATE', 'UPDATE_STATUS', 'UPDATE_WORKFLOW', 'UPDATE_WORKFLOW_BULK'] },
      },
      select: { module: true, action: true, description: true, changes: true, timestamp: true },
      orderBy: { id: 'asc' },
    }),
    client.$queryRaw`SELECT clock_timestamp() AS now`,
    loadResignedEmployeeCutoffs(client),
    readCheckoutDeletedIds(client),
  ]);
  return {
    records: [
      ...returns.map(row => ({ kind: 'return', id: row.id, code: row.returnCode, orderNumber: row.orderNumber, openedAt: row.returnDate, status: row.status, updatedAt: row.updatedAt })),
      ...refunds.map(row => ({ kind: 'refund', id: row.id, code: row.refundCode, orderNumber: row.orderNumber, openedAt: row.refundDate, status: row.status, updatedAt: row.updatedAt })),
    ],
    closings: closingTimes(logs), cutoffs, patchDeletedIds, now: clock[0].now,
  };
}

async function reconcileOverdueDocumentFines(client, { dryRun = false } = {}) {
  const inputs = await loadOverdueInputs(client);
  return updateAttendanceBranches(client, ['employees', 'extraFines', 'fineAuditLog'], data => {
    const plan = planOverdueFines(data, inputs);
    if (dryRun || (!plan.created.length && !plan.removed.length)) return { patch: {}, result: plan };
    const at = new Date(inputs.now);
    const timestamp = at.toLocaleString('vi-VN', { timeZone: 'Asia/Bangkok' });
    const actor = { timestamp, changedBy: 'system', changedByName: 'Hệ thống' };
    const removedIds = new Set(plan.removed.map(fine => fine.id));
    return {
      patch: {
        extraFines: [...(data.extraFines || []).filter(fine => !removedIds.has(fine?.id)), ...plan.created.map(item => item.fine)],
        fineAuditLog: [...(data.fineAuditLog || []),
          ...plan.removed.map(fine => ({
            ...actor, id: `${CORRECTION_LOG_PREFIX}${fine.id}-${at.getTime()}`, action: 'delete', before: fine,
            note: 'Hệ thống gỡ khoản phạt do admin sửa ngày phiếu làm thay đổi hạn phạt.',
          })),
          ...plan.created.map(({ fine, restored }) => ({
            ...actor, id: `flog-overdue-${fine.id}-${at.getTime()}`, action: 'create', after: fine,
            ...(restored ? { restoresDeletedFine: true } : {}),
            note: restored ? `Ghi lại khoản phạt bị hệ thống gỡ nhầm: ${fine.detail}` : `Tự động ghi nhận phạt ${fine.type}: ${fine.detail}`,
          }))],
      },
      result: plan,
    };
  });
}

/** Managers may edit a document but may not move the date its fine depends on. */
function assertDocumentDateEditable(role, currentDate, nextDate) {
  if (nextDate === undefined || role === 'admin') return;
  const next = new Date(nextDate);
  if (Number.isNaN(next.getTime()) || next.toISOString().slice(0, 10) !== new Date(currentDate).toISOString().slice(0, 10)) {
    throw new Error('Chỉ admin được đổi ngày của phiếu.');
  }
}

module.exports = { AUTO_RECORD_FROM, overdueStages, closingTimes, planOverdueFines, reconcileOverdueDocumentFines, assertDocumentDateEditable };
