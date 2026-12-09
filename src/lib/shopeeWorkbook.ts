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
        };
    }

    const ordersSheet = sheets.find((sheet: any) => isShopeeOrdersHeaders(sheet.headers));
    const ordersSkuHeader = ordersSheet?.headers[19] || '';
    const skuHeader = ordersSkuHeader || DEFAULT_SHOPEE_SKU_HEADER;
    const orderRows: any[] = ordersSheet ? XLSX.utils.sheet_to_json(ordersSheet.worksheet) : [];

    const advanceRows: any[] = [];
    for (const sheet of advanceSheets) {
        const rows = XLSX.utils.sheet_to_json(sheet.worksheet) as Record<string, any>[];
        for (const row of rows) {
            const bookingSn = String(pickValue(row, 'Booking SN') ?? '').trim();
            if (!bookingSn) continue;
            advanceRows.push({
                'Mã đơn hàng': bookingSn,
                'Ngày đặt hàng': pickValue(row, 'Booking Creation Date') ?? '',
                'Trạng Thái Đơn Hàng': SHOPEE_ADVANCE_FULFILMENT_REASON,
                'Mã vận đơn': pickValue(row, 'Mã vận đơn') ?? '',
                'Đơn Vị Vận Chuyển': pickValue(row, 'Đơn Vị Vận Chuyển') ?? '',
                'Ngày gửi hàng': pickValue(row, 'Ngày gửi hàng') ?? '',
                'Tên sản phẩm': pickValue(row, 'Tên sản phẩm') ?? '',
                'Tên phân loại hàng': pickValue(row, 'Tên phân loại hàng') ?? '',
                [skuHeader]: pickValue(row, 'SKU phân loại hàng') ?? '',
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
    };
}
