const LEDGER_KEY = "handlingUnitShiftChecksV1";
// Settled old days move here so every stock movement does not re-read and
// re-write the whole history. Only history views read this key.
const ARCHIVE_KEY = "handlingUnitShiftChecksArchiveV1";
const ARCHIVE_AFTER_DAYS = 30;
const SCOPE_KEY = "handlingUnitShiftScopeV1";
const THRESHOLD_KEY = "handlingUnitShiftThresholdsV1";
const DEFAULT_MIN_THRESHOLD = 10;
// Staff allowed to change the checked products and shifts. Fine rate and the
// minimum level stay admin-only.
const SHIFT_SCOPE_EDITORS = ["nguyendinhtoan"];
const EFFECTIVE_DATE = "2026-10-14";
const FINE_AMOUNT = 100000;
const LEGACY_FINE_AMOUNT = 50000;
// Deadlines before this moment keep the old rate if a fine is written late.
const FINE_AMOUNT_EFFECTIVE_AT = "2026-11-02T00:00:00+07:00";
const MIN_FINE_AMOUNT = 1000;
const MAX_FINE_AMOUNT = 10000000;
const ROTATION = ["nguyendinhtoan", "nguyenvankhanh"];
const SHIFTS = {
  midday: { label: "ca trưa", deadline: "12:30" },
  evening: { label: "ca chiều", deadline: "20:00" },
};
// Days before this date keep their original 19:00 evening deadline.
const EVENING_DEADLINE_CHANGE_DATE = "2026-11-03";
const LEGACY_EVENING_DEADLINE = "19:00";
const SHIFT_KEYS = Object.keys(SHIFTS);
const SHIFT_MODES = {
  morning: ["midday"],
  afternoon: ["evening"],
  both: SHIFT_KEYS,
};
const packing = require("./package-packing.cjs");
const packedComboCheck = require("./packed-combo-check.cjs");
const { isRestDay } = require("./attendance-rewards.js");

