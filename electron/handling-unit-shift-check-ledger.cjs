'use strict';

// Permanent history of end-of-shift checks (Kiểm cuối ca). The shared
// handling-unit transaction log keeps only the latest 500 operations of the
// whole warehouse, so every check is also copied here in the same transaction.
const LEDGER_KEY = 'handlingUnitShiftCheckHistoryV1';
const LOG_KEY = 'handlingUnitsTransactionsJson';
const MAX_RECORDS = 20000;
const MAX_READ_ROWS = 5000;

const isShiftCheckEntry = entry => /^Kiểm cuối ca/.test(String(entry?.type || ''));
const num = value => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? undefined : Number(value));

function toRecord(entry) {
  const expected = num(entry.expectedQuantity);
  const actual = num(entry.actualQuantity) ?? num(entry.remaining);
  const variance = num(entry.variance) ?? num(entry.quantity) ?? (expected !== undefined && actual !== undefined ? actual - expected : undefined);
  return {
    id: String(entry.id || ''),
    createdAt: String(entry.createdAt || ''),
    unitId: String(entry.unitId || ''),
    sku: String(entry.sku || ''),
    type: String(entry.type || ''),
    expectedQuantity: expected,
    actualQuantity: actual,
    variance,
    reason: entry.reason ? String(entry.reason) : undefined,
    note: entry.note ? String(entry.note) : undefined,
    actor: entry.actor ? String(entry.actor) : undefined,
    reference: entry.reference ? String(entry.reference) : undefined,
    shift: entry.shift ? String(entry.shift) : undefined,
  };
}

const parseArray = value => {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// Newest first, one record per transaction id.
function mergeRecords(...lists) {
  const byId = new Map();
  for (const list of lists) {
    for (const record of list) {
      if (record?.id && !byId.has(record.id)) byId.set(record.id, record);
    }
  }
  return [...byId.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// Called inside the shared transaction writer. `previousLog` is the 500-row
// log before this write; it seeds the ledger the first time it is created.
async function appendShiftCheckLedger(tx, newEntries, previousLog = []) {
  const checks = (Array.isArray(newEntries) ? newEntries : []).filter(isShiftCheckEntry).map(toRecord);
  if (!checks.length) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LEDGER_KEY}))`;
  const row = await tx.appConfig.findUnique({ where: { key: LEDGER_KEY } });
  const existing = row ? parseArray(row.value) : previousLog.filter(isShiftCheckEntry).map(toRecord);
  const value = JSON.stringify(mergeRecords(checks, existing).slice(0, MAX_RECORDS));
  await tx.appConfig.upsert({ where: { key: LEDGER_KEY }, create: { key: LEDGER_KEY, value }, update: { value } });
}

const bangkokDay = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
};

// Read-only. Merges the ledger with checks still in the 500-row log, so
// history is complete even before the first new check creates the ledger.
async function readShiftCheckHistory(client, { from, to } = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if ((from && !day.test(from)) || (to && !day.test(to)) || (from && to && from > to)) {
    throw new Error('Khoảng ngày không hợp lệ.');
  }
  const [ledgerRow, logRow, finalized] = await Promise.all([
    client.appConfig.findUnique({ where: { key: LEDGER_KEY }, select: { value: true } }),
    client.appConfig.findUnique({ where: { key: LOG_KEY }, select: { value: true } }),
    typeof client.appConfig.findMany === 'function'
      ? require('./handling-unit-check-history.cjs').loadAllCheckHistory(client)
      : Promise.resolve([]),
  ]);
  // Finalized check records ("Hoàn tất kiểm") are the complete source; the
  // ledger and the 500-row log add checks they do not hold (e.g. combos).
  const complete = finalized.map(toRecord);
  const sameCheck = (a, b) => a.unitId.toUpperCase() === b.unitId.toUpperCase()
    && Math.abs(Date.parse(a.createdAt) - Date.parse(b.createdAt)) <= 5000;
  const extra = mergeRecords(parseArray(ledgerRow?.value), parseArray(logRow?.value).filter(isShiftCheckEntry).map(toRecord))
    .filter(record => !complete.some(check => sameCheck(check, record)));
  const records = mergeRecords(complete, extra)
    .filter(record => {
      const recordDay = bangkokDay(record.createdAt);
      return (!from || recordDay >= from) && (!to || recordDay <= to);
    });
  return { records: records.slice(0, MAX_READ_ROWS), total: records.length, truncated: records.length > MAX_READ_ROWS };
}

module.exports = { LEDGER_KEY, isShiftCheckEntry, toShiftCheckRecord: toRecord, appendShiftCheckLedger, readShiftCheckHistory };
