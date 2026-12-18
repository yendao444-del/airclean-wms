// Returns the stock wrongly deducted by two Shopee pickups on 16/12/2026 whose
// quantity held the item price. Orders were already corrected to 1 unit per
// line (scripts/repair-tmdt-abnormal-quantity-20261216.cjs). 1-5DUNI-DEN is
// excluded: it was re-counted (CAN_BANG) on 18/12/2026.
// Default run only previews; pass --apply to write. Handling units unchanged.
const assert = require('node:assert/strict');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
require(path.join(ROOT, 'node_modules/dotenv')).config({ path: path.join(ROOT, '.env'), quiet: true });
const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));

const AUDIT_KEY = 'tmdt-abnormal-stock-repair:v1:2026-12-16';
const ACTOR_USERNAME = 'admin';
const FIXES = [
  // wrong log: deducted 195000 x 50; real sale was 1 x 50.
  { sku: '1-5DDUYNGOC-TRANG', reference: '2612151CC2S9K4', wrongLogId: 113142, wrongQuantity: -9750000, returnQuantity: 9749950 },
  // wrong log: deducted 40000; real sale was 1.
  { sku: '1-3DMONJI-DEN', reference: '2612162FQ9D8F2', wrongLogId: 113150, wrongQuantity: -40000, returnQuantity: 39999 },
];

async function findVariantProduct(db, sku) {
  const parents = await db.product.findMany({ where: { variants: { contains: sku } } });
  const matches = parents.filter(p => JSON.parse(p.variants || '[]').some(v => v.sku === sku));
  assert.equal(matches.length, 1, `SKU ${sku} phải thuộc đúng 1 sản phẩm`);
  return matches[0];
}

async function verify(db) {
  for (const fix of FIXES) {
    const log = await db.inventoryLog.findUnique({ where: { id: fix.wrongLogId } });
    assert.ok(log && log.sku === fix.sku && log.reference === fix.reference && log.quantity === fix.wrongQuantity, `Thẻ kho sai ${fix.wrongLogId} đã thay đổi; dừng.`);
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const db = new PrismaClient();
  try {
    const previous = await db.appConfig.findUnique({ where: { key: AUDIT_KEY } });
    if (previous) return console.log('Đã sửa trước đó:', previous.value);
    await verify(db);
    for (const fix of FIXES) {
      const product = await findVariantProduct(db, fix.sku);
      const stock = JSON.parse(product.variants).find(v => v.sku === fix.sku).stock || 0;
      console.log(`${fix.sku}: ${stock} + ${fix.returnQuantity} = ${stock + fix.returnQuantity}`);
    }
    if (!apply) return console.log('Chế độ xem trước: chưa ghi gì. Thêm --apply để ghi.');

    const result = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('inventory-global-stock-mutation'))`;
      if (await tx.appConfig.findUnique({ where: { key: AUDIT_KEY } })) throw new Error('Đã sửa trước đó.');
      await verify(tx);
      const actor = await tx.user.findFirst({ where: { username: ACTOR_USERNAME }, select: { id: true } });
      assert.ok(actor, 'Không tìm thấy tài khoản admin');
      const changes = [];
      for (const fix of FIXES) {
        const product = await findVariantProduct(tx, fix.sku);
        const variants = JSON.parse(product.variants);
        const variant = variants.find(v => v.sku === fix.sku);
        const oldStock = variant.stock || 0;
        const newStock = oldStock + fix.returnQuantity;
        variant.stock = newStock;
        const parentStock = variants.reduce((total, v) => total + Number(v?.stock || 0), 0);
        await tx.product.update({ where: { id: product.id }, data: { variants: JSON.stringify(variants), stock: parentStock } });
        await tx.inventoryLog.create({
          data: {
            productId: product.id,
            productName: product.name,
            variantColor: variant.color || variant.name || null,
            sku: fix.sku,
            type: 'adjustment',
            referenceType: 'TMDT_QTY_FIX',
            reference: fix.reference,
            quantity: fix.returnQuantity,
            oldStock,
            newStock,
            note: `Hoàn tồn trừ thừa do đơn Shopee ${fix.reference} nhập sai số lượng (giá bán bị đọc thành số lượng); đơn đã sửa về 1. Duyệt bởi quản trị ngày 18/12/2026.`,
            createdBy: actor.id,
          },
        });
        changes.push({ sku: fix.sku, reference: fix.reference, oldStock, returned: fix.returnQuantity, newStock });
      }
      await tx.appConfig.create({ data: { key: AUDIT_KEY, value: JSON.stringify({ appliedAt: new Date().toISOString(), authorization: 'User approved option 1 in chat on 2026-12-18', changes }) } });
      return changes;
    }, { timeout: 30000, maxWait: 10000 });
    console.log('Đã sửa:', JSON.stringify(result, null, 1));
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => { console.error('LỖI:', error.message); process.exit(1); });