function canEditShiftScope(session) {
  return session?.role === "admin" || SHIFT_SCOPE_EDITORS.includes(String(session?.username || "").trim().toLowerCase());
}
function dayKey(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
}
function legacyAssigneeFor(date) {
  const offset = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse("2026-09-29T00:00:00Z")) / 86400000);
  return ROTATION[((offset % ROTATION.length) + ROTATION.length) % ROTATION.length];
}
// From this day the duty stays with the same person after a fined day and
// passes to the other person only after a day without a shift-check fine.
const ASSIGNMENT_RULE_START = "2026-11-07";
function assigneeFor(date, ledger) {
  if (!ledger || date < ASSIGNMENT_RULE_START) return legacyAssigneeFor(date);
  const fined = new Set(Array.isArray(ledger.finedDays) ? ledger.finedDays : []);
  const other = person => ROTATION[(ROTATION.indexOf(person) + 1) % ROTATION.length];
  let previous = new Date(Date.parse(`${ASSIGNMENT_RULE_START}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  let person = legacyAssigneeFor(previous);
  for (let day = ASSIGNMENT_RULE_START; day <= date; day = nextDay(day)) {
    if (!fined.has(previous)) person = other(person);
    previous = day;
  }
  return person;
}
const isPackedCode = code => String(code || "").toUpperCase().startsWith("PACKED:");
function deadlineLabel(date, shift = "evening") {
  if (SHIFTS[shift] && shift !== "evening") return SHIFTS[shift].deadline;
  return date < EVENING_DEADLINE_CHANGE_DATE ? LEGACY_EVENING_DEADLINE : SHIFTS.evening.deadline;
}
function deadlineFor(date, shift = "evening") {
  return new Date(`${date}T${deadlineLabel(date, shift)}:00+07:00`);
}
function shiftForTimestamp(value) {
  return new Date(value) <= deadlineFor(dayKey(value), "midday") ? "midday" : "evening";
}
const currentShift = shiftForTimestamp;
function nextDay(date) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function normalizeRequiredShifts(value) {
  const allowed = Array.isArray(value) ? value.filter(shift => SHIFT_KEYS.includes(shift)) : [];
  return [...new Set(allowed)];
}
function requiredShiftsFor(value, allowedShifts = SHIFT_KEYS) {
  const date = dayKey(value);
  const allowed = normalizeRequiredShifts(allowedShifts);
  // A single selected checkpoint is a recurring daily checkpoint. Keep it on
  // the duty so an afternoon movement in "morning" mode carries to tomorrow
  // instead of silently becoming untracked after today's deadline.
  if (allowed.length === 1) return allowed;
  return SHIFT_KEYS.filter(shift => allowed.includes(shift) && new Date(value) <= deadlineFor(date, shift));
}
function normalizeUnit(unit, date) {
  if (!isRecord(unit) || !Number.isFinite(Date.parse(unit.requiredAt))) {
    throw new Error("Sổ kiểm cuối ca không hợp lệ; cần quản trị viên kiểm tra.");
  }
  const legacy = !unit.shiftChecks;
  const requiredShifts = Array.isArray(unit.requiredShifts) ? unit.requiredShifts : requiredShiftsFor(unit.requiredAt);
  const shiftChecks = { midday: null, evening: null, ...(unit.shiftChecks || {}) };
  // Old single-day confirmations are audit-only before activation. Do not
  // turn a previously completed legacy day into a new missed checkpoint.
  if (legacy && unit.checkedAt) {
    for (const shift of requiredShifts) shiftChecks[shift] = { checkedAt: unit.checkedAt, checkedBy: unit.checkedBy || "", legacy: true };
  }
  return {
    ...unit,
    requiredShifts,
    shiftChecks,
    shiftRequiredAt: { ...Object.fromEntries(requiredShifts.map(shift => [shift, unit.requiredAt])), ...(unit.shiftRequiredAt || {}) },
    missedShifts: { ...(unit.missedShifts || {}) },
  };
}
function parseLedger(row) {
  let data;
  try { data = JSON.parse(row?.value || '{"days":{}}'); } catch { throw new Error("Sổ kiểm cuối ca không hợp lệ; cần quản trị viên kiểm tra."); }
  if (!isRecord(data) || !isRecord(data.days)) throw new Error("Sổ kiểm cuối ca không hợp lệ; cần quản trị viên kiểm tra.");
  for (const [date, day] of Object.entries(data.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRecord(day) || !isRecord(day.units)) throw new Error("Sổ kiểm cuối ca không hợp lệ; cần quản trị viên kiểm tra.");
    for (const [code, unit] of Object.entries(day.units)) day.units[code] = normalizeUnit(unit, date);
  }
  return data;
}
function ensureDuty(ledger, date, code, timestamp, requiredShifts) {
  const day = ledger.days[date] ||= { assignedTo: assigneeFor(date, ledger), units: {} };
  const unit = day.units[code] ||= {
    requiredAt: timestamp, requiredShifts: requiredShifts === undefined ? requiredShiftsFor(timestamp) : [...requiredShifts],
    shiftChecks: { midday: null, evening: null }, shiftRequiredAt: {}, missedShifts: {},
  };
  day.units[code] = normalizeUnit(unit, date);
  return day.units[code];
}
function isOutstanding(unit, shift) {
  return unit.requiredShifts.includes(shift) && !unit.shiftChecks[shift];
}
// Latch deadline outcomes BEFORE processing a later movement/check/resolution.
// A delayed maintenance pass can still charge a missed deadline correctly.
function isShiftClosed(day, shift, at) {
  const closedAt = Date.parse(day?.closedShifts?.[shift]);
  return Number.isFinite(closedAt) && closedAt <= new Date(at).getTime();
}
function freezeDeadlines(ledger, now) {
  for (const [date, day] of Object.entries(ledger.days)) {
    if (date < EFFECTIVE_DATE || date > dayKey(now)) continue;
    for (const [code, raw] of Object.entries(day.units)) {
      const unit = day.units[code] = normalizeUnit(raw, date);
      for (const shift of unit.requiredShifts) {
        const deadline = deadlineFor(date, shift);
        if (new Date(now) <= deadline || new Date(unit.shiftRequiredAt[shift]) > deadline) continue;
        if (isShiftClosed(day, shift, deadline)) continue;
        const checked = unit.shiftChecks[shift]?.checkedAt;
        if (!checked || new Date(checked) > deadline) unit.missedShifts[shift] ||= deadline.toISOString();
      }
    }
  }
}
function carryDuties(ledger, now) {
  const today = dayKey(now);
  // Never synthesize duties for the old, paused policy. Only unresolved new
  // policy duties with a real movement/pending count carry. Merely retaining
  // an opened status is no longer a reason to create a fresh daily obligation.
  const dates = Object.keys(ledger.days).filter(date => date >= EFFECTIVE_DATE && date <= today).sort();
  if (!dates.length) return ledger;
  for (let date = dates[0]; date < today; date = nextDay(date)) {
    for (const [code, raw] of Object.entries(ledger.days[date]?.units || {})) {
      if (isPackedCode(code)) continue;
      const unit = normalizeUnit(raw, date);
      if (!unit.requiredShifts.some(shift => isOutstanding(unit, shift))) continue;
      const requiredAt = unit.activityRequiredAt || new Date(Math.max(Date.parse(unit.requiredAt),
        ...Object.values(unit.shiftRequiredAt).map(value => Date.parse(value) || 0))).toISOString();
      // Older ledgers did not distinguish daily observations from movements.
      // Keep an unresolved PRIOR-day duty conservatively when its buffer has
      // gone, but never carry it past a later physical count. Today's unproven
      // daily observation is removed by observeActiveUnits instead.
      if (!unit.pendingCheck && lastCountAt(ledger, code) >= Date.parse(requiredAt)) continue;
      const next = nextDay(date);
      const nextUnit = ensureDuty(ledger, next, code, new Date(`${next}T00:00:00+07:00`).toISOString(), unit.requiredShifts);
      nextUnit.activityRequiredAt = requiredAt;
      if (unit.pendingCheck) nextUnit.pendingCheck = true;
      if (unit.requiresPhysicalCheck) nextUnit.requiresPhysicalCheck = true;
    }
  }
  return ledger;
}
const isRequired = entry => {
  const type = String(entry?.type || "");
  if (/^chuyển chờ xuất kho TMDT/i.test(type) && !String(entry?.unitId || "").toUpperCase().startsWith("PACKED:") && Number(entry?.remaining) <= 0) return false;
  return /^(khui kiện|hoàn xuất TMDT|hoàn từ đóng gói sẵn|chuyển đóng gói sẵn|chuyển khu đóng gói|chuyển hàng lẻ|chuyển chờ xuất kho|chuyển khu kiểm hàng|lấy hàng|rút hàng|chờ kiểm chốt hết kiện|gộp kiện - chuyển đi|gộp hàng hoàn - chuyển đi|nhận gộp kiện|nhận gộp hàng hoàn)/i.test(type);
};
const isCompleted = entry => /^(kiểm cuối ca|kiểm khớp - chốt hết kiện|kiểm lệch - cập nhật tồn thực tế)/i.test(String(entry?.type || ""));
function resolveCode(ledger, code, timestamp, actor, resolution) {
  for (const [date, day] of Object.entries(ledger.days)) {
    if (!day.units[code] || date > dayKey(timestamp)) continue;
    const unit = day.units[code] = normalizeUnit(day.units[code], date);
    for (const shift of unit.requiredShifts) {
      unit.shiftChecks[shift] ||= { checkedAt: timestamp, checkedBy: actor, resolution };
    }
    unit.checkedAt ||= timestamp;
    unit.resolution = resolution;
  }
}
function applyEvents(ledger, entries, options = {}) {
  const requirementsFor = typeof options.requiredShiftsForAt === "function"
    ? options.requiredShiftsForAt
    : timestamp => requiredShiftsFor(timestamp, options.requiredShifts || SHIFT_KEYS);
  for (const entry of [...entries].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))) {
    const code = String(entry?.unitId || "").trim().toUpperCase();
    const date = dayKey(entry.createdAt);
    if (!code || !date || isPackedCode(code)) continue;
    const timestamp = new Date(entry.createdAt).toISOString();
    carryDuties(ledger, timestamp);
    freezeDeadlines(ledger, timestamp);
    const type = String(entry.type || "");
    const autoEmpty = /^chuyển chờ xuất kho TMDT/i.test(type) && !code.startsWith("PACKED:") && Number(entry.remaining) <= 0;
    const syncEmpty = /^đồng bộ (kiện|đóng sẵn) theo tồn phần mềm/i.test(type) && Number(entry.remaining) === 0 && entry.status !== "pending_check";
    const autoReturnEmpty = type === "Tự động gộp hàng hoàn - chuyển đi" && Number(entry.remaining) === 0 && entry.status === "empty";
    if (autoEmpty || syncEmpty || autoReturnEmpty || type === "Xóa kiện") {
      resolveCode(ledger, code, timestamp, String(entry.actor || "System"), autoReturnEmpty ? "auto-return-merged" : syncEmpty ? "software-sync-empty" : autoEmpty ? "auto-empty-tmdt" : "deleted");
    } else if (isRequired(entry)) {
      const requiredShifts = requirementsFor(timestamp);
      const unit = ensureDuty(ledger, date, code, timestamp, requiredShifts);
      unit.activityRequiredAt = timestamp;
      if (entry.requiresPhysicalCheck === true) unit.requiresPhysicalCheck = true;
      for (const shift of requiredShifts) {
        if (!unit.requiredShifts.includes(shift)) unit.requiredShifts.push(shift);
        unit.shiftRequiredAt[shift] = timestamp;
        unit.shiftChecks[shift] = null;
      }
    } else if (isCompleted(entry)) {
      // Counts are assigned from trusted server time, not a client timestamp.
      // A manual check may precede the first maintenance observation. Record
      // it now so that observation cannot make an already-counted ca due again.
      if (!["sealed", "Nguyên niêm phong", "empty"].includes(entry.status)) {
        ensureDuty(ledger, date, code, timestamp);
      }
      for (const [oldDate, day] of Object.entries(ledger.days)) {
        if (oldDate > date || !day.units[code]) continue;
        const unit = day.units[code] = normalizeUnit(day.units[code], oldDate);
        // One physical count covers every movement before it, including a
        // later checkpoint with no new movement. Future movements reopen it.
        const completed = unit.requiredShifts;
        for (const key of completed) {
          if (!unit.requiredShifts.includes(key) || timestamp < unit.shiftRequiredAt[key]) continue;
          unit.shiftChecks[key] ||= { checkedAt: timestamp, checkedBy: String(entry.actor || "") };
        }
        unit.pendingCheck = false;
      }
      if (Number(entry.remaining) === 0 && entry.status === "empty") resolveCode(ledger, code, timestamp, String(entry.actor || ""), "counted-empty");
    } else if (type === "Tách kiện" && entry.childUnitCodes?.length) {
      // Retain parent duties/fines for audit; children start only from this
      // split timestamp, never inherit a deadline that already passed.
      resolveCode(ledger, code, timestamp, String(entry.actor || ""), "split");
      if (ledger.days[date]?.units[code]) for (const child of entry.childUnitCodes) {
        ensureDuty(ledger, date, String(child).toUpperCase(), timestamp).activityRequiredAt = timestamp;
      }
    }
  }
  return ledger;
}
function relevantEvent(entry) {
  return isRequired(entry) || isCompleted(entry) || /^(chuyển chờ xuất kho TMDT|đồng bộ (kiện|đóng sẵn) theo tồn phần mềm)/i.test(String(entry.type || "")) || ["Tách kiện", "Xóa kiện", "Tự động gộp hàng hoàn - chuyển đi"].includes(entry.type);
}
async function recordShiftEvents(tx, entries) {
  if (!entries.some(relevantEvent)) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LEDGER_KEY}))`;
  const ledger = parseLedger(await tx.appConfig.findUnique({ where: { key: LEDGER_KEY } }));
  const scope = await readShiftScope(tx);
  applyShiftModeToDuties(ledger, scope);
  applyEvents(ledger, entries, { requiredShiftsForAt: timestamp => requiredShiftsAt(scope, timestamp) });
  const value = JSON.stringify(ledger);
  await tx.appConfig.upsert({ where: { key: LEDGER_KEY }, create: { key: LEDGER_KEY, value }, update: { value } });
}
// Moves units of days older than ARCHIVE_AFTER_DAYS into the archive ledger.
// Units still flagged pendingCheck/requiresPhysicalCheck stay, because
// mandatoryCodes/observeActiveUnits read those flags across all days. Fines
// for archived days already exist: reconcile only ever adds fines, and
// finedDays is derived from attendance data, not from ledger days.
function splitArchivableDays(ledger, now) {
  const cutoff = dayKey(new Date(new Date(now).getTime() - ARCHIVE_AFTER_DAYS * 86400000));
  const archived = {};
  if (!cutoff) return archived;
  for (const [date, day] of Object.entries(ledger.days)) {
    if (date >= cutoff) continue;
    const moved = {};
    for (const [code, unit] of Object.entries(day.units)) {
      if (unit?.pendingCheck || unit?.requiresPhysicalCheck) continue;
      moved[code] = unit;
      delete day.units[code];
    }
    if (!Object.keys(moved).length) continue;
    archived[date] = { ...day, units: moved };
    if (!Object.keys(day.units).length) delete ledger.days[date];
  }
  return archived;
}
async function archiveOldDays(tx, ledger, now) {
  const archived = splitArchivableDays(ledger, now);
  if (!Object.keys(archived).length) return 0;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ARCHIVE_KEY}))`;
  const row = await tx.appConfig.findUnique({ where: { key: ARCHIVE_KEY } });
  let archive;
  try { archive = JSON.parse(row?.value || '{"days":{}}'); } catch { throw new Error("Sổ lưu kiểm cuối ca không hợp lệ; cần quản trị viên kiểm tra."); }
  if (!isRecord(archive) || !isRecord(archive.days)) throw new Error("Sổ lưu kiểm cuối ca không hợp lệ; cần quản trị viên kiểm tra.");
  for (const [date, day] of Object.entries(archived)) {
    const existing = archive.days[date];
    archive.days[date] = existing ? { ...existing, ...day, units: { ...existing.units, ...day.units } } : day;
  }
  const value = JSON.stringify(archive);
  await tx.appConfig.upsert({ where: { key: ARCHIVE_KEY }, create: { key: ARCHIVE_KEY, value }, update: { value } });
  return Object.keys(archived).length;
}
function lastCountAt(ledger, code) {
  return Math.max(0, ...Object.values(ledger.days).flatMap(day =>
    Object.values(day.units[code]?.shiftChecks || {}).map(check => Date.parse(check?.checkedAt) || 0)));
}

function unitCapacity(unit) {
  const isReturn = String(unit.packagingName || "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase().includes("hang hoan");
  // Normal legacy packages (above the 500 limit) were capped to 300 without rewriting their
  // original capacity. Returned stock remains aggregated without that cap.
  return isReturn ? Number(unit.initialQuantity) : Number(unit.initialQuantity) > 500 ? 300 : Number(unit.initialQuantity);
}
// Observe pending counts, and retain only duties backed by an actual movement.
// Legacy daily observations have no activity marker; recover evidence from the
// movement buffer, without replaying checks or overwriting historical fines.
async function observeActiveUnits(tx, ledger, now, configuredShifts = SHIFT_KEYS) {
  if (dayKey(now) < EFFECTIVE_DATE) return;
  // An explicit loose repack proves physical opening even at its new full
  // quantity; legacy full rows with only a stale opened status stay excluded.
  const repackedChecks = new Set(Object.values(ledger.days).flatMap(day =>
    Object.entries(day.units).filter(([, unit]) => unit.requiresPhysicalCheck).map(([code]) => code)));
  const activeRows = await tx.handlingUnit.findMany({
    where: { status: { in: ["opened", "pending_check"] } },
    select: { code: true, status: true, remainingQuantity: true, initialQuantity: true, packagingName: true },
  });
  const eventsRow = await tx.appConfig.findUnique({ where: { key: 'handlingUnitsTransactionsJson' } });
  let events;
  try { events = JSON.parse(eventsRow?.value || '[]'); } catch { throw new Error('Lịch sử biến động kiện không hợp lệ.'); }
  if (!Array.isArray(events)) throw new Error('Lịch sử biến động kiện không hợp lệ.');
  const today = dayKey(now);
  for (const entry of events) {
    if (!isRequired(entry) || !Number.isFinite(Date.parse(entry.createdAt)) || new Date(entry.createdAt) > new Date(now)) continue;
    const date = dayKey(entry.createdAt);
    if (date < EFFECTIVE_DATE) continue;
    const code = String(entry.unitId || '').trim().toUpperCase();
    const existing = ledger.days[date]?.units[code];
    if (!existing && (date !== today || lastCountAt(ledger, code) >= Date.parse(entry.createdAt))) continue;
    const duty = existing || ensureDuty(ledger, date, code, entry.createdAt);
    if (!duty.activityRequiredAt || Date.parse(duty.activityRequiredAt) < Date.parse(entry.createdAt)) duty.activityRequiredAt = entry.createdAt;
  }
  carryDuties(ledger, now);
  const activeUnits = activeRows.filter(unit => {
    const capacity = unitCapacity(unit);
    return unit.status === "pending_check"
      || repackedChecks.has(String(unit.code).toUpperCase())
      || !Number.isFinite(Number(unit.remainingQuantity))
      || !Number.isFinite(capacity)
      || Number(unit.remainingQuantity) < capacity;
  });
  const inventory = packing.decodeInventory(await tx.appConfig.findUnique({ where: { key: packing.INVENTORY_KEY } }));
  const packed = inventory.lots.filter(lot => ["submitted", "ready", "issued"].includes(lot.status) && lot.packedQty - (lot.issuedQty || 0) > 0);
  // Pre-packed combos are no longer counted at the end of a shift.
  void packed;
  const codes = new Set(activeUnits.map(unit => unit.code.toUpperCase()));
  const date = dayKey(now);
  // If a stale ledger still mentions a sealed/retired package, the current
  // physical state wins for today's checklist. Prior deadline facts remain.
  for (const [code, unit] of Object.entries(ledger.days[date]?.units || {})) {
    const pending = activeRows.some(row => row.status === 'pending_check' && row.code.toUpperCase() === code);
    unit.pendingCheck = pending;
    if (!codes.has(code) || (!pending && !unit.activityRequiredAt && !unit.requiresPhysicalCheck)) {
      unit.requiredShifts = [];
    } else if (!pending && unit.activityRequiredAt && lastCountAt(ledger, code) >= Date.parse(unit.activityRequiredAt)) {
      const checkedAt = new Date(lastCountAt(ledger, code)).toISOString();
      for (const shift of unit.requiredShifts) unit.shiftChecks[shift] ||= { checkedAt, resolution: 'already-counted' };
    }
  }
  for (const unit of activeUnits) {
    if (unit.status !== 'pending_check') continue;
    const code = unit.code.toUpperCase();
    const duty = ensureDuty(ledger, date, code, new Date(now).toISOString(), configuredShifts);
    if (!duty.requiredShifts.length) {
      duty.requiredShifts = requiredShiftsFor(now, configuredShifts);
      if (!duty.requiredShifts.length) duty.requiredShifts = [...normalizeRequiredShifts(configuredShifts)];
      for (const shift of duty.requiredShifts) duty.shiftRequiredAt[shift] = new Date(now).toISOString();
    }
    duty.pendingCheck = true;
    if (repackedChecks.has(code)) duty.requiresPhysicalCheck = true;
  }
}
// Admin-selected products that must be counted. History is kept so a later
// change never creates or removes fines for a deadline that already passed.
// productIds === null means every product (the original policy).
function parseScope(row) {
  let data;
  try { data = JSON.parse(row?.value || '{"history":[]}'); } catch { data = { history: [] }; }
  const history = (Array.isArray(data?.history) ? data.history : []).filter(entry =>
    isRecord(entry) && Number.isFinite(Date.parse(entry.effectiveAt))
    && (entry.productIds === null || Array.isArray(entry.productIds)));
  return { history: history.sort((a, b) => Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt)) };
}
function latestScopeEntry(scope, at) {
  let entry = null;
  for (const candidate of scope.history) if (Date.parse(candidate.effectiveAt) <= new Date(at).getTime()) entry = candidate;
  return entry;
}
function scopeAt(scope, at) {
  const entry = latestScopeEntry(scope, at);
  return entry?.productIds ? new Set(entry.productIds.map(Number)) : null;
}
function configuredShiftsAt(scope, at) {
  const entry = latestScopeEntry(scope, at);
  return SHIFT_MODES[entry?.shiftMode] ? SHIFT_MODES[entry.shiftMode] : SHIFT_KEYS;
}
function requiredShiftsAt(scope, at) {
  const entry = latestScopeEntry(scope, at);
  const configured = configuredShiftsAt(scope, at);
  const due = requiredShiftsFor(at, configured);
  // An explicitly saved schedule is recurring. If today's selected deadline
  // has passed, keep the duty so carry-over places it on the next day.
  return due.length || !SHIFT_MODES[entry?.shiftMode] ? due : [...configured];
}
// Staff may count from these times on each day; late counts after the
// deadline stay allowed. Admins are not limited.
const SHIFT_OPEN_TIMES = { midday: "10:30", evening: "17:00" };
function shiftCheckOpensAt(scope, now = new Date()) {
  const date = dayKey(now);
  return new Date(Math.min(...configuredShiftsAt(scope, now)
    .map(shift => Date.parse(`${date}T${SHIFT_OPEN_TIMES[shift]}:00+07:00`))));
}
function isShiftCheckOpen(scope, now = new Date()) {
  return new Date(now) >= shiftCheckOpensAt(scope, now);
}
// The saved shift mode governs every open duty, including duties carried over
// from before the mode changed. Deadlines already missed stay as history.
function applyShiftModeToDuties(ledger, scope) {
  for (const [date, day] of Object.entries(ledger.days)) {
    if (date < EFFECTIVE_DATE) continue;
    for (const [code, raw] of Object.entries(day.units)) {
      const unit = day.units[code] = normalizeUnit(raw, date);
      unit.requiredShifts = unit.requiredShifts.filter(shift =>
        unit.missedShifts[shift] || configuredShiftsAt(scope, deadlineFor(date, shift)).includes(shift));
    }
  }
  return ledger;
}
function validFineAmount(value) {
  return Number.isSafeInteger(value) && value >= MIN_FINE_AMOUNT && value <= MAX_FINE_AMOUNT;
}
// The rate saved at the deadline applies, so a later change never reprices a
// deadline that already passed.
function fineAmountAt(scope, at) {
  const time = new Date(at).getTime();
  let amount = null;
  for (const entry of scope.history) {
    if (Date.parse(entry.effectiveAt) <= time && validFineAmount(entry.fineAmount)) amount = entry.fineAmount;
  }
  if (amount !== null) return amount;
  return time >= Date.parse(FINE_AMOUNT_EFFECTIVE_AT) ? FINE_AMOUNT : LEGACY_FINE_AMOUNT;
}
async function readShiftScope(tx) {
  return parseScope(await tx.appConfig.findUnique({ where: { key: SCOPE_KEY } }));
}
async function saveShiftScope(tx, productIds, actor, now = new Date(), shiftMode = "both", fineAmount) {
  if (productIds !== null && (!Array.isArray(productIds)
    || productIds.some(id => !Number.isSafeInteger(Number(id)) || Number(id) <= 0))) {
    throw new Error("Danh sách sản phẩm cần kiểm không hợp lệ.");
  }
  if (!SHIFT_MODES[shiftMode]) throw new Error("Ca kiểm cuối ca không hợp lệ.");
  if (fineAmount !== undefined && !validFineAmount(fineAmount)) {
    throw new Error(`Mức phạt phải là số nguyên từ ${MIN_FINE_AMOUNT.toLocaleString("vi-VN")}đ đến ${MAX_FINE_AMOUNT.toLocaleString("vi-VN")}đ.`);
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${SCOPE_KEY}))`;
  const scope = await readShiftScope(tx);
  const entry = {
    effectiveAt: new Date(now).toISOString(),
    productIds: productIds === null ? null : [...new Set(productIds.map(Number))].sort((a, b) => a - b),
    shiftMode,
    fineAmount: fineAmount === undefined ? fineAmountAt(scope, now) : fineAmount,
    updatedBy: String(actor || ""),
  };
  const value = JSON.stringify({ history: [...scope.history, entry].slice(-200) });
  await tx.appConfig.upsert({ where: { key: SCOPE_KEY }, create: { key: SCOPE_KEY, value }, update: { value } });
  return entry;
}
// PACKED combos and rows without a product mapping keep the original policy.
async function productIdsByCode(tx, codes) {
  const physical = [...new Set(codes)].filter(code => !code.startsWith("PACKED:"));
  if (!physical.length) return new Map();
  const rows = await tx.handlingUnit.findMany({
    where: { code: { in: physical, mode: "insensitive" } }, select: { code: true, productId: true },
  });
  return new Map(rows.map(row => [String(row.code).toUpperCase(), Number(row.productId)]));
}
// Per-product "count when a package is down to N%" levels. History is kept for
// audit, and so a later change never reprices a deadline that already passed.
function parseThresholds(row) {
  let data;
  try { data = JSON.parse(row?.value || "{}"); } catch { data = {}; }
  const history = (Array.isArray(data?.history) ? data.history : []).filter(entry =>
    isRecord(entry) && Number.isFinite(Date.parse(entry.effectiveAt))
    && Number.isSafeInteger(entry.productId) && Number.isSafeInteger(entry.percent));
  return {
    minPercent: Number.isSafeInteger(data?.minPercent) ? data.minPercent : DEFAULT_MIN_THRESHOLD,
    history: history.sort((a, b) => Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt)),
  };
}
async function readShiftThresholds(tx) {
  return parseThresholds(await tx.appConfig.findUnique({ where: { key: THRESHOLD_KEY } }));
}
function thresholdEntryAt(thresholds, productId, at) {
  const time = new Date(at).getTime();
  let found = null;
  for (const entry of thresholds.history) {
    if (entry.productId === productId && Date.parse(entry.effectiveAt) <= time) found = entry;
  }
  return found;
}
function isAboveThreshold(remaining, capacity, percent) {
  return remaining !== null && Number.isFinite(Number(remaining)) && Number.isFinite(capacity) && capacity > 0
    && Number(remaining) > capacity * percent / 100;
}
async function saveShiftThreshold(tx, productId, percent, actor, { isAdmin = false, now = new Date() } = {}) {
  if (!Number.isSafeInteger(productId) || productId <= 0) throw new Error("Sản phẩm không hợp lệ.");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${THRESHOLD_KEY}))`;
  const thresholds = await readShiftThresholds(tx);
  const lowest = isAdmin ? 1 : thresholds.minPercent;
  if (!Number.isSafeInteger(percent) || percent < lowest || percent > 100) {
    throw new Error(`Mức cần kiểm phải là số nguyên từ ${lowest}% đến 100%.`);
  }
  const entry = { effectiveAt: new Date(now).toISOString(), productId, percent, updatedBy: String(actor || "") };
  const value = JSON.stringify({ minPercent: thresholds.minPercent, history: [...thresholds.history, entry].slice(-2000) });
  await tx.appConfig.upsert({ where: { key: THRESHOLD_KEY }, create: { key: THRESHOLD_KEY, value }, update: { value } });
  return entry;
}
async function saveShiftMinThreshold(tx, minPercent) {
  if (!Number.isSafeInteger(minPercent) || minPercent < 1 || minPercent > 100) {
    throw new Error("Mức tối thiểu phải là số nguyên từ 1% đến 100%.");
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${THRESHOLD_KEY}))`;
  const thresholds = await readShiftThresholds(tx);
  const value = JSON.stringify({ minPercent, history: thresholds.history });
  await tx.appConfig.upsert({ where: { key: THRESHOLD_KEY }, create: { key: THRESHOLD_KEY, value }, update: { value } });
}
// Physical rows for fine evaluation; PACKED combos have no level and stay due.
async function unitInfoByCode(tx, codes) {
  const physical = [...new Set(codes)].filter(code => !code.startsWith("PACKED:"));
  if (!physical.length) return new Map();
  const rows = await tx.handlingUnit.findMany({
    where: { code: { in: physical, mode: "insensitive" } },
    select: { code: true, productId: true, initialQuantity: true, packagingName: true },
  });
  return new Map(rows.map(row => [String(row.code).toUpperCase(), { productId: Number(row.productId), capacity: unitCapacity(row) }]));
}
function mandatoryCodes(ledger) {
  return new Set(Object.values(ledger.days).flatMap(day => Object.entries(day.units)
    .filter(([, unit]) => unit.pendingCheck || unit.requiresPhysicalCheck).map(([code]) => code)));
}
// A duty counts at a deadline only when that package's balance, as last logged
// before the deadline, was at or below its level. Unknown data stays due.
function thresholdFilter(thresholds, unitInfo, events, mandatory) {
  const logged = new Map();
  for (const entry of events) {
    const code = String(entry?.unitId || "").trim().toUpperCase();
    const time = Date.parse(entry?.createdAt);
    if (!code || !Number.isFinite(time) || entry.remaining === undefined) continue;
    if (!logged.has(code)) logged.set(code, []);
    logged.get(code).push({ time, remaining: entry.remaining });
  }
  return (code, at) => {
    const info = unitInfo.get(code);
    if (!info || mandatory.has(code)) return true;
    const level = thresholdEntryAt(thresholds, info.productId, at);
    if (!level) return true;
    const time = new Date(at).getTime();
    let latest = null;
    for (const item of logged.get(code) || []) {
      if (item.time <= time && (!latest || item.time >= latest.time)) latest = item;
    }
    return !latest || !isAboveThreshold(latest.remaining, info.capacity, level.percent);
  };
}
// Today's opened packages still above their level: hidden from the checklist.
async function readExemptCodes(tx, ledger, thresholds, now) {
  if (!thresholds.history.length) return [];
  const rows = await tx.handlingUnit.findMany({
    where: { status: "opened" },
    select: { code: true, status: true, productId: true, remainingQuantity: true, initialQuantity: true, packagingName: true },
  });
  const mandatory = mandatoryCodes(ledger);
  return rows.flatMap(row => {
    const code = String(row.code).toUpperCase();
    const level = thresholdEntryAt(thresholds, Number(row.productId), now);
    return row.status === "opened" && level && !mandatory.has(code)
      && isAboveThreshold(row.remainingQuantity, unitCapacity(row), level.percent) ? [code] : [];
  });
}
function scopeFilter(scope, productIds) {
  return (code, at) => {
    const allowed = scopeAt(scope, at);
    if (!allowed) return true;
    const productId = productIds.get(code);
    return productId === undefined || allowed.has(productId);
  };
}
function policySnapshot(ledger, now = new Date(), inScope = () => true, scope = { history: [] }, thresholds = { history: [], minPercent: DEFAULT_MIN_THRESHOLD }, exemptCodes = []) {
  carryDuties(ledger, now);
  const date = dayKey(now);
  // Show the checkpoint the saved mode requires, not the one the clock falls in:
  // an afternoon-only day counts toward 20:00 even in the morning.
  const clockShift = currentShift(now);
  const allowedShifts = configuredShiftsAt(scope, now);
  const shift = allowedShifts.includes(clockShift) ? clockShift : allowedShifts[0];
  const shiftDeadline = shift !== clockShift && new Date(now) > deadlineFor(date, shift)
    ? deadlineFor(nextDay(date), shift) : deadlineFor(date, shift);
  const exempt = new Set(exemptCodes);
  const outstanding = [];
  const trackedCodes = new Set();
  for (const day of Object.values(ledger.days)) for (const code of Object.keys(day.units)) trackedCodes.add(code);
  for (const [code, raw] of Object.entries(ledger.days[date]?.units || {})) {
    if (isPackedCode(code) || isShiftClosed(ledger.days[date], shift, now)) continue;
    const unit = normalizeUnit(raw, date);
    if (isOutstanding(unit, shift) && inScope(code, now) && !exempt.has(code)) outstanding.push({ code, requiredAt: unit.shiftRequiredAt[shift], date,
      ...(unit.requiresPhysicalCheck ? { requiresPhysicalCheck: true } : {}) });
  }
  const latestScope = latestScopeEntry(scope, now);
  const shiftMode = SHIFT_MODES[latestScope?.shiftMode] ? latestScope.shiftMode : "both";
  const checkThresholds = {};
  for (const entry of thresholds.history) {
    if (Date.parse(entry.effectiveAt) <= new Date(now).getTime()) checkThresholds[entry.productId] = entry;
  }
  return {
    date, scopeEditors: SHIFT_SCOPE_EDITORS, effectiveDate: EFFECTIVE_DATE, fineAmount: fineAmountAt(scope, now),
    assignedTo: ledger.days[date]?.assignedTo || assigneeFor(date, ledger), nextAssignedTo: assigneeFor(nextDay(date), ledger),
    shiftClosedAt: ledger.days[date]?.closedShifts?.[shift] || null,
    currentShift: shift, shiftLabel: SHIFTS[shift].label,
    deadline: shiftDeadline.toISOString(),
    checkOpensAt: shiftCheckOpensAt(scope, now).toISOString(),
    deadlines: Object.fromEntries(SHIFT_KEYS.map(key => [key, deadlineFor(date, key).toISOString()])),
    outstanding, trackedCodes: [...trackedCodes], todayRemaining: outstanding.length,
    checkProductIds: latestScope?.productIds ?? null,
    checkShiftMode: shiftMode,
    checkScopeUpdatedBy: latestScope?.updatedBy || "",
    checkScopeUpdatedAt: latestScope?.effectiveAt || "",
    checkThresholds, checkThresholdMin: thresholds.minPercent, exemptCodes: [...exempt],
  };
}
async function readShiftPolicy(tx, now = new Date()) {
  const ledger = parseLedger(await tx.appConfig.findUnique({ where: { key: LEDGER_KEY } }));
  const scope = await readShiftScope(tx);
  carryDuties(applyShiftModeToDuties(ledger, scope), now);
  await observeActiveUnits(tx, ledger, now, configuredShiftsAt(scope, now));
  applyShiftModeToDuties(ledger, scope);
  const productIds = scopeAt(scope, now)
    ? await productIdsByCode(tx, Object.keys(ledger.days[dayKey(now)]?.units || {}))
    : new Map();
  const thresholds = await readShiftThresholds(tx);
  return policySnapshot(ledger, now, scopeFilter(scope, productIds), scope, thresholds, await readExemptCodes(tx, ledger, thresholds, now));
}
// The assignee finished the whole list shown when the check was opened, so
// that shift is done for the day: later movements no longer reopen it or fine.
async function closeShiftAfterFullCount(tx, { now = new Date(), snapshotAt } = {}) {
  const policy = await readShiftPolicy(tx, now);
  const opened = Date.parse(snapshotAt);
  const cutoff = Number.isFinite(opened) && opened <= new Date(now).getTime() ? opened : new Date(now).getTime();
  if (policy.outstanding.some(item => !(Date.parse(item.requiredAt) > cutoff))) return null;
  const row = await tx.appConfig.findUnique({ where: { key: LEDGER_KEY } });
  const ledger = parseLedger(row);
  const day = ledger.days[policy.date] ||= { assignedTo: assigneeFor(policy.date, ledger), units: {} };
  day.closedShifts = { ...(day.closedShifts || {}), [policy.currentShift]: new Date(now).toISOString() };
  const value = JSON.stringify(ledger);
  await tx.appConfig.upsert({ where: { key: LEDGER_KEY }, create: { key: LEDGER_KEY, value }, update: { value } });
  return policy.currentShift;
}
function employeeFor(data, username) {
  const matches = (data.employees || []).filter(employee => String(employee.username || "").trim().toLowerCase() === username);
  if (matches.length !== 1 || !Number.isSafeInteger(Number(matches[0].id)) || Number(matches[0].id) <= 0) return null;
  return Number(matches[0].id);
}
// comboSpots: the daily random combo counts ({ date: { keys, doneAt } }, see
// packed-combo-check.cjs). They are due with the evening shift; a missing one
// is part of the same one-per-shift fine as missing packages.
function buildFines(ledger, data = {}, now = new Date(), inScope = () => true, scope = { history: [] }, comboSpots = {}) {
  const today = dayKey(now);
  if (!today || today < EFFECTIVE_DATE) return [];
  freezeDeadlines(ledger, now);
  const fines = [];
  for (const [date, day] of Object.entries(ledger.days)) {
    if (date < EFFECTIVE_DATE || date > today) continue;
    // Sundays and public holidays are rest days (same calendar as attendance):
    // unchecked units carry to the next working day and are fined there.
    if (isRestDay(date)) continue;
    if ((data.lockedPeriods || []).some(period => date >= dayKey(period.start) && date <= dayKey(period.end))) continue;
    const assignedTo = day.assignedTo || assigneeFor(date, ledger);
    const empId = employeeFor(data, assignedTo);
    if (!empId) continue;
    for (const shift of SHIFT_KEYS) {
      if (new Date(now) <= deadlineFor(date, shift)) continue;
      const missingUnits = Object.entries(day.units)
        .filter(([code, raw]) => !isPackedCode(code) && normalizeUnit(raw, date).missedShifts[shift] && inScope(code, deadlineFor(date, shift)))
        .map(([code]) => code).sort();
      const spot = shift === "evening" ? comboSpots[date] : null;
      // Only a list fixed before the deadline is due (no fine on the day the feature arrives late).
      const missingCombos = spot && Array.isArray(spot.keys) && spot.keys.length
        && Date.parse(spot.at) <= deadlineFor(date, shift).getTime()
        && !(Date.parse(spot.doneAt) <= deadlineFor(date, shift).getTime()) ? spot.keys.length : 0;
      if (!missingUnits.length && !missingCombos) continue;
      const amount = fineAmountAt(scope, deadlineFor(date, shift));
      const missingText = [missingUnits.length ? `${missingUnits.length} kiện` : "", missingCombos ? `${missingCombos} combo đóng sẵn ngẫu nhiên` : ""].filter(Boolean).join(" và ");
      fines.push({
        id: `fine-hu-shift-${date}-${shift}-${assignedTo}`, empId,
        type: `Chưa kiểm kiện ${SHIFTS[shift].label}`,
        detail: `Chưa nhập số đếm thực tế ${missingText} trước hạn ${deadlineLabel(date, shift)}; phạt ${amount.toLocaleString("vi-VN")}đ/ca.`,
        amount, date: deadlineFor(date, shift).toISOString(),
        source: "handling-unit-shift-check", attendanceDate: date,
        scheduledSession: shift === "midday" ? "morning" : "afternoon", shift, assignedTo, missingUnits,
        ...(missingCombos ? { missingCombos: spot.keys.slice() } : {}),
      });
    }
  }
  return fines;
}
function isHandlingUnitShiftFine(fine) {
  return fine?.source === "handling-unit-shift-check" || String(fine?.id || "").startsWith("fine-hu-shift-")
    || /^(chưa kiểm kiện cuối ca|chưa kiểm kiện ca trưa|chưa kiểm kiện ca chiều)$/i.test(String(fine?.type || "").trim());
}
async function reconcileShiftFines(prisma, { now = new Date() } = {}) {
  if (!prisma?.$transaction) return { created: [], removed: [], checked: 0, skipped: "missing_prisma" };
  try {
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '8000ms'`;
      const locks = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${LEDGER_KEY})) AS "locked"`;
      if (!locks?.[0]?.locked) return { created: [], removed: [], checked: 0, skipped: "lock_busy" };
      const ledgerRow = await tx.appConfig.findUnique({ where: { key: LEDGER_KEY } });
      const ledger = parseLedger(ledgerRow);
      const scope = await readShiftScope(tx);
      carryDuties(applyShiftModeToDuties(ledger, scope), now);
      await observeActiveUnits(tx, ledger, now, configuredShiftsAt(scope, now));
      applyShiftModeToDuties(ledger, scope);
      buildFines(ledger, {}, now); // Latch deadline facts even without payroll profiles.
      const value = JSON.stringify(ledger);
      if (ledgerRow?.value !== value) await tx.appConfig.upsert({ where: { key: LEDGER_KEY }, create: { key: LEDGER_KEY, value }, update: { value } });
      // Targeted row lock + targeted JSON branches: never replace a full
      // attendance/payroll document or lose concurrent employees/bonuses.
      const rows = await tx.$queryRaw`
        SELECT "value"::json->'employees' AS "employees",
               "value"::json->'extraFines' AS "extraFines",
               "value"::json->'fineAuditLog' AS "fineAuditLog",
               "value"::json->'lockedPeriods' AS "lockedPeriods"
        FROM "AppConfig" WHERE "key" = 'attendanceData' FOR UPDATE SKIP LOCKED
      `;
      if (!rows?.length) return { created: [], removed: [], checked: 0, skipped: "lock_busy" };
      const data = rows[0];
      for (const field of ["employees", "extraFines", "fineAuditLog", "lockedPeriods"]) {
        if (data[field] != null && !Array.isArray(data[field])) throw new Error(`Dữ liệu ${field} không hợp lệ. Chưa ghi phạt kiểm ca.`);
      }
      const patchRow = await tx.appConfig.findUnique({ where: { key: "attendanceFinePatchesV1" } });
      let patches;
      try { patches = JSON.parse(patchRow?.value || "{}"); } catch { throw new Error("Dữ liệu lịch sử xóa phạt không hợp lệ."); }
      if (!isRecord(patches) || (patches.manual !== undefined && !isRecord(patches.manual)) || (patches.system !== undefined && !isRecord(patches.system))) throw new Error("Dữ liệu lịch sử xóa phạt không hợp lệ.");
      const deletedIds = new Set(Object.keys(patches.manual || {}));
      for (const patch of Object.values(patches.system || {})) if (patch?.fine?.disabled && patch.fine.id) deletedIds.add(String(patch.fine.id));
      for (const audit of data.fineAuditLog || []) if (audit.action === "delete" && audit.before?.id) deletedIds.add(String(audit.before.id));
      const existing = data.extraFines || [];
      const ids = new Set(existing.map(fine => String(fine.id)));
      const thresholds = await readShiftThresholds(tx);
      const missedCodes = scope.history.some(entry => entry.productIds) || thresholds.history.length
        ? Object.values(ledger.days).flatMap(day => Object.entries(day.units)
          .filter(([, raw]) => Object.keys(raw.missedShifts || {}).length).map(([code]) => code))
        : [];
      const inScope = scopeFilter(scope, await productIdsByCode(tx, missedCodes));
      let aboveLevelFilter = () => true;
      if (thresholds.history.length) {
        const eventsRow = await tx.appConfig.findUnique({ where: { key: "handlingUnitsTransactionsJson" } });
        const events = JSON.parse(eventsRow?.value || "[]");
        if (!Array.isArray(events)) throw new Error("Lịch sử biến động kiện không hợp lệ.");
        aboveLevelFilter = thresholdFilter(thresholds, await unitInfoByCode(tx, missedCodes), events, mandatoryCodes(ledger));
      }
      const comboSpots = packedComboCheck.spotLedger(await tx.appConfig.findUnique({ where: { key: packedComboCheck.LEDGER_KEY } }));
      const allFines = buildFines(ledger, data, now, (code, at) => inScope(code, at) && aboveLevelFilter(code, at), scope, comboSpots);
      const created = allFines.filter(fine => !ids.has(fine.id) && !deletedIds.has(fine.id));
      const audit = [...(data.fineAuditLog || []), ...created.map(fine => ({
        id: `create-${fine.id}`, action: "create", timestamp: new Date(now).toLocaleString("vi-VN", { timeZone: "Asia/Bangkok" }),
        changedBy: "system", changedByName: "Hệ thống", after: fine, note: fine.missingCombos ? "Chưa hoàn thành kiểm cuối ca (kiện / combo ngẫu nhiên) trước hạn ca." : "Chưa hoàn thành kiểm kiện trước hạn ca.",
      }))];
      if (created.length) await tx.$executeRaw`
        UPDATE "AppConfig" SET "value" = (
          SELECT json_object_agg(key, value) FROM (
            SELECT key, value FROM json_each("AppConfig"."value"::json) WHERE key NOT IN ('extraFines', 'fineAuditLog')
            UNION ALL SELECT 'extraFines', ${JSON.stringify([...existing, ...created])}::json
            UNION ALL SELECT 'fineAuditLog', ${JSON.stringify(audit)}::json
          ) AS fine_fields
        )::text, "updatedAt" = NOW() WHERE "key" = 'attendanceData'
      `;
      const finedDays = [...new Set([...existing, ...created]
        .filter(fine => isHandlingUnitShiftFine(fine) && !deletedIds.has(String(fine.id)) && fine.attendanceDate)
        .map(fine => String(fine.attendanceDate)))].sort();
      // Fines for every day are written above, so settled old days can leave
      // the hot ledger in the same transaction.
      const archivedDays = await archiveOldDays(tx, ledger, now);
      if (archivedDays || JSON.stringify(ledger.finedDays || []) !== JSON.stringify(finedDays)) {
        ledger.finedDays = finedDays;
        const nextValue = JSON.stringify(ledger);
        await tx.appConfig.upsert({ where: { key: LEDGER_KEY }, create: { key: LEDGER_KEY, value: nextValue }, update: { value: nextValue } });
      }
      return { created: created.map(fine => fine.id), removed: [], checked: allFines.length, skipped: "policy_active" };
    }, { isolationLevel: "Serializable", timeout: 20000, maxWait: 5000 });
  } catch (error) {
    if (["55P03", "P2034", "40001", "40P01"].includes(String(error.code || error.meta?.code || "")) || /lock timeout|could not obtain lock/i.test(String(error.message || ""))) {
      return { created: [], removed: [], checked: 0, skipped: "lock_busy" };
    }
    throw error;
  }
}
module.exports = { ARCHIVE_KEY, ARCHIVE_AFTER_DAYS, splitArchivableDays, ASSIGNMENT_RULE_START, closeShiftAfterFullCount, SHIFT_OPEN_TIMES, shiftCheckOpensAt, isShiftCheckOpen, LEDGER_KEY, SCOPE_KEY, THRESHOLD_KEY, canEditShiftScope, SHIFT_SCOPE_EDITORS, readShiftThresholds, saveShiftThreshold, saveShiftMinThreshold, thresholdFilter, readShiftScope, saveShiftScope, scopeAt, requiredShiftsAt, configuredShiftsAt, scopeFilter, EFFECTIVE_DATE, FINE_AMOUNT, LEGACY_FINE_AMOUNT, fineAmountAt, SHIFTS, SHIFT_MODES, assigneeFor, deadlineFor, shiftForTimestamp, currentShift, dayKey, applyEvents, policySnapshot, recordShiftEvents, readShiftPolicy, buildFines, reconcileShiftFines, isHandlingUnitShiftFine };
