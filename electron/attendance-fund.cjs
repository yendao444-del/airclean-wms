'use strict';

const FUND_EDIT_WINDOW_MS = 60 * 60 * 1000;
const FUND_ID_PATTERN = /^f\d{12,}$/;
const TIME_ZONE = 'Asia/Bangkok';

const normalize = value => String(value || '').trim().toLocaleLowerCase('vi-VN');
const money = value => `${Number(value || 0).toLocaleString('vi-VN')} đ`;

function fundCreatedMs(tx) {
  const created = Date.parse(tx?.createdAt || '');
  if (Number.isFinite(created)) return created;
  const id = String(tx?.id || '');
  return FUND_ID_PATTERN.test(id) ? Number(id.slice(1)) : null;
}

function readList(data, field) {
  if (data?.[field] != null && !Array.isArray(data[field])) {
    throw new Error('Dữ liệu quỹ không hợp lệ. Chưa thực hiện thay đổi.');
  }
  return data?.[field] || [];
}

function assertCanChange(tx, actor, now) {
  if (actor.role === 'admin') return;
  const created = fundCreatedMs(tx);
  const owner = normalize(tx.createdBy || tx.person);
  const isOwner = owner && [actor.username, actor.fullName].map(normalize).includes(owner);
  if (!isOwner || created == null || now.getTime() - created > FUND_EDIT_WINDOW_MS) {
    throw new Error('Giao dịch này đã quá 1 giờ hoặc không do bạn tạo. Chỉ admin được sửa hoặc xóa.');
  }
}

// Applies ONE fund operation to the latest stored ledger. Callers must never
// send the whole list: a stale or half-loaded screen could erase it.
function planFundChange(data, payload, actor, now = new Date()) {
  if (!['admin', 'manager'].includes(actor?.role)) throw new Error('Bạn không có quyền ghi quỹ.');
  const transactions = readList(data, 'extraFundTx');
  const auditLog = readList(data, 'fundAuditLog');
  const action = String(payload?.action || '');
  const id = String(payload?.id || '');
  if (!['create', 'edit', 'delete'].includes(action)) throw new Error('Thao tác quỹ không hợp lệ.');
  const existing = transactions.find(tx => String(tx?.id) === id);
  const timestamp = now.toLocaleString('vi-VN', { timeZone: TIME_ZONE });
  const finish = (nextTransactions, entry) => {
    const branches = {
      extraFundTx: nextTransactions,
      fundAuditLog: [{ timestamp, txId: id, changedBy: actor.username, ...entry }, ...auditLog],
    };
    return { patch: branches, result: { ...branches, detail: entry.detail } };
  };

  if (action === 'delete') {
    if (!existing) throw new Error('Giao dịch quỹ không còn tồn tại. Vui lòng tải lại.');
    assertCanChange(existing, actor, now);
    const { note, amount, person, type } = existing;
    return finish(transactions.filter(tx => tx !== existing), {
      action,
      detail: `Đã xóa: ${type === 'in' ? 'Thu' : 'Chi'} ${money(amount)} — "${note}" (${person}, ${existing.date})`,
      oldData: { note, amount, person, type },
    });
  }

  const note = String(payload.note || '').trim().slice(0, 500);
  const amount = Number(payload.amount);
  if (!note) throw new Error('Nhập nội dung giao dịch.');
  if (!Number.isSafeInteger(amount) || amount < 1000) throw new Error('Số tiền phải là số nguyên từ 1.000đ.');

  if (action === 'edit') {
    if (!existing) throw new Error('Giao dịch quỹ không còn tồn tại. Vui lòng tải lại.');
    assertCanChange(existing, actor, now);
    const changes = [];
    if (existing.note !== note) changes.push(`Nội dung: "${existing.note}" → "${note}"`);
    if (existing.amount !== amount) changes.push(`Số tiền: ${money(existing.amount)} → ${money(amount)}`);
    if (!changes.length) return { patch: {}, result: { extraFundTx: transactions, fundAuditLog: auditLog, unchanged: true } };
    const updated = { ...existing, note, amount, updatedAt: now.toISOString(), updatedBy: actor.username };
    return finish(transactions.map(tx => (tx === existing ? updated : tx)), {
      action,
      detail: changes.join(' | '),
      oldData: { note: existing.note, amount: existing.amount, person: existing.person },
      newData: { note, amount, person: existing.person },
    });
  }

  const type = payload.type;
  if (!FUND_ID_PATTERN.test(id) || !['in', 'out'].includes(type)) throw new Error('Giao dịch quỹ không hợp lệ.');
  if (existing) {
    // Retrying after a lost response must not record the money twice.
    if (existing.createdBy === actor.username && existing.type === type
      && existing.amount === amount && existing.note === note) {
      return { patch: {}, result: { extraFundTx: transactions, fundAuditLog: auditLog, unchanged: true } };
    }
    throw new Error('Mã giao dịch quỹ bị trùng. Vui lòng mở lại form và thử lại.');
  }
  return finish([...transactions, {
    id,
    date: now.toLocaleDateString('vi-VN', { timeZone: TIME_ZONE }),
    createdAt: now.toISOString(),
    createdBy: actor.username,
    note,
    type,
    amount,
    person: actor.username,
  }], { action, detail: `${type === 'in' ? 'Thu' : 'Chi'} ${money(amount)} — ${note}` });
}

module.exports = { planFundChange };
