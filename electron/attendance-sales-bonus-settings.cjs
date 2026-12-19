'use strict';
const { createHash } = require('crypto');
const { readAttendanceBranches, updateAttendanceBranches } = require('./attendance-branch-store.cjs');

const FIELDS = ['employees', 'payrollOverrides'];
function validatePeriod(periodKey) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodKey || ''))) throw new Error('Tháng áp dụng thưởng không hợp lệ.');
}

function recipientSettings(data, periodKey, kind) {
  const field = kind === 'packing' ? 'packingIncomeEligible' : 'salesBonusEligible';
  validatePeriod(periodKey);
  if (!Array.isArray(data.employees) || (data.payrollOverrides != null
    && (typeof data.payrollOverrides !== 'object' || Array.isArray(data.payrollOverrides)))) {
    throw new Error('Dữ liệu cài đặt người nhận không hợp lệ. Chưa thực hiện thay đổi.');
  }
  const payrollOverrides = data.payrollOverrides || {};
  const employees = data.employees.filter(employee => employee?.type === 'Official' || (kind === 'packing' && employee?.type === 'Seasonal'))
    .map(employee => ({ id: Number(employee.id), name: String(employee.name || ''), username: String(employee.username || '') }))
    .sort((a, b) => a.id - b.id);
  if (employees.some(employee => !Number.isSafeInteger(employee.id) || employee.id <= 0)
    || new Set(employees.map(employee => employee.id)).size !== employees.length) {
    throw new Error('Danh sách nhân viên không hợp lệ. Chưa thực hiện thay đổi.');
  }
  const employeeIds = employees.filter(employee => {
    const override = payrollOverrides[`${employee.id}_${periodKey}`];
    if (override != null && (typeof override !== 'object' || Array.isArray(override)
      || (override[field] != null && typeof override[field] !== 'boolean'))) {
      throw new Error('Cài đặt đối tượng nhận thưởng không hợp lệ. Chưa thực hiện thay đổi.');
    }
    // Preserve the existing policy until an admin explicitly opts out.
    return override?.[field] !== false;
  }).map(employee => employee.id);
  const revision = createHash('sha256').update(JSON.stringify([kind, periodKey, employees.map(employee => employee.id), employeeIds])).digest('hex');
  return { periodKey, employees, employeeIds, revision, payrollOverrides };
}

async function readRecipientSettings(client, periodKey, kind) {
  validatePeriod(periodKey);
  const snapshot = await readAttendanceBranches(client, FIELDS);
  return recipientSettings(snapshot.data, periodKey, kind);
}

async function saveRecipientSettings(client, payload, { actor, isMonthLocked }, kind) {
  const field = kind === 'packing' ? 'packingIncomeEligible' : 'salesBonusEligible';
  const { periodKey, employeeIds, expectedRevision } = payload;
  validatePeriod(periodKey);
  if (!Array.isArray(employeeIds) || employeeIds.some(id => !Number.isSafeInteger(id) || id <= 0)
    || typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision)) {
    throw new Error('Cài đặt nhân viên nhận thưởng không hợp lệ. Hãy mở lại cài đặt.');
  }
  const selected = new Set(employeeIds);
  return updateAttendanceBranches(client, FIELDS, data => {
    if (isMonthLocked(data, periodKey)) throw new Error('Kỳ lương này đã khóa. Admin phải mở khóa trước khi thay đổi người nhận thưởng.');
    const current = recipientSettings(data, periodKey, kind);
    if (current.revision !== expectedRevision) throw new Error('Danh sách nhận thưởng vừa thay đổi ở máy khác. Hãy mở lại cài đặt để kiểm tra.');
    if (employeeIds.some(id => !current.employees.some(employee => employee.id === id))) {
      throw new Error(kind === 'packing' ? 'Chỉ được chọn nhân viên có trong bảng công.' : 'Chỉ được chọn nhân viên chính thức có trong bảng công.');
    }
    const payrollOverrides = { ...current.payrollOverrides };
    let changed = false;
    for (const employee of current.employees) {
      const key = `${employee.id}_${periodKey}`;
      const previous = payrollOverrides[key] || {};
      const eligible = selected.has(employee.id);
      if ((previous[field] !== false) === eligible) continue;
      changed = true;
      payrollOverrides[key] = { ...previous, [field]: eligible,
        updatedAt: new Date().toISOString(), updatedBy: actor.username };
    }
    return { patch: changed ? { payrollOverrides } : {},
      result: { ...recipientSettings({ ...data, payrollOverrides }, periodKey, kind), unchanged: !changed } };
  });
}

