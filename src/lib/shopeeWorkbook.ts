/**
 * Đọc file xuất của sàn, kể cả file Shopee "All" có nhiều trang tính:
 * - trang `orders`: đơn thường/Hỏa Tốc, giữ nguyên định dạng 62 cột cũ (SKU ở cột T);
 * - trang `Advance Fulfilment`: đơn Gói Sẵn Giao Nhanh, mỗi Booking SN là 1 kiện.
 *
 * Dòng đóng gói sẵn được đổi sang tên cột của trang `orders`, nên luồng nhập
 * Shopee hiện có xử lý được mà không cần nhánh riêng.
 */

export const SHOPEE_ADVANCE_FULFILMENT_REASON = 'Đóng gói sẵn giao nhanh';

const DEFAULT_SHOPEE_SKU_HEADER = 'SKU phân loại hàng';

function normalizeHeader(value: unknown): string {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/đ/g, 'd')
        .trim();
}

function getHeaderRow(worksheet: any, XLSX: any): string[] {
    const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' }) as any[][];
    return (rows[0] || []).map((value: any) => String(value ?? '').trim());
}

function pickValue(row: Record<string, any>, header: string): any {
    const target = normalizeHeader(header);
    const key = Object.keys(row).find((name) => normalizeHeader(name) === target);
    return key ? row[key] : undefined;
}

function isAdvanceFulfilmentHeaders(headers: string[]): boolean {
    return headers.some((header) => normalizeHeader(header) === 'booking sn');
}

function isShopeeOrdersHeaders(headers: string[]): boolean {
    return headers.some((header) => normalizeHeader(header) === 'ma don hang');
}

export interface MarketplaceWorkbookData {
    worksheet: any;
    jsonData: any[];
    /** Header SKU dùng cho cả dòng đóng gói sẵn; rỗng thì dùng cách đọc cột T cũ. */
    shopeeSkuHeader: string;
    /** File chỉ có đơn đóng gói sẵn: không đủ danh sách chờ lấy hàng để đối soát vắng mặt. */
    advanceFulfilmentOnly: boolean;
    advanceFulfilmentCount: number;
    /**
     * Gói sẵn chưa có mã vận đơn: chưa phải kiện thật nên không nhập, nhưng
     * vẫn có trên sàn nên không được coi là vắng mặt khi đối soát.
     */
    advanceWithoutTrackingOrderIds: string[];
}

/**
 * Sản phẩm không có phân loại: trang `orders` ghi SKU sản phẩm vào cột SKU,
 * còn trang `Advance Fulfilment` để trống. Suy SKU theo đúng tên sản phẩm,
 * chỉ khi tên đó luôn đi với duy nhất một SKU.
 */
function buildUniqueSkuByProductName(rows: Record<string, any>[], skuHeader: string): Map<string, string> {
    const skusByName = new Map<string, Set<string>>();
    for (const row of rows) {
        if (String(pickValue(row, 'Tên phân loại hàng') ?? '').trim()) continue;
        const name = String(pickValue(row, 'Tên sản phẩm') ?? '').trim();
        const sku = String(pickValue(row, skuHeader) ?? '').trim();
        if (!name || !sku) continue;
        if (!skusByName.has(name)) skusByName.set(name, new Set());
        skusByName.get(name)!.add(sku);
    }
    const result = new Map<string, string>();
    skusByName.forEach((skus, name) => {
        if (skus.size === 1) result.set(name, [...skus][0]);
    });
    return result;
}

