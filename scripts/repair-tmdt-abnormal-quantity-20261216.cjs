// Repairs two Shopee orders imported on 15-16/12/2026 whose "Số lượng" held the
// item price (shifted export row): 195000 / 40000 / 52000 units.
// Default run only previews. Apply with real marketplace quantities:
//   node scripts/repair-tmdt-abnormal-quantity-20261216.cjs --apply \
//     --qty 2612151CC2S9K4:50-5DDUYNGOC-TRANG=N \
//     --qty 2612162FQ9D8F2:1-3DMONJI-DEN=N --qty 2612162FQ9D8F2:10-5DUNI-DEN=N
//
// Only order quantities change (EcommerceExport.items/notes and OrderItem), so
// packing payroll is recomputed correctly. Product stock, InventoryLog and
// handling units are NOT touched: stock is corrected with the in-app stock
// check (CAN_BANG), as was already done for 1-5DUNI-DEN on 18/12/2026.
const assert = require('node:assert/strict');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
require(path.join(ROOT, 'node_modules/dotenv')).config({ path: path.join(ROOT, '.env'), quiet: true });
const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));

const AUDIT_KEY = 'tmdt-abnormal-quantity-repair:v1:2026-12-16';
const ACTOR = 'System: admin-approved abnormal quantity repair';
const TARGETS = {
  '2612151CC2S9K4': { exportId: 117671, orderId: 85743, wrong: { '50-5DDUYNGOC-TRANG': 195000 } },
  '2612162FQ9D8F2': { exportId: 117672, orderId: 85748, wrong: { '1-3DMONJI-DEN': 40000, '10-5DUNI-DEN': 52000 } },
};
const MAX_REAL_QUANTITY = 1000;

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const real = {};
  argv.forEach((arg, i) => {
    if (arg !== '--qty') return;
    const match = /^([^:]+):([^=]+)=(\d+)$/.exec(argv[i + 1] || '');
    assert.ok(match, `Sai cú pháp --qty: ${argv[i + 1]}`);
    const [, order, sku, qty] = match;
    assert.ok(TARGETS[order]?.wrong[sku] !== undefined, `Không thuộc phạm vi sửa: ${order}:${sku}`);
    const quantity = Number(qty);
    assert.ok(Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_REAL_QUANTITY, `Số lượng thật không hợp lệ: ${qty}`);
    (real[order] ||= {})[sku] = quantity;
  });
  if (apply) {
    for (const [order, target] of Object.entries(TARGETS)) {
      for (const sku of Object.keys(target.wrong)) assert.ok(real[order]?.[sku], `Thiếu --qty ${order}:${sku}=N`);
    }
  }
  return { apply, real };
}

async function snapshot(db) {
  const rows = [];
  for (const [orderNumber, target] of Object.entries(TARGETS)) {
    const record = await db.ecommerceExport.findUnique({ where: { id: target.exportId } });
    assert.ok(record && record.orderNumber === orderNumber, `Không tìm thấy phiếu ${orderNumber}`);
    assert.equal(record.status, 'completed');
    const items = JSON.parse(record.items || '[]');
    assert.deepEqual(Object.fromEntries(items.map(i => [i.variantSku, i.quantity])), target.wrong, `Phiếu ${orderNumber} đã thay đổi; dừng.`);
    const order = await db.order.findUnique({ where: { id: target.orderId }, include: { items: true } });
    assert.ok(order && order.orderNumber === orderNumber, `Không tìm thấy Order ${orderNumber}`);
    assert.deepEqual(Object.fromEntries(order.items.map(i => [i.sku, i.quantity])), target.wrong, `Order ${orderNumber} đã thay đổi; dừng.`);
    rows.push({ orderNumber, target, record, items, order });
  }
  return rows;
}

function rewriteNotes(notes, total) {
  return String(notes || '').replace(/\bSL: \d+/, `SL: ${total}`);
}

async function main() {
  const { apply, real } = parseArgs(process.argv.slice(2));
  const db = new PrismaClient();
  try {
    const previous = await db.appConfig.findUnique({ where: { key: AUDIT_KEY } });
    if (previous) return console.log('Đã sửa trước đó:', previous.value);
    const rows = await snapshot(db);
    for (const row of rows) {
      console.log(`\n${row.orderNumber} (pickup bởi ${row.record.pickedBy}):`);
      row.items.forEach(i => console.log(`  ${i.variantSku}: ${i.quantity} -> ${real[row.orderNumber]?.[i.variantSku] ?? '(chưa nhập số thật)'}`));
    }
    if (!apply) return console.log('\nChế độ xem trước: chưa ghi gì. Thêm --apply và các --qty để sửa.');

    const result = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${AUDIT_KEY}))`;
      if (await tx.appConfig.findUnique({ where: { key: AUDIT_KEY } })) throw new Error('Đã sửa trước đó.');
      for (const target of Object.values(TARGETS)) await tx.$queryRaw`SELECT id FROM "EcommerceExport" WHERE id = ${target.exportId} FOR UPDATE`;
      const before = await snapshot(tx);
      const changes = [];
      for (const row of before) {
        const qty = real[row.orderNumber];
        const items = row.items.map(i => ({ ...i, quantity: qty[i.variantSku], total: Number(i.unitPrice || 0) * qty[i.variantSku] }));
        const totalQty = items.reduce((n, i) => n + i.quantity, 0);
        await tx.ecommerceExport.update({ where: { id: row.record.id }, data: { items: JSON.stringify(items), notes: rewriteNotes(row.record.notes, totalQty) } });
        for (const item of row.order.items) {
          await tx.orderItem.update({ where: { id: item.id }, data: { quantity: qty[item.sku], subtotal: Number(item.price || 0) * qty[item.sku] - Number(item.discount || 0) } });
        }
        changes.push({ orderNumber: row.orderNumber, from: row.target.wrong, to: qty });
      }
      await tx.appConfig.create({ data: { key: AUDIT_KEY, value: JSON.stringify({ appliedAt: new Date().toISOString(), actor: ACTOR, authorization: 'User approved repair in chat on 2026-12-18', before: before.map(r => ({ orderNumber: r.orderNumber, items: r.record.items, notes: r.record.notes, orderItems: r.order.items })), changes }) } });
      return changes;
    }, { timeout: 30000, maxWait: 10000 });
    console.log('\nĐã sửa:', JSON.stringify(result));
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => { console.error('LỖI:', error.message); process.exit(1); });
