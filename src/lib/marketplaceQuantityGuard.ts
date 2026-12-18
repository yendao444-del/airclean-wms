// Real marketplace order lines never exceed a few dozen units. A larger value
// means the export row is shifted (e.g. the price landed in "Số lượng");
// importing it would deduct hundreds of thousands of units at pickup and
// inflate packing payroll. Keep in step with electron/ipc-handlers.js.
export const MAX_MARKETPLACE_LINE_QUANTITY = 1000;

export function findAbnormalQuantityItem<T extends { item?: { quantity?: unknown; variantSku?: unknown } }>(entries: T[]): T | undefined {
    return entries.find((entry) => Number(entry.item?.quantity) > MAX_MARKETPLACE_LINE_QUANTITY);
}

export function abnormalQuantityMessage(orderId: string, entry: { item?: { quantity?: unknown; variantSku?: unknown } }): string {
    return `${orderId}: số lượng ${entry.item?.quantity} của ${entry.item?.variantSku || 'SKU'} bất thường (vượt ${MAX_MARKETPLACE_LINE_QUANTITY}), file có thể bị lệch cột`;
}