const salesBonusSettings = (data, periodKey) => recipientSettings(data, periodKey, 'sales');
const readSalesBonusSettings = (client, periodKey) => readRecipientSettings(client, periodKey, 'sales');
const saveSalesBonusSettings = (client, payload, options) => saveRecipientSettings(client, payload, options, 'sales');
const packingIncomeSettings = (data, periodKey) => recipientSettings(data, periodKey, 'packing');
const readPackingIncomeSettings = (client, periodKey) => readRecipientSettings(client, periodKey, 'packing');
const savePackingIncomeSettings = (client, payload, options) => saveRecipientSettings(client, payload, options, 'packing');

function payrollIncomeSettings(data, periodKey) {
  validatePeriod(periodKey);
  const payrollOverrides = data.payrollOverrides ?? {};
  if (!Array.isArray(data.employees) || typeof payrollOverrides !== 'object' || Array.isArray(payrollOverrides)) {
    throw new Error('Dữ liệu người nhận doanh số không hợp lệ.');
  }
  const employees = data.employees.filter(employee => ['Official', 'Seasonal'].includes(employee?.type))
    .map(employee => {
      const id = Number(employee.id);
      const override = payrollOverrides[`${id}_${periodKey}`];
      const recipients = override?.incomeRecipients;
      if ((override != null && (typeof override !== 'object' || Array.isArray(override)))
        || (recipients != null && (typeof recipients !== 'object' || Array.isArray(recipients)
          || ['packing', 'sales'].some(key => recipients[key] !== undefined && typeof recipients[key] !== 'boolean')))) {
        throw new Error('Cài đặt người nhận doanh số không hợp lệ.');
      }
      return {
        id, name: String(employee.name || ''), username: String(employee.username || ''), type: employee.type,
        packing: recipients?.packing !== false,
        sales: employee.type === 'Official' && recipients?.sales !== false,
      };
    }).sort((a, b) => a.id - b.id);
  if (employees.some(employee => !Number.isSafeInteger(employee.id) || employee.id <= 0)
    || new Set(employees.map(employee => employee.id)).size !== employees.length) {
    throw new Error('Danh sách nhân viên không hợp lệ.');
  }
  const revision = createHash('sha256').update(JSON.stringify([periodKey,
    employees.map(({ id, type, packing, sales }) => [id, type, packing, sales]),
  ])).digest('hex');
  return { periodKey, employees, revision };
}

async function readPayrollIncomeSettings(client, periodKey, isMonthLocked) {
  validatePeriod(periodKey);
  const { data } = await readAttendanceBranches(client, FIELDS);
  return { ...payrollIncomeSettings(data, periodKey), locked: isMonthLocked(data, periodKey) };
}

async function savePayrollIncomeSettings(client, payload, { actor, isMonthLocked }) {
  const { periodKey, expectedRevision, recipients } = payload;
  validatePeriod(periodKey);
  if (!Array.isArray(recipients) || recipients.length > 2000
    || recipients.some(row => !Number.isSafeInteger(row?.id) || row.id <= 0
      || typeof row.packing !== 'boolean' || typeof row.sales !== 'boolean')
    || new Set(recipients.map(row => row.id)).size !== recipients.length
    || typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision)) {
    throw new Error('Danh sách người nhận doanh số không hợp lệ.');
  }
  const choices = new Map(recipients.map(row => [row.id, row]));
  return updateAttendanceBranches(client, FIELDS, data => {
    if (isMonthLocked(data, periodKey)) throw new Error('Kỳ lương này đã khóa, chỉ có thể xem cài đặt doanh số.');
    const current = payrollIncomeSettings(data, periodKey);
    if (current.revision !== expectedRevision) throw new Error('Cài đặt doanh số vừa thay đổi ở máy khác. Hãy tải lại trước khi lưu.');
    if (choices.size !== current.employees.length || current.employees.some(employee =>
      !choices.has(employee.id) || (employee.type !== 'Official' && choices.get(employee.id).sales))) {
      throw new Error('Danh sách người nhận doanh số không khớp với nhân viên trong Bảng công.');
    }
    const payrollOverrides = { ...data.payrollOverrides };
    const updatedAt = new Date().toISOString();
    let changed = false;
    for (const employee of current.employees) {
      const { packing, sales } = choices.get(employee.id);
      if (employee.packing === packing && employee.sales === sales) continue;
      const key = `${employee.id}_${periodKey}`;
      const override = { ...payrollOverrides[key], updatedAt, updatedBy: actor.username };
      // These choices are independent of the retired eligibility flags.
      override.incomeRecipients = employee.type === 'Official' ? { packing, sales } : { packing };
      payrollOverrides[key] = override;
      changed = true;
    }
    return {
      patch: changed ? { payrollOverrides } : {},
      result: { ...payrollIncomeSettings({ ...data, payrollOverrides }, periodKey), locked: false, unchanged: !changed },
    };
  });
}

module.exports = { salesBonusSettings, readSalesBonusSettings, saveSalesBonusSettings,
  packingIncomeSettings, readPackingIncomeSettings, savePackingIncomeSettings,
  payrollIncomeSettings, readPayrollIncomeSettings, savePayrollIncomeSettings };