export function readMarketplaceWorkbook(workbook: any, XLSX: any): MarketplaceWorkbookData {
    const sheets = (workbook.SheetNames || []).map((name: string) => {
        const worksheet = workbook.Sheets[name];
        return { worksheet, headers: getHeaderRow(worksheet, XLSX) };
    });
    const advanceSheets = sheets.filter((sheet: any) => isAdvanceFulfilmentHeaders(sheet.headers));
    const firstSheet = sheets[0];

    // File không có trang đóng gói sẵn: giữ nguyên cách đọc trang đầu như trước.
    if (advanceSheets.length === 0) {
        return {
            worksheet: firstSheet?.worksheet,
            jsonData: firstSheet ? XLSX.utils.sheet_to_json(firstSheet.worksheet) : [],
            shopeeSkuHeader: '',
            advanceFulfilmentOnly: false,
            advanceFulfilmentCount: 0,
            advanceWithoutTrackingOrderIds: [],
        };
    }

    const ordersSheet = sheets.find((sheet: any) => isShopeeOrdersHeaders(sheet.headers));
    const ordersSkuHeader = ordersSheet?.headers[19] || '';
    const skuHeader = ordersSkuHeader || DEFAULT_SHOPEE_SKU_HEADER;
    const orderRows: any[] = ordersSheet ? XLSX.utils.sheet_to_json(ordersSheet.worksheet) : [];
    const skuByProductName = buildUniqueSkuByProductName(orderRows, skuHeader);

    const advanceRows: any[] = [];
    const advanceWithoutTrackingOrderIds: string[] = [];
    for (const sheet of advanceSheets) {
        const rows = XLSX.utils.sheet_to_json(sheet.worksheet) as Record<string, any>[];
        for (const row of rows) {
            const bookingSn = String(pickValue(row, 'Booking SN') ?? '').trim();
            if (!bookingSn) continue;
            const trackingNumber = String(pickValue(row, 'Mã vận đơn') ?? '').trim();
            if (!trackingNumber) {
                advanceWithoutTrackingOrderIds.push(bookingSn);
                continue;
            }
            const productName = String(pickValue(row, 'Tên sản phẩm') ?? '').trim();
            const variationName = String(pickValue(row, 'Tên phân loại hàng') ?? '').trim();
            const rowSku = String(pickValue(row, 'SKU phân loại hàng') ?? '').trim();
            const sku = rowSku || (!variationName ? skuByProductName.get(productName) || '' : '');
            advanceRows.push({
                'Mã đơn hàng': bookingSn,
                'Ngày đặt hàng': pickValue(row, 'Booking Creation Date') ?? '',
                'Trạng Thái Đơn Hàng': SHOPEE_ADVANCE_FULFILMENT_REASON,
                'Mã vận đơn': trackingNumber,
                'Đơn Vị Vận Chuyển': pickValue(row, 'Đơn Vị Vận Chuyển') ?? '',
                'Ngày gửi hàng': pickValue(row, 'Ngày gửi hàng') ?? '',
                'Tên sản phẩm': productName,
                'Tên phân loại hàng': variationName,
                [skuHeader]: sku,
                // Báo cáo không có cột số lượng/tiền: mỗi Booking là 1 kiện.
                'Số lượng': 1,
                'Tổng giá trị đơn hàng (VND)': 0,
            });
        }
    }

    return {
        worksheet: (ordersSheet || advanceSheets[0]).worksheet,
        jsonData: [...orderRows, ...advanceRows],
        shopeeSkuHeader: skuHeader,
        advanceFulfilmentOnly: !ordersSheet,
        advanceFulfilmentCount: advanceRows.length,
        advanceWithoutTrackingOrderIds,
    };
}

/**
 * Như readMarketplaceWorkbook, rồi điền SKU còn thiếu của gói sẵn (sản phẩm
 * không phân loại) từ lịch sử nhập đơn, nếu tên sản phẩm chỉ từng đi với 1 SKU.
 */
export async function readMarketplaceWorkbookWithHistory(
    workbook: any,
    XLSX: any,
    lookupSkus?: (productNames: string[]) => Promise<Record<string, string>>,
): Promise<MarketplaceWorkbookData> {
    const data = readMarketplaceWorkbook(workbook, XLSX);
    if (!data.shopeeSkuHeader || data.advanceFulfilmentCount === 0) return data;
    const needSku = data.jsonData.filter((row: any) =>
        row['Trạng Thái Đơn Hàng'] === SHOPEE_ADVANCE_FULFILMENT_REASON
        && !String(row[data.shopeeSkuHeader] ?? '').trim()
        && !String(row['Tên phân loại hàng'] ?? '').trim()
        && String(row['Tên sản phẩm'] ?? '').trim());
    if (needSku.length === 0) return data;
    const lookup = lookupSkus || (async (names: string[]) => {
        const result = await (window as any).electronAPI?.ecommerceExports?.lookupSkusByProductNames?.(names);
        return result?.success ? (result.data || {}) : {};
    });
    try {
        const names = [...new Set(needSku.map((row: any) => String(row['Tên sản phẩm']).trim()))];
        const skuByName = await lookup(names);
        for (const row of needSku) {
            const sku = String(skuByName[String(row['Tên sản phẩm']).trim()] || '').trim();
            if (sku) row[data.shopeeSkuHeader] = sku;
        }
    } catch (error) {
        // Không tra được lịch sử: giữ nguyên, đơn thiếu SKU sẽ bị bỏ qua và cảnh báo.
        console.warn('Lookup SKU by product name failed:', error);
    }
    return data;
}
