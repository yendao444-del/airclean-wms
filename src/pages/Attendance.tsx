import { useState, useMemo, useCallback, useRef, useEffect, useTransition, forwardRef, useImperativeHandle, cloneElement, isValidElement } from 'react';
import AttendancePackingChart from '../components/AttendancePackingChart';
import PayrollIncomeSettingsPanel, { type PayrollIncomeAccount } from '../components/PayrollIncomeSettingsPanel';
import { fineBulkSelectionKey, fineBulkDeleteItem, applyBulkFineDeletions } from '../lib/attendanceFineBulkDelete';
import { groupPayslipFines } from '../lib/payslipFineGroups';
import { accruedBonusItems, summarizeBonusItems } from '../lib/payrollBonusBreakdown';
import { buildPayslipSummary } from '../lib/payslipSummary';
import { applyBonusDecisions, bonusRecordLineKey, describeBonusDecision, HOLD_FULL_DAYS, HOLD_HALF_DAYS, holdDueText, holdPhase, holdReleaseRatio, isOpenHold, overlayCurrentDecisions, releasedShare, PACKING_LINE_KEY, SALES_LINE_KEY, type BonusDecisionMap, type DecidedBonusLine } from '../lib/payrollBonusDecisions';
import { isApprovedDayOff, isExcusedDailyWorkFine, dailyFineWorkDate } from '../../electron/attendance-workday-policy.mjs';
import { awaitPackingRequest, packingRequestIdentity } from '../lib/packingRequest';
import { Medal } from '@phosphor-icons/react';
import { useCurrentUser } from '../lib/hooks/useCurrentUser';
import { useAuth } from '../contexts/AuthContext';
import { usePageHeader } from '../contexts/PageHeaderContext';
import type { PayslipConfirmation, AttendanceRewardSummary, PayrollIncomeSettings } from '../types/electron';
import {
    VAT_FIRST_FINE_AFTER_DAYS,
    VAT_FINE_POLICY_EFFECTIVE_AT,
    countVatChargeableDays,
    getVatFineAmount,
    getVatFineDate,
    getVatFineId,
    getVatFineStage,
    isVatFineOnSchedule,
} from '../lib/vatFineSchedule';
import {
    STOCK_CHECK_MISSING_FINE_ENABLED,
    getStockCheckFineAmount,
    STOCK_CHECK_POLICY_START_DATE,
    isVietnamRestDay,
    isPastStockCheckWorkingDay,
} from '../lib/workCalendar';
import './Attendance.css';
import dayjs from 'dayjs';
import {
    Card,
    Table,
    Tag,
    Typography,
    Button,
    Form,
    Input,
    Select,
    Dropdown,
    Space,
    Modal,
    InputNumber,
    Statistic,
    Row,
    Col,
    Tooltip,
    Badge,
    Divider,
    Tabs,
    message,
    Drawer,
    Spin,
    DatePicker,
    Checkbox,
    Collapse,
    Popover,
    Radio,
    Switch,
    Alert,
} from 'antd';
import {
    CheckCircleOutlined,
    ClockCircleOutlined,
    MinusCircleOutlined,
    SettingOutlined,
    SyncOutlined,
    CalendarOutlined,
    LeftOutlined,
    RightOutlined,
    UserOutlined,
    WarningOutlined,
    SaveOutlined,
    CoffeeOutlined,
    LockOutlined,
    DollarOutlined,
    DownOutlined,
    UpOutlined,
    GiftOutlined,
    StopOutlined,
    TeamOutlined,
    PlusOutlined,
    FileTextOutlined,
    EyeOutlined,
    WalletOutlined,
    HistoryOutlined,
    ProfileOutlined,
    DeleteOutlined,
    EditOutlined,
    ExclamationCircleOutlined,
    CameraOutlined,
    SmileOutlined,
    BankOutlined,
    QrcodeOutlined,
    SafetyCertificateOutlined,
    SendOutlined,
    SearchOutlined,
    TrophyOutlined,
    BarChartOutlined,
    TagsOutlined,
    CrownOutlined,
    ArrowUpOutlined,
    ArrowDownOutlined,
    ShoppingCartOutlined,
    VideoCameraOutlined,
    GlobalOutlined,
    ThunderboltOutlined,
    FlagOutlined,
    InboxOutlined,
    PercentageOutlined,
    UnorderedListOutlined,
    AuditOutlined,
    InfoCircleOutlined,
} from '@ant-design/icons';
import packingFoxMascot from '../assets/packing/fox-mascot.jpg';
import packingPandaMascot from '../assets/packing/panda-mascot.jpg';
import packingTigerMascot from '../assets/packing/tiger-mascot.jpg';
import packingRaceLeaderFox from '../assets/packing/race-leader-fox.png';
import packingRaceRunnerPanda from '../assets/packing/race-runner-panda.png';
import packingRaceWinnerHeader from '../assets/packing/race-previous-winner-header.png';
import attendanceRulesBackground from '../assets/attendance/attendance-rules-calendar.png';
import attendanceBadgeMinimalSeal from '../assets/attendance/attendance-badge-minimal-seal.webp';

// Dùng chung Audio Context trong màn hình chấm công để phát âm báo Ting.
let sharedAudioCtx: AudioContext | null = null;

// Keep the last core snapshot in memory so returning to Bảng công in the same
// Electron session can paint immediately. Every mount still starts a fresh IPC
// refresh, so this cache only improves perceived latency and never suppresses
// cross-workstation updates.
let attendanceInitialDataCache: { data: any; updatedAt?: string | null } | null = null;
// A locked period already contains the complete, authoritative payroll
// snapshot. Keep targeted snapshots in this renderer session as well, so
// switching away from and back to Bảng công does not issue another large read.
const lockedPayrollSnapshotCache = new Map<string, {
    lockIdentity: string;
    snapshot: LockedPayrollSnapshot;
}>();
const buildLockedPayrollSnapshotKey = (start: string, end: string) => `${start}|${end}`;
const getLockedPeriodIdentity = (period: Partial<LockedPeriod> | null | undefined) =>
    `${String(period?.id || '')}|${String(period?.lockedAt || '')}`;
const PAYROLL_VIEW_CACHE_VERSION = 1;
const PAYROLL_VIEW_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const buildPayrollViewCacheKey = (periodKey: string, viewerKey: string) => `attendance-payroll-view-v${PAYROLL_VIEW_CACHE_VERSION}:${periodKey}:${viewerKey || 'anonymous'}`;
const readPayrollViewCache = (key: string): any[] | null => {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(key) || 'null');
        return parsed?.version === PAYROLL_VIEW_CACHE_VERSION && Array.isArray(parsed.rows)
            && Number.isFinite(parsed.savedAt) && Date.now() - parsed.savedAt <= PAYROLL_VIEW_CACHE_MAX_AGE_MS ? parsed.rows : null;
    } catch { return null; }
};
const writePayrollViewCache = (key: string, rows: any[]) => {
    try { window.localStorage.setItem(key, JSON.stringify({ version: PAYROLL_VIEW_CACHE_VERSION, savedAt: Date.now(), rows })); } catch { }
};

interface LeaveRequest {
    id: string;
    empId: number;
    date: string; // YYYY-MM-DD
    session: 'morning' | 'afternoon';
    exempt?: boolean;
    unpaid?: boolean;
    note?: string;
    createdAt?: string;
    createdBy?: string;
}

interface WorkScheduleRecord {
    id: string;
    empId: number;
    date: string; // YYYY-MM-DD
    session: 'morning' | 'afternoon' | 'off';
    note?: string;
    createdAt?: string;
    createdBy?: string;
}

type LeaveSession = 'morning' | 'afternoon';
const playTingSound = () => {
    try {
        if (!sharedAudioCtx) sharedAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        if (sharedAudioCtx?.state === 'suspended') sharedAudioCtx.resume();
        const actx = sharedAudioCtx!;
        const osc = actx.createOscillator();
        const gain = actx.createGain();
        osc.connect(gain); gain.connect(actx.destination);
        osc.type = 'sine'; osc.frequency.value = 1046.50; // C5 note (ting)
        gain.gain.setValueAtTime(0.3, actx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, actx.currentTime + 0.3);
        osc.start(actx.currentTime); osc.stop(actx.currentTime + 0.3);
    } catch (e) { console.error('Audio ting error', e); }
};

const { Title, Text } = Typography;

// ===== TYPES =====
interface Employee {
    id: number;
    name: string;
    username: string;
    type: 'Official' | 'Seasonal';
    baseSalary: number;
    isHourly?: boolean;
    bankId?: string;
    bankAccount?: string;
    bankAccountName?: string;
}

interface ShiftStatus {
    am: 0 | 1 | 2;
    pm: 0 | 1 | 2;
}

interface FineRecord {
    id?: string;
    attendanceLogId?: string | number;
    empId: number;
    type: string;
    detail: string;
    amount: number;
    date?: string; // ISO string — ngày tạo phạt
    attendanceDate?: string;
    workDate?: string;
    dueAt?: string;
    taskType?: string;
    source?: string; // nguồn tạo phạt
    disabled?: boolean;
    taskId?: number | string;
    taskCode?: string;
    taskTitle?: string;
    cycle?: number;
    multiplier?: number;
    rejectionReason?: string;
}


// Payroll periods follow the business date of a penalty. Automatic TMDT
// fines also carry `date` (when the system discovered them) for audit/history,
// but that timestamp must never pull a September SLA violation into October.
const finePeriodDate = (fine: Partial<FineRecord> | undefined) => {
    const attendanceDate = String(fine?.attendanceDate || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(attendanceDate) ? attendanceDate : fine?.date;
};

// Project legacy policy-start wording from the stored business date. This is
// display-only: IDs, override keys, audit entries and persisted fines remain
// unchanged, including frozen payroll statements.
const fineDisplayDetail = (fine: Partial<FineRecord> | undefined) => {
    const detail = String(fine?.detail || '');
    if (!['ecommerce_overdue', 'ecommerce_mismatch'].includes(fine?.source || '')) return detail;
    const violationDate = String(fine?.attendanceDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(violationDate)) return detail;
    const label = violationDate.split('-').reverse().join('/');
    return detail.replace(/((?:trễ SLA từ ngày|trong ngày)\s+)23\/09\/2026/i, `$1${label}`);
};

const ensureFineId = (fine: FineRecord, index = 0): FineRecord => ({
    ...fine,
    id: fine.id || `fine-${fine.source || 'manual'}-${fine.empId}-${fine.date || 'nodate'}-${fine.amount || 0}-${index}`,
});

const getFineOverrideKey = (fine: FineRecord) => [
    fine.source || 'system',
    fine.empId,
    fine.type,
    fine.detail,
    fine.date || '',
    fine.amount,
].join('|');

const getFineContentKey = (fine: Partial<FineRecord> | undefined) => {
    if (!fine) return '';
    return [
        fine.source || 'manual',
        fine.empId || '',
        fine.type || '',
        fine.detail || '',
        fine.date || '',
        fine.amount || 0,
    ].join('|');
};

const normalizeFineFingerprintText = (value: unknown) => String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('vi-VN');

const getManualFineFingerprint = (fine: Partial<FineRecord>) => [
    Number(fine.empId || 0),
    normalizeFineFingerprintText(fine.type),
    normalizeFineFingerprintText(fine.detail),
    Math.round(Number(fine.amount || 0)),
    fine.date && dayjs(fine.date).isValid() ? dayjs(fine.date).format('YYYY-MM-DD') : '',
].join('|');

const getFineRecordKey = (fine: Partial<FineRecord> | undefined) => {
    if (!fine) return '';
    return fine.id || getFineContentKey(fine);
};

const getFineRecordKeys = (fine: Partial<FineRecord> | undefined) => {
    if (!fine) return [];
    return [fine.id || '', getFineContentKey(fine)].filter(Boolean);
};

const getDeletedFineKeys = (logs: any[] = []) => {
    const deletedKeys = new Set<string>(logs
        .filter(log => log?.action === 'delete' && !log.leaveApproval && log?.before)
        .flatMap(log => getFineRecordKeys(log.before))
        .filter(Boolean));
    // A deliberate restoration is the only operation allowed to clear a
    // historical delete tombstone. Ordinary edits keep the deletion durable.
    logs
        .filter(log => log?.restoresDeletedFine === true && log?.after)
        .flatMap(log => getFineRecordKeys(log.after))
        .forEach(key => deletedKeys.delete(key));
    return deletedKeys;
};

const mergeFinesWithDeletes = (
    dbFines: FineRecord[] = [],
    snapshotFines: FineRecord[] = [],
    auditLogs: any[] = [],
    dbAuditLogs: any[] = [],
    snapshotAuditLogs: any[] = [],
) => {
    const deletedKeys = getDeletedFineKeys(auditLogs);
    const merged = new Map<string, FineRecord>();
    const dbLogIds = new Set(dbAuditLogs.map(log => log?.id).filter(Boolean));
    const snapshotHasNewChange = (fine: FineRecord) => snapshotAuditLogs.some(log => {
        if (!log?.id || dbLogIds.has(log.id)) return false;
        const target = log.after || log.before;
        return target && getFineRecordKeys(target).some(key => key === fine.id || key === getFineContentKey(fine));
    });

    dbFines.forEach((fine, index) => {
        const fineWithId = ensureFineId(fine, index);
        const key = getFineRecordKey(fine);
        const deleted = getFineRecordKeys(fineWithId).some(item => deletedKeys.has(item));
        if (key && !deleted) merged.set(key, fineWithId);
    });

    snapshotFines.forEach((fine, index) => {
        const fineWithId = ensureFineId(fine, index);
        const key = getFineRecordKey(fine);
        const deleted = getFineRecordKeys(fineWithId).some(item => deletedKeys.has(item));
        // Schedule fines are generated and withdrawn by the server. A stale
        // renderer snapshot must not recreate one the reconciliation removed.
        if (['attendance-schedule', 'attendance-official-absence', 'attendance-missing-checkout'].includes(fine.source || '') && !merged.has(key)) return;
        // A stale renderer must not overwrite a fine that was edited in the DB.
        // A local record wins only when this snapshot also contains a new audit action for it.
        if (key && !deleted && (!merged.has(key) || snapshotHasNewChange(fineWithId))) {
            merged.set(key, fineWithId);
        }
    });

    return Array.from(merged.values());
};

const mergeAuditLogs = (dbLogs: any[] = [], snapshotLogs: any[] = []) => {
    const merged = new Map<string, any>();
    [...dbLogs, ...snapshotLogs].forEach((log, index) => {
        const key = log?.id || `${log?.timestamp || ''}|${log?.action || ''}|${log?.note || ''}|${index}`;
        merged.set(key, log);
    });
    return Array.from(merged.values());
};

const getReturnFineCode = (detail?: string) => {
    const match = String(detail || '').match(/Mã phiếu:\s*([^)]+)/i);
    return match?.[1]?.trim() || '';
};

const normalizeReturnFineDates = async (api: any, extraFines: FineRecord[]) => {
    const returnCodes = Array.from(new Set(
        (extraFines || [])
            .filter(fine => fine.source === 'returns')
            .map(fine => getReturnFineCode(fine.detail))
            .filter(Boolean)
    ));
    if (returnCodes.length === 0 || !api?.returns?.getAll) {
        return { fines: extraFines || [], changed: false };
    }

    const earliestFineAt = (extraFines || [])
        .filter(fine => fine.source === 'returns' && dayjs(fine.date).isValid())
        .map(fine => dayjs(fine.date).valueOf())
        .sort((a, b) => a - b)[0];
    const since = Number.isFinite(earliestFineAt)
        ? dayjs(earliestFineAt).subtract(366, 'day').startOf('day').toISOString()
        : undefined;
    const returnsRes = await api.returns.getAll({
        compact: true,
        since,
        sinceField: 'returnDate',
    });
    if (!returnsRes?.success || !Array.isArray(returnsRes.data)) {
        return { fines: extraFines || [], changed: false };
    }

    const returnDateByCode = new Map<string, string>();
    returnsRes.data.forEach((row: any) => {
        const code = String(row.complaintCode || row.returnCode || '').trim();
        const date = row.complaintDate || row.returnDate;
        if (code && date && dayjs(date).isValid()) {
            returnDateByCode.set(code, dayjs(date).toISOString());
        }
    });

    let changed = false;
    const fines = (extraFines || []).map((fine) => {
        if (fine.source !== 'returns') return fine;
        const code = getReturnFineCode(fine.detail);
        const fixedDate = returnDateByCode.get(code);
        if (!fixedDate || fine.date === fixedDate) return fine;
        changed = true;
        return { ...fine, date: fixedDate };
    });

    return { fines, changed };
};

interface PurchaseVatTracking {
    id: number;
    poNumber?: string;
    supplierName?: string;
    createdBy?: string;
    createdAt?: string;
    purchaseDate?: string;
    vatInvoiceStatus?: string;
    vatGroupId?: string | null;
    vatGroupHasVat?: boolean;
    companyVatByGroup?: Record<string, { status?: string; updatedAt?: string }>;
    vatRequiredCompanies?: string[];
}

interface ReturnOverdueTracking {
    id: number;
    complaintCode?: string;
    returnCode?: string;
    orderNumber?: string;
    complaintDate?: string;
    returnDate?: string;
    status?: string;
    packer?: string;
}

interface SalesBonusSummary {
    rate: number;
    effectiveAt: string;
    requestedFrom: string;
    requestedTo: string;
    calculationFrom: string | null;
    grossRevenue: number;
    excludedRevenue: number;
    returnRevenue: number;
    returnCount: number;
    refundRevenue: number;
    refundCount: number;
    eligibleRevenue: number;
    completedOrderCount: number;
    excludedOrderCount: number;
    bonusAmount: number;
}

const SALES_BONUS_RATE = 0.001;
const SALES_BONUS_EFFECTIVE_AT = '2026-09-01T00:00:00+07:00';
const EMPTY_SALES_BONUS_SUMMARY: SalesBonusSummary = {
    rate: SALES_BONUS_RATE,
    effectiveAt: SALES_BONUS_EFFECTIVE_AT,
    requestedFrom: '',
    requestedTo: '',
    calculationFrom: null,
    grossRevenue: 0,
    excludedRevenue: 0,
    returnRevenue: 0,
    returnCount: 0,
    refundRevenue: 0,
    refundCount: 0,
    eligibleRevenue: 0,
    completedOrderCount: 0,
    excludedOrderCount: 0,
    bonusAmount: 0,
};

interface RefundOverdueTracking {
    id: number;
    refundCode?: string;
    orderNumber?: string;
    refundDate?: string;
    status?: string;
}

interface BonusRecord {
    id: string;
    empId: number;
    type: string;
    detail: string;
    amount: number;
    date?: string; // ISO string — ngày tạo thưởng
    createdBy?: string;
    createdByName?: string;
    overtimeHours?: number;
    overtimeRate?: number;
}

interface LockedPeriod {
    id: string;
    start: string; // ISO — đầu kỳ
    end: string;   // ISO — cuối kỳ
    lockedAt: string;
    lockedBy: string;
    snapshotKey?: string;
    payrollSnapshot?: LockedPayrollSnapshot;
}

interface LockedPayrollSnapshot {
    version: 1;
    capturedAt: string;
    capturedBy: string;
    rows: any[];
    packingLogs: PackingOrderLog[];
    fines: FineRecord[];
    bonuses: BonusRecord[];
    sourceSummary: {
        packingOrderCount: number;
        packingTotalUnits: number;
        salesBonusSummary?: SalesBonusSummary;
    };
}

interface BonusAuditLog {
    id: string;
    bonusId: string;
    action: 'create' | 'edit' | 'delete';
    timestamp: string;
    before?: Partial<BonusRecord>;
    after?: Partial<BonusRecord>;
    note: string;
    changedBy?: string;
    changedByName?: string;
}

interface FineAuditLog {
    id: string;
    action: 'create' | 'edit' | 'delete';
    timestamp: string;
    changedBy?: string;
    changedByName?: string;
    before?: Partial<FineRecord>;
    after?: Partial<FineRecord>;
    note: string;
    restoresDeletedFine?: boolean;
}

interface FineWaiverRecord {
    id: string;
    fine: FineRecord;
    waivedAt: string;
    reason: string;
    // Admin took the credit back: the fine is charged again, and the record
    // stays so the period cannot earn a second credit.
    revokedAt?: string;
    revokedBy?: string;
    revokeReason?: string;
}

const isActiveFineWaiver = (waiver: FineWaiverRecord | null | undefined) => Boolean(waiver) && !waiver!.revokedAt;

interface AttendanceLog {
    empId: number;
    time: string;
    status: string;
    shift: string;
}

interface FundTransaction {
    id: string; // unique ID
    date: string;
    createdAt?: string;
    createdBy?: string;
    updatedAt?: string;
    updatedBy?: string;
    note: string;
    type: 'in' | 'out';
    amount: number;
    person: string;
}

interface FundAuditLog {
    timestamp: string;
    action: 'create' | 'edit' | 'delete';
    txId: string;
    detail: string;
    oldData?: Partial<FundTransaction>;
    newData?: Partial<FundTransaction>;
}

interface PackingLog {
    id: string;
    timestamp: string;
    person: string;
    oldLevel1: number;
    oldLevel10: number;
    newLevel1: number;
    newLevel10: number;
    oldTotal: number;
    newTotal: number;
    note: string;
}

// === Chi tiết đóng gói theo từng đơn hàng (giống Thẻ kho) ===
interface PackingOrderItem {
    sku: string;
    productName: string;
    variant?: string;
    quantity: number;
    packingSourceSku?: string;
    packingLevel?: string;
    packingUnit?: string;
    packingUnitPrice?: number;
    packingUnits?: number;
    packingIncome?: number;
}

interface PackingOrderLog {
    id: string;
    timestamp: string;
    orderNumber: string;       // Mã đơn hàng
    platform: 'Shopee' | 'TikTok' | 'POS' | 'Web' | 'Khác';
    customerName: string;
    packer: string;            // Người đóng gói
    items: PackingOrderItem[];
    totalSKU: number;          // Tổng SKU đóng cho đơn này
    orderCount?: number;       // Compact payroll rows can represent multiple orders
    status: 'completed' | 'issue'; // issue = đóng sai/thiếu
    note?: string;
}

interface PenaltyConfig {
    graceMinutes: number;
    // NV Chính thức - 3 mức phạt muộn
    officialFineLevel1: number;  // 6-15 phút
    officialFineLevel2: number;  // 16-30 phút
    officialFineLevel3: number;  // >30 phút
    // NV Thời vụ - 3 mức phạt muộn
    seasonalFineLevel1: number;
    seasonalFineLevel2: number;
    seasonalFineLevel3: number;
    // Đóng gói sai
    wrongOrderFineOfficial: number;
    wrongOrderFineSeasonal: number;
    // Ca làm việc
    morningStart: string; // '08:00'
    afternoonStart: string; // '13:30'
    scheduleHistory?: AttendanceScheduleVersion[];
    // Ngày công chuẩn
    standardWorkDays: number; // 26
    packingCommission?: PackingCommissionConfig;
}

interface AttendanceScheduleVersion {
    effectiveAt: string;
    morningStart: string;
    afternoonStart: string;
    graceMinutes: number;
    employeeTypes?: Array<'Official' | 'Seasonal'>;
    updatedBy?: string;
}

const getBangkokMidnightIso = (date: dayjs.Dayjs) => {
    const dateKey = date.format('YYYY-MM-DD');
    return new Date(`${dateKey}T00:00:00+07:00`).toISOString();
};

const getAttendanceScheduleAt = (
    config: PenaltyConfig,
    timestamp?: string,
    employeeType?: 'Official' | 'Seasonal',
) => {
    const fallback = {
        morningStart: config.morningStart,
        afternoonStart: config.afternoonStart,
        graceMinutes: Number(config.graceMinutes || 0),
    };
    const at = Date.parse(timestamp || '');
    if (!Number.isFinite(at)) return fallback;
    const versions = [...(config.scheduleHistory || [])]
        .filter(version => Number.isFinite(Date.parse(version.effectiveAt)))
        .sort((left, right) => Date.parse(left.effectiveAt) - Date.parse(right.effectiveAt));
    let selected = fallback;
    versions.forEach(version => {
        const appliesToEmployee = !version.employeeTypes?.length
            || !employeeType
            || version.employeeTypes.includes(employeeType);
        if (Date.parse(version.effectiveAt) <= at && appliesToEmployee) {
            selected = {
                morningStart: version.morningStart,
                afternoonStart: version.afternoonStart,
                graceMinutes: Number(version.graceMinutes || 0),
            };
        }
    });
    return selected;
};

type PackingDifficulty = 'easy' | 'medium' | 'high';

interface CustomPackingLevel {
    key: string;
    label: string;
    unit: string;
}

interface PackingCommissionConfig {
    rates: Record<string, number>;
    skuLevels: Record<string, string>;
    customLevels?: CustomPackingLevel[];
    history?: PackingCommissionVersion[];
    saleDates?: string[];
    saleMultiplier?: number;
    saleEffectiveAt?: string;
    updatedAt?: string;
    updatedBy?: string;
}

interface PackingCommissionVersion {
    effectiveAt: string;
    rates: Record<string, number>;
    skuLevels: Record<string, string>;
    customLevels?: CustomPackingLevel[];
    saleDates?: string[];
    saleMultiplier?: number;
    saleEffectiveAt?: string;
    updatedBy?: string;
}

interface PackingCatalogItem {
    sku: string;
    productName: string;
    memberSkus: string[];
}

const PACKING_LEVELS: Array<{ key: PackingDifficulty; label: string; color: string }> = [
    { key: 'easy', label: 'Dễ', color: 'green' },
    { key: 'medium', label: 'Trung bình', color: 'gold' },
    { key: 'high', label: 'Cao', color: 'red' },
];

const DEFAULT_PACKING_COMMISSION: PackingCommissionConfig = {
    rates: { easy: 20, medium: 30, high: 40 },
    skuLevels: {},
    saleDates: [],
    saleMultiplier: 1,
};

// The tiered packing policy starts in September 2026. Earlier payroll periods
// must keep the original flat 20 VND/SKU calculation even if config history or
// normalized packing fields are edited later.
const PACKING_COMMISSION_POLICY_START = dayjs('2026-09-01').startOf('day');
const LEGACY_PACKING_UNIT_PRICE = 20;

const PACKING_WEEKLY_REWARD_AMOUNT = 100000;
const PACKING_WEEKLY_REWARD_START = dayjs('2026-08-31').startOf('day');
// Recurring marketplace campaigns plus the traditional mid/end-month campaigns.
// Full YYYY-MM-DD values remain supported for one-off exceptions.
const PACKING_SALE_DATES = ['01-01', '02-02', '03-03', '04-04', '05-05', '06-06', '07-07', '08-08', '09-09', '10-10', '11-11', '12-12', '*-15', '*-25'];
const PACKING_SALE_MULTIPLIER = 1.5;

const normalizePackingSku = (value: unknown) => String(value || '').trim().toUpperCase();

const yieldToRenderer = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));

const parsePackingComboItems = (value: unknown): Array<{ sku: string; quantity: number }> => {
    try {
        const parsed = typeof value === 'string' ? JSON.parse(value || '[]') : value;
        if (!Array.isArray(parsed)) return [];
        return parsed.map(item => ({
            sku: normalizePackingSku(item?.sku || item?.variantSku),
            quantity: Math.max(0, Number(item?.quantity ?? item?.qty ?? 0)),
        })).filter(item => item.sku && item.quantity > 0);
    } catch {
        return [];
    }
};

const normalizeCustomPackingLevels = (levels?: CustomPackingLevel[]) => (Array.isArray(levels) ? levels : [])
    .map(level => ({
        key: String(level?.key || '').trim(),
        label: String(level?.label || '').trim(),
        unit: String(level?.unit || 'gói').trim() || 'gói',
    }))
    .filter(level => level.key && level.label && !PACKING_LEVELS.some(option => option.key === level.key));

const normalizePackingRates = (rates?: Record<string, number>, customLevels: CustomPackingLevel[] = []) => {
    const normalized: Record<string, number> = {
        easy: Math.max(0, Number(rates?.easy ?? DEFAULT_PACKING_COMMISSION.rates.easy)),
        medium: Math.max(0, Number(rates?.medium ?? DEFAULT_PACKING_COMMISSION.rates.medium)),
        high: Math.max(0, Number(rates?.high ?? DEFAULT_PACKING_COMMISSION.rates.high)),
    };
    customLevels.forEach(level => { normalized[level.key] = Math.max(0, Number(rates?.[level.key] || 0)); });
    return normalized;
};

const normalizePackingSkuLevels = (skuLevels?: Record<string, string>, validLevelKeys: string[] = PACKING_LEVELS.map(level => level.key)) => Object.fromEntries(
    Object.entries(skuLevels || {})
        .map(([sku, level]) => [normalizePackingSku(sku), level])
        .filter(([sku, level]) => Boolean(sku) && validLevelKeys.includes(level))
) as Record<string, string>;

const normalizePackingCommission = (value?: Partial<PackingCommissionConfig> | null): PackingCommissionConfig => {
    const customLevels = normalizeCustomPackingLevels(value?.customLevels);
    const validLevelKeys = [...PACKING_LEVELS.map(level => level.key), ...customLevels.map(level => level.key)];
    const rates = normalizePackingRates(value?.rates, customLevels);
    const skuLevels = normalizePackingSkuLevels(value?.skuLevels, validLevelKeys);
    const history = (Array.isArray(value?.history) ? value.history : [])
        .filter(version => version?.effectiveAt && dayjs(version.effectiveAt).isValid())
        .map(version => {
            const versionCustomLevels = normalizeCustomPackingLevels(version.customLevels);
            const versionKeys = [...PACKING_LEVELS.map(level => level.key), ...versionCustomLevels.map(level => level.key)];
            return {
                effectiveAt: version.effectiveAt,
                rates: normalizePackingRates(version.rates, versionCustomLevels),
                skuLevels: normalizePackingSkuLevels(version.skuLevels, versionKeys),
                customLevels: versionCustomLevels,
                saleDates: Array.isArray(version.saleDates) ? version.saleDates.filter(date => /^(?:\*-\d{2}|\d{2}-\d{2}|\d{4}-\d{2}-\d{2})$/.test(String(date))) : [],
                saleMultiplier: Math.max(1, Number(version.saleMultiplier || 1)),
                saleEffectiveAt: version.saleEffectiveAt,
                updatedBy: version.updatedBy,
            };
        });
    if (value?.updatedAt && dayjs(value.updatedAt).isValid() && !history.some(version => version.effectiveAt === value.updatedAt)) {
        history.push({
            effectiveAt: value.updatedAt,
            rates,
            skuLevels,
            customLevels,
            saleDates: [],
            saleMultiplier: 1,
            saleEffectiveAt: undefined,
            updatedBy: value.updatedBy,
        });
    }
    history.sort((left, right) => dayjs(left.effectiveAt).valueOf() - dayjs(right.effectiveAt).valueOf());
    return {
        rates,
        skuLevels,
        customLevels,
        history,
        saleDates: Array.isArray(value?.saleDates)
            ? value.saleDates.filter(date => /^(?:\*-\d{2}|\d{2}-\d{2}|\d{4}-\d{2}-\d{2})$/.test(String(date)))
            : DEFAULT_PACKING_COMMISSION.saleDates,
        saleMultiplier: value?.saleMultiplier === undefined
            ? DEFAULT_PACKING_COMMISSION.saleMultiplier
            : Math.max(1, Number(value.saleMultiplier || 1)),
        saleEffectiveAt: value?.saleEffectiveAt || DEFAULT_PACKING_COMMISSION.saleEffectiveAt,
        updatedAt: value?.updatedAt,
        updatedBy: value?.updatedBy,
    };
};

const formatPackingSaleDates = (dates?: string[]) => (dates || [])
    .map(date => /^\d{2}-\d{2}$/.test(String(date))
        ? dayjs(`2000-${date}`).format('DD/MM')
        : /^\*-\d{2}$/.test(String(date)) ? `${String(date).slice(2)}/*`
        : dayjs(date).isValid() ? dayjs(date).format('DD/MM/YYYY') : '')
    .filter(Boolean)
    .join(', ');

const parsePackingSaleDates = (value: string) => [...new Set(value
    .split(/[,;\n]+/)
    .map(raw => raw.trim())
    .filter(Boolean)
    .map(raw => {
        const recurringDay = raw.match(/^(\d{1,2})[\/-]\*$/);
        if (recurringDay) {
            const day = Number(recurringDay[1]);
            return day >= 1 && day <= 31 ? `*-${String(day).padStart(2, '0')}` : '';
        }
        const match = raw.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?$/);
        if (!match) return '';
        if (!match[3]) {
            const month = Number(match[2]);
            const day = Number(match[1]);
            const recurring = dayjs(`2000-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
            return recurring.isValid() && recurring.date() === day && recurring.month() + 1 === month
                ? `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                : '';
        }
        const year = Number(match[3]);
        const date = dayjs(`${year}-${String(Number(match[2])).padStart(2, '0')}-${String(Number(match[1])).padStart(2, '0')}`);
        return date.isValid() && date.date() === Number(match[1]) && date.month() + 1 === Number(match[2])
            ? date.format('YYYY-MM-DD')
            : '';
    })
    .filter(Boolean))].sort();

const LEGACY_PACKING_COMMISSION = normalizePackingCommission({
    rates: { easy: LEGACY_PACKING_UNIT_PRICE, medium: LEGACY_PACKING_UNIT_PRICE, high: LEGACY_PACKING_UNIT_PRICE },
    skuLevels: {},
});

const packingCommissionRuntimeCache = new WeakMap<object, {
    current: PackingCommissionConfig;
    history: Array<{ effectiveAt: number; commission: PackingCommissionConfig }>;
}>();

const getPackingCommissionRuntime = (rawCommission?: PackingCommissionConfig) => {
    const source = rawCommission || DEFAULT_PACKING_COMMISSION;
    const cached = packingCommissionRuntimeCache.get(source);
    if (cached) return cached;

    const current = normalizePackingCommission(source);
    const runtime = {
        current,
        history: (current.history || []).map(version => ({
            effectiveAt: dayjs(version.effectiveAt).valueOf(),
            commission: normalizePackingCommission({
                rates: version.rates,
                skuLevels: version.skuLevels,
                customLevels: version.customLevels,
                saleDates: version.saleDates,
                saleMultiplier: version.saleMultiplier,
                saleEffectiveAt: version.saleEffectiveAt,
            }),
        })),
    };
    packingCommissionRuntimeCache.set(source, runtime);
    return runtime;
};

const getPackingLevelOptions = (commission: PackingCommissionConfig) => [
    ...PACKING_LEVELS.map(level => ({ ...level, unit: 'gói', rate: commission.rates[level.key] })),
    ...(commission.customLevels || []).map(level => ({ ...level, color: 'cyan', rate: commission.rates[level.key] || 0 })),
];

// Rates typed directly in the assignment dialog are stored as ordinary custom
// levels (so payroll needs no new data shape) under this key prefix, and one
// level is shared by every product assigned the same rate.
const PACKING_CUSTOM_RATE_CHOICE = '__custom_rate__';
const PACKING_CUSTOM_RATE_KEY_PREFIX = 'custom-rate-';
const isPackingCustomRateLevel = (key: string) => key.startsWith(PACKING_CUSTOM_RATE_KEY_PREFIX);

const getPackingLevelOption = (commission: PackingCommissionConfig, key: string) =>
    getPackingLevelOptions(commission).find(level => level.key === key)
    || { key: 'easy', label: 'Dễ', unit: 'gói', color: 'green', rate: commission.rates.easy };

// === Điều chỉnh lương thủ công (Admin) ===
// Key = `${empId}_${YYYY-MM}` ví dụ: "3_2026-04"
interface PayrollOverride {
    // Cài đặt người nhận cũ — không còn áp dụng, chỉ giữ để đọc dữ liệu cũ.
    salesBonusEligible?: boolean;
    packingIncomeEligible?: boolean;
    incomeRecipients?: { packing?: boolean; sales?: boolean };
    bonusDecisions?: BonusDecisionMap; // Trả / Tạm giữ / Trừ từng khoản thưởng của tháng
    extraShifts?: number;   // Thêm ca thủ công (cộng vào số ca điểm danh)
    extraAdjust?: number;   // Điều chỉnh tiền thêm (+/-)
    adjustNote?: string;    // Ghi chú điều chỉnh
    updatedAt?: string;     // Thời gian sửa
    updatedBy?: string;     // Admin nào sửa
}

function applyPayrollIncomeSettings(overrides: Record<string, PayrollOverride>, settings: PayrollIncomeSettings) {
    const next = { ...overrides };
    for (const employee of settings.employees) {
        const key = `${employee.id}_${settings.periodKey}`;
        const current = overrides[key];
        const packingEnabled = current?.incomeRecipients?.packing !== false;
        const salesEnabled = employee.type === 'Official' && current?.incomeRecipients?.sales !== false;
        if (employee.packing === packingEnabled && employee.sales === salesEnabled) continue;
        const incomeRecipients = employee.type === 'Official'
            ? { packing: employee.packing, sales: employee.sales }
            : { packing: employee.packing };
        next[key] = { ...current, incomeRecipients };
    }
    return next;
}

const normalizeAttendanceText = (value?: string | null) =>
    (value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

const isTemporarilyExcludedFine = (fine: Partial<FineRecord>) => {
    // Exclude retired export penalties from live payroll, including stale
    // local snapshots. Frozen payroll statements retain their original rows.
    if (['ecommerce_overdue', 'ecommerce_mismatch'].includes(fine.source || '')
        || /^fine-ecommerce-(overdue|mismatch)-/.test(String(fine.id || ''))
        || ['đơn tmdt trễ hạn', 'đơn tmdt trễ hẹn', 'đơn tmdt cần kiểm tra quá ngày',
            'đơn tmđt trễ hạn', 'đơn tmđt trễ hẹn', 'đơn tmđt cần kiểm tra quá ngày']
            .includes(String(fine.type || '').trim().toLocaleLowerCase('vi-VN'))) return true;
    if (fine.source === 'prepack-shortfall'
        || String(fine.id || '').startsWith('fine-prepack-shortfall-')
        || String(fine.type || '').trim().toLocaleLowerCase('vi-VN') === 'thiếu đóng gói sẵn') return true;
    return String(fine.source || '').startsWith('daily_task_')
        && normalizeAttendanceText(`${(fine as any).taskTitle || ''} ${fine.detail || ''}`).includes('tach kien 5d unicare');
};

const isSameEmployeeId = (left: unknown, right: unknown) => {
    const leftId = Number(left);
    const rightId = Number(right);
    return Number.isSafeInteger(leftId) && Number.isSafeInteger(rightId) && leftId > 0 && leftId === rightId;
};

const findExactPayrollAccount = (accounts: any[], employee: { username?: string; name?: string }) => {
    const employeeUsername = normalizeAttendanceText(employee.username || '');
    const employeeName = normalizeAttendanceText(employee.name || '');
    const exactUsernameMatches = employeeUsername
        ? accounts.filter(account => normalizeAttendanceText(account?.username || '') === employeeUsername)
        : [];
    if (exactUsernameMatches.length === 1) return exactUsernameMatches[0];
    if (exactUsernameMatches.length > 1) return null;

    const exactNameMatches = employeeName
        ? accounts.filter(account => normalizeAttendanceText(account?.fullName || '') === employeeName)
        : [];
    return exactNameMatches.length === 1 ? exactNameMatches[0] : null;
};

const isPayrollIncomeRecipientVisible = (accounts: PayrollIncomeAccount[], employee: { username?: string; name?: string }, period: string) => {
    const account: PayrollIncomeAccount | null = findExactPayrollAccount(accounts, employee);
    if (account?.employmentStatus === 'resigned') {
        const end = account.resignationDate || '';
        return /^\d{4}-\d{2}-\d{2}$/.test(end) && end > `${period}-01`;
    }
    return !account?.archived && account?.isActive !== false;
};

const findEmployeeForAttendanceLog = (
    log: { userId?: number | null; faceId?: string | null; userName?: string | null },
    employees: Employee[],
) => {
    if (!log) return null;

    if (log.userId != null) {
        const byId = employees.find(emp => emp.id === Number(log.userId));
        if (byId) return byId;
    }

    const normalizedFaceId = normalizeAttendanceText(log.faceId);
    if (normalizedFaceId) {
        // Match trực tiếp, hoặc fallback: face cũ đăng ký với username ngắn (vd: 'toan')
        // nhưng username đã migrate sang đầy đủ ('nguyendinhtoan') → kiểm tra endsWith
        const byFaceId = employees.find(emp => {
            const u = normalizeAttendanceText(emp.username);
            return u === normalizedFaceId || u.endsWith(normalizedFaceId);
        });
        if (byFaceId) return byFaceId;
    }

    const normalizedUserName = normalizeAttendanceText(log.userName);
    if (!normalizedUserName) return null;

    const byExactName = employees.find(emp => normalizeAttendanceText(emp.name) === normalizedUserName);
    if (byExactName) return byExactName;

    const byUsername = employees.find(emp => normalizeAttendanceText(emp.username) === normalizedUserName);
    if (byUsername) return byUsername;

    return null;
};

const initialEmployees: Employee[] = [
    { id: 1, name: 'Nguyễn Đình Toàn', username: 'toan', type: 'Official', baseSalary: 10000000 },
    { id: 2, name: 'Nguyễn Văn Khánh', username: 'khanh', type: 'Official', baseSalary: 10000000 },
    { id: 3, name: 'Đỗ Nguyễn Trường', username: 'truong', type: 'Seasonal', baseSalary: 25000, isHourly: true },
    { id: 4, name: 'Trần Mai Phương', username: 'phuong', type: 'Seasonal', baseSalary: 30000, isHourly: true },
];

const initialWarehousePacking = { level1Units: 6100, level10Units: 870 };

const AUGUST_2026_FINE_AMNESTY_START = dayjs('2026-08-01').startOf('day');
const AUGUST_2026_FINE_AMNESTY_END = dayjs('2026-08-31').endOf('day');

const isAugust2026WaivedFine = (fine: FineRecord) => {
    const fineDate = dayjs(finePeriodDate(fine) || '');
    if (!fineDate.isValid()) return false;
    const isInAugust = !fineDate.isBefore(AUGUST_2026_FINE_AMNESTY_START, 'day')
        && !fineDate.isAfter(AUGUST_2026_FINE_AMNESTY_END, 'day');
    const isLateFine = normalizeAttendanceText(fine.type).includes('di muon');
    return isInAugust && !isLateFine;
};

// Seed lịch sử đóng gói ban đầu
const initialPackingLogs: PackingLog[] = [
    {
        id: 'pk-seed-1',
        timestamp: '01/03/2026 08:30:00',
        person: 'Admin',
        oldLevel1: 0, oldLevel10: 0,
        newLevel1: 4200, newLevel10: 580,
        oldTotal: 0, newTotal: 4780,
        note: 'Ghi nhận sản lượng đầu tháng 03',
    },
    {
        id: 'pk-seed-2',
        timestamp: '15/03/2026 17:00:00',
        person: 'Nguyễn Đình Toàn',
        oldLevel1: 4200, oldLevel10: 580,
        newLevel1: 5500, newLevel10: 750,
        oldTotal: 4780, newTotal: 6250,
        note: 'Cập nhật giữa tháng — Nhập thêm hàng từ NCC',
    },
    {
        id: 'pk-seed-3',
        timestamp: '28/03/2026 16:45:00',
        person: 'Nguyễn Văn Khánh',
        oldLevel1: 5500, oldLevel10: 750,
        newLevel1: 6100, newLevel10: 870,
        oldTotal: 6250, newTotal: 6970,
        note: 'Chốt cuối tháng 03 — Kiểm kho lần cuối',
    },
];

// Removed mock packingOrderLogsData to use real-time state below.

const finesData: FineRecord[] = []; // Xóa mock — phạt thực nhập tay qua extraFines

const VIET_QR_BANKS = [
    { value: 'VCB', label: 'Vietcombank (VCB)' },
    { value: 'BIDV', label: 'BIDV' },
    { value: 'VTB', label: 'Vietinbank (CTG)' },
    { value: 'AGR', label: 'Agribank' },
    { value: 'TCB', label: 'Techcombank (TCB)' },
    { value: 'MB', label: 'MB Bank' },
    { value: 'VPB', label: 'VPBank' },
    { value: 'ACB', label: 'ACB' },
    { value: 'STB', label: 'Sacombank' },
    { value: 'SHB', label: 'SHB' },
    { value: 'TPB', label: 'TPBank' },
    { value: 'VIB', label: 'VIB' },
    { value: 'HDB', label: 'HDBank' },
    { value: 'OCB', label: 'OCB' },
    { value: 'MSB', label: 'MSB' },
    { value: 'EIB', label: 'Eximbank' },
    { value: 'LPB', label: 'LienVietPostBank' },
    { value: 'SEAB', label: 'SeABank' },
    { value: 'NAB', label: 'Nam A Bank' },
    { value: 'BAB', label: 'Bac A Bank' },
];

const manualBonuses: BonusRecord[] = []; // Xóa mock — thưởng nhập tay qua extraBonuses

const OVERTIME_FIRST_HOUR_RATE = 30000;
const OVERTIME_NEXT_HOUR_RATE = 40000;

const calculateOvertimeBonus = (hours: number) => {
    const normalizedHours = Math.max(Number(hours) || 0, 0);
    const firstHour = Math.min(normalizedHours, 1);
    const nextHours = Math.max(normalizedHours - 1, 0);
    return Math.round(firstHour * OVERTIME_FIRST_HOUR_RATE + nextHours * OVERTIME_NEXT_HOUR_RATE);
};

const weekDays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const attendanceMatrix: ShiftStatus[][] = [
    [{ am: 1, pm: 1 }, { am: 1, pm: 1 }, { am: 2, pm: 1 }, { am: 1, pm: 1 }, { am: 1, pm: 1 }, { am: 1, pm: 1 }, { am: 0, pm: 0 }],
    [{ am: 1, pm: 1 }, { am: 1, pm: 2 }, { am: 1, pm: 1 }, { am: 1, pm: 1 }, { am: 1, pm: 1 }, { am: 0, pm: 0 }, { am: 1, pm: 1 }],
    [{ am: 1, pm: 0 }, { am: 1, pm: 0 }, { am: 1, pm: 1 }, { am: 0, pm: 1 }, { am: 1, pm: 0 }, { am: 1, pm: 0 }, { am: 0, pm: 0 }],
    [{ am: 0, pm: 1 }, { am: 0, pm: 1 }, { am: 1, pm: 0 }, { am: 1, pm: 1 }, { am: 0, pm: 1 }, { am: 1, pm: 1 }, { am: 0, pm: 0 }],
];

const attendanceLogs: AttendanceLog[] = []; // Xóa mock — dùng liveAttendanceLogs từ DB

const fundTransactions: FundTransaction[] = []; // Xóa mock — giao dịch thực nhập tay
const FUND_TX_EDIT_WINDOW_MS = 60 * 60 * 1000;

const getFundTxCreatedMs = (tx: FundTransaction) => {
    if (tx.createdAt) {
        const createdAt = new Date(tx.createdAt).getTime();
        if (!Number.isNaN(createdAt)) return createdAt;
    }

    const idTimestamp = String(tx.id || '').match(/^f(\d{12,})$/)?.[1];
    if (idTimestamp) {
        const createdAt = Number(idTimestamp);
        if (!Number.isNaN(createdAt)) return createdAt;
    }

    return null;
};

// ===== HELPERS =====
const fmt = (v: number) => new Intl.NumberFormat('vi-VN').format(Math.round(v)) + ' đ';
const fmtCompactMoney = (v: number) => {
    const absoluteValue = Math.abs(Math.round(v));
    if (absoluteValue < 1000) return `${absoluteValue}đ`;
    if (absoluteValue >= 1000000) {
        return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(absoluteValue / 1000000)}Tr`;
    }
    return `${Math.round(absoluteValue / 1000)}K`;
};

// Hoa hồng đóng gói tính theo số gói thực tế trên từng dòng đơn hàng.
const RETURN_OVERDUE_FINE_FIRST_AMOUNT = 30000;
const RETURN_OVERDUE_FINE_DAILY_INCREMENT = 10000;
const RETURN_FIRST_FINE_AFTER_DAYS = 10;
const REFUND_FIRST_FINE_AFTER_DAYS = 8;
const RETURN_FINE_POLICY_EFFECTIVE_AT = dayjs('2026-09-04T00:00:00');
const RETURN_OVERDUE_RESPONSIBLE_USERNAME = 'nguyendinhtoan';
const REFUND_OVERDUE_POLICY_EFFECTIVE_AT = dayjs('2026-09-04T00:00:00');
const REFUND_OVERDUE_RESPONSIBLE_USERNAME = 'nguyenvankhanh';

const getRawReturnFirstFineDate = (returnAt: dayjs.Dayjs) => {
    const normalFirstFineAt = returnAt.startOf('day').add(RETURN_FIRST_FINE_AFTER_DAYS, 'day');
    return normalFirstFineAt.isBefore(RETURN_FINE_POLICY_EFFECTIVE_AT)
        ? RETURN_FINE_POLICY_EFFECTIVE_AT
        : normalFirstFineAt;
};

const moveToNextReturnFineDay = (date: dayjs.Dayjs) => {
    let cursor = date.startOf('day');
    while (isVietnamRestDay(cursor)) cursor = cursor.add(1, 'day');
    return cursor;
};

const addReturnFineDays = (start: dayjs.Dayjs, count: number) => {
    let cursor = moveToNextReturnFineDay(start);
    let added = 0;
    while (added < Math.max(0, count)) {
        cursor = cursor.add(1, 'day');
        if (!isVietnamRestDay(cursor)) added += 1;
    }
    return cursor;
};

const getReturnFineDate = (returnAt: dayjs.Dayjs, stage: number) =>
    addReturnFineDays(getRawReturnFirstFineDate(returnAt), Math.max(0, stage - 1));

const getReturnFineId = (returnId: number, returnAt: dayjs.Dayjs, stage: number) => {
    const penaltyDate = getReturnFineDate(returnAt, stage);
    return `return-overdue-${returnId}-stage-${stage}-day10-workday-${penaltyDate.format('YYYYMMDD')}`;
};

const getReturnFineStage = (returnAt: dayjs.Dayjs, now = dayjs()) => {
    const firstFineAt = getReturnFineDate(returnAt, 1);
    if (now.isBefore(firstFineAt)) return 0;
    let stage = 0;
    while (stage < 366 && !now.isBefore(getReturnFineDate(returnAt, stage + 1))) stage += 1;
    return stage;
};

const getReturnFineAmount = (stage: number) =>
    RETURN_OVERDUE_FINE_FIRST_AMOUNT + (Math.max(1, stage) - 1) * RETURN_OVERDUE_FINE_DAILY_INCREMENT;

const getRawRefundFirstFineDate = (refundAt: dayjs.Dayjs) => {
    const normalFirstFineAt = refundAt.startOf('day').add(REFUND_FIRST_FINE_AFTER_DAYS, 'day');
    return normalFirstFineAt.isBefore(REFUND_OVERDUE_POLICY_EFFECTIVE_AT)
        ? REFUND_OVERDUE_POLICY_EFFECTIVE_AT
        : normalFirstFineAt;
};

const getRefundFineDate = (refundAt: dayjs.Dayjs, stage: number) =>
    addReturnFineDays(getRawRefundFirstFineDate(refundAt), Math.max(0, stage - 1));

const getRefundFineStage = (refundAt: dayjs.Dayjs, now = dayjs()) => {
    const firstFineAt = getRefundFineDate(refundAt, 1);
    if (now.isBefore(firstFineAt)) return 0;
    let stage = 0;
    while (stage < 366 && !now.isBefore(getRefundFineDate(refundAt, stage + 1))) stage += 1;
    return stage;
};

const getRefundFineId = (refundId: number, refundAt: dayjs.Dayjs, stage: number) => {
    const penaltyDate = getRefundFineDate(refundAt, stage);
    return `refund-overdue-${refundId}-stage-${stage}-workday-${penaltyDate.format('YYYYMMDD')}`;
};

const getRequiredCompanyVatEntries = (purchase: PurchaseVatTracking) => {
    const companyVat = purchase.companyVatByGroup || {};
    const required = [...new Set((purchase.vatRequiredCompanies || [])
        .map(company => String(company || '').trim())
        .filter(company => company && normalizeAttendanceText(company) !== normalizeAttendanceText('Chưa chọn công ty')))];
    if (required.length > 0) {
        return required.map(company => Object.entries(companyVat).find(([name]) =>
            normalizeAttendanceText(name) === normalizeAttendanceText(company))?.[1] || { status: 'pending' });
    }
    return Object.entries(companyVat)
        .filter(([name]) => normalizeAttendanceText(name) !== normalizeAttendanceText('Chưa chọn công ty'))
        .map(([, vat]) => vat);
};

const isCompanyVatComplete = (purchase: PurchaseVatTracking, completedBefore?: dayjs.Dayjs) => {
    const entries = getRequiredCompanyVatEntries(purchase);
    if (entries.length === 0) return false;
    return entries.every(vat => {
        const valid = ['uploaded', 'verified', 'thht', 'no_vat'].includes(String(vat?.status || '').toLowerCase());
        if (!valid || !completedBefore) return valid;
        const updatedAt = vat?.updatedAt ? dayjs(vat.updatedAt) : null;
        return Boolean(updatedAt?.isValid() && !updatedAt.isAfter(completedBefore));
    });
};
const DEADLINE_OVERDUE_FINE_OFFICIAL = 50000;
const getAssignmentDeadlineFineAmount = (task: any): number => {
    try {
        const attachments = typeof task?.attachments === 'string'
            ? JSON.parse(task.attachments)
            : (task?.attachments || {});
        const amount = Number(attachments?.assignment?.deadlinePenaltyAmount);
        return Number.isFinite(amount) && amount >= 0 ? amount : DEADLINE_OVERDUE_FINE_OFFICIAL;
    } catch {
        return DEADLINE_OVERDUE_FINE_OFFICIAL;
    }
};
const getAssignmentDeadlineRecipients = (task: any): string[] => {
    try {
        const attachments = typeof task?.attachments === 'string'
            ? JSON.parse(task.attachments)
            : (task?.attachments || {});
        const recipients = attachments?.assignment?.assignees;
        if (Array.isArray(recipients) && recipients.length > 0) {
            return [...new Set(recipients.map(name => String(name || '').trim()).filter(Boolean))];
        }
    } catch {
        // Older assignments have no recipient array and use the original assignee.
    }
    return task?.assignee ? [String(task.assignee)] : [];
};
const usesLegacyPackingPolicy = (timestamp?: string) => {
    const orderTime = Date.parse(timestamp || '');
    return Number.isFinite(orderTime) && orderTime < PACKING_COMMISSION_POLICY_START.valueOf();
};

function calcLegacyPackingUnitsFromItem(item: PackingOrderItem): number {
    const sku = String(item.sku || '').toUpperCase();
    let packCount = 1;

    if (sku.startsWith('CB-')) {
        let comboTotal = 0;
        const productSuffixes = /^(5D|UNI|DUNI|5DUNI)/i;
        sku.substring(3).split('-').forEach(segment => {
            const match = segment.match(/^(\d+)(.+)$/);
            if (match && !productSuffixes.test(match[2])) comboTotal += Number(match[1]);
        });
        packCount = comboTotal > 0 ? comboTotal : 1;
    } else {
        const prefixMatch = sku.match(/^(\d+)-/);
        packCount = prefixMatch ? Number(prefixMatch[1]) : 1;
    }

    return Math.max(0, Number(item.quantity || 1)) * packCount;
}

function calcPackingUnitsFromItem(item: PackingOrderItem, timestamp?: string, legacyPolicy = usesLegacyPackingPolicy(timestamp)): number {
    if (legacyPolicy) return calcLegacyPackingUnitsFromItem(item);
    if (Number.isFinite(item.packingUnits)) return Math.max(0, Number(item.packingUnits));
    return Math.max(0, Number(item.quantity || 1));
}

function calcPacksFromItems(items: PackingOrderItem[], timestamp?: string): number {
    const legacyPolicy = usesLegacyPackingPolicy(timestamp);
    return items.reduce((total, item) => total + calcPackingUnitsFromItem(item, timestamp, legacyPolicy), 0);
}

function getPackingLevel(item: PackingOrderItem, commission: PackingCommissionConfig): string {
    if (item.packingLevel && Object.prototype.hasOwnProperty.call(commission.rates, item.packingLevel)) return item.packingLevel;
    return commission.skuLevels[normalizePackingSku(item.packingSourceSku || item.sku)] || 'easy';
}

function getPackingCommissionAt(rawCommission?: PackingCommissionConfig, timestamp?: string): PackingCommissionConfig {
    if (usesLegacyPackingPolicy(timestamp)) return LEGACY_PACKING_COMMISSION;
    const runtime = getPackingCommissionRuntime(rawCommission);
    const orderTime = Date.parse(timestamp || '');
    if (!Number.isFinite(orderTime)) return runtime.current;
    for (let index = runtime.history.length - 1; index >= 0; index -= 1) {
        if (runtime.history[index].effectiveAt <= orderTime) {
            return runtime.history[index].commission;
        }
    }
    return getPackingCommissionRuntime(DEFAULT_PACKING_COMMISSION).current;
}

function getPackingSaleMultiplier(commission: PackingCommissionConfig, timestamp?: string): number {
    const multiplier = Math.max(1, Number(commission.saleMultiplier || 1));
    if (multiplier <= 1 || !timestamp || !Array.isArray(commission.saleDates) || commission.saleDates.length === 0) return 1;
    const orderDate = dayjs(timestamp);
    if (!orderDate.isValid()) return 1;
    const effective = commission.saleEffectiveAt ? dayjs(commission.saleEffectiveAt).startOf('day') : null;
    if (effective && orderDate.isBefore(effective)) return 1;
    return commission.saleDates.includes(orderDate.format('YYYY-MM-DD'))
        || commission.saleDates.includes(orderDate.format('MM-DD'))
        || commission.saleDates.includes(`*-${orderDate.format('DD')}`) ? multiplier : 1;
}

function calcPackingCommission(items: PackingOrderItem[], rawCommission?: PackingCommissionConfig, timestamp?: string) {
    const commission = getPackingCommissionAt(rawCommission, timestamp);
    const isLegacyPolicy = commission === LEGACY_PACKING_COMMISSION;
    const breakdown: Record<string, { units: number; income: number }> = Object.fromEntries(
        getPackingLevelOptions(commission).map(level => [level.key, { units: 0, income: 0 }])
    );

    items.forEach(item => {
        const level = isLegacyPolicy ? 'easy' : getPackingLevel(item, commission);
        if (!breakdown[level]) breakdown[level] = { units: 0, income: 0 };
        const units = calcPackingUnitsFromItem(item, timestamp, isLegacyPolicy);
        const unitPrice = isLegacyPolicy
            ? LEGACY_PACKING_UNIT_PRICE
            : Number.isFinite(item.packingUnitPrice)
            ? Math.max(0, Number(item.packingUnitPrice))
            : commission.rates[level] * getPackingSaleMultiplier(commission, timestamp);
        const income = isLegacyPolicy
            ? units * unitPrice
            : Number.isFinite(item.packingIncome)
            ? Math.max(0, Number(item.packingIncome))
            : units * unitPrice;

        breakdown[level].units += units;
        breakdown[level].income += income;
    });

    return {
        units: Object.values(breakdown).reduce((sum, row) => sum + row.units, 0),
        income: Object.values(breakdown).reduce((sum, row) => sum + row.income, 0),
        breakdown,
    };
}

function snapshotPackingOrder(order: PackingOrderLog, rawCommission?: PackingCommissionConfig): PackingOrderLog {
    const commission = getPackingCommissionAt(rawCommission, order.timestamp);
    const isLegacyPolicy = commission === LEGACY_PACKING_COMMISSION;
    return {
        ...order,
        items: order.items.map(item => {
            const level = isLegacyPolicy ? 'easy' : getPackingLevel(item, commission);
            const levelOption = getPackingLevelOption(commission, level);
            const packingUnits = calcPackingUnitsFromItem(item, order.timestamp, isLegacyPolicy);
            const packingUnitPrice = isLegacyPolicy
                ? LEGACY_PACKING_UNIT_PRICE
                : commission.rates[level] * getPackingSaleMultiplier(commission, order.timestamp);
            return {
                ...item,
                packingLevel: level,
                packingUnit: levelOption.unit,
                packingUnits,
                packingUnitPrice,
                packingIncome: packingUnits * packingUnitPrice,
            };
        }),
    };
}

// Match packer robustly (ignores accents and case)
const matchPacker = (packerStr: any, emp: any) => {
    if (!packerStr || typeof packerStr !== 'string') return false;
    const norm = (s: any) => typeof s === 'string' ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim() : '';
    const p = norm(packerStr);
    const u = norm(emp.username || '');
    const n = norm(emp.name || '');
    const f = norm(emp.fullName || '');

    if (u && (p === u || p.includes(u))) return true;
    if (n && (p === n || p.includes(n))) return true;
    if (f && (p === f || f.includes(p) || p.includes(f))) return true;
    return false;
};

interface PackingWeeklyResult {
    weekKey: string;
    weekStart: dayjs.Dayjs;
    weekEnd: dayjs.Dayjs;
    leader?: Employee;
    units: number;
    orderCount: number;
    completed: boolean;
}

const getPackingWeekStart = (value: dayjs.ConfigType) => {
    const date = dayjs(value).startOf('day');
    return date.subtract((date.day() + 6) % 7, 'day');
};

const getPackingLoadStart = (rangeStart: dayjs.Dayjs) => {
    const monthStart = rangeStart.startOf('day');
    const weekStart = getPackingWeekStart(monthStart);
    return !weekStart.isBefore(PACKING_WEEKLY_REWARD_START) ? weekStart : monthStart;
};

// Compare the selected period with the equivalent elapsed slice immediately
// before it. For an active week, Monday–today is compared with the previous
// week's Monday–same weekday, so future days cannot create a false decrease.
const getPackingComparisonRange = (range: AttendancePeriod): AttendancePeriod => {
    const now = dayjs();
    const periodDays = Math.max(range[1].startOf('day').diff(range[0].startOf('day'), 'day') + 1, 1);
    const observedEnd = range[1].isAfter(now, 'day') ? now.endOf('day') : range[1].endOf('day');
    const elapsedDays = Math.min(periodDays, Math.max(1, observedEnd.diff(range[0].startOf('day'), 'day') + 1));
    const comparisonEnd = range[0].subtract(1, 'day').endOf('day');
    return [comparisonEnd.subtract(elapsedDays - 1, 'day').startOf('day'), comparisonEnd];
};

function buildPackingWeeklyResults(orderLogs: PackingOrderLog[], employeesList: Employee[], asOf: dayjs.Dayjs, employmentEndDates: Record<string, string> = {}): PackingWeeklyResult[] {
    const weeks = new Map<string, Map<number, { employee: Employee; units: number; orderCount: number }>>();
    const employeeByPacker = new Map<string, Employee | null>();

    orderLogs.forEach(order => {
        const orderTime = dayjs(order.timestamp);
        if (!orderTime.isValid() || orderTime.isBefore(PACKING_WEEKLY_REWARD_START) || orderTime.isAfter(asOf)) return;
        const packerKey = String(order.packer || '');
        let employee = employeeByPacker.get(packerKey);
        if (employee === undefined) {
            employee = employeesList.find(item => matchPacker(packerKey, item)) || null;
            employeeByPacker.set(packerKey, employee);
        }
        if (!employee) return;
        const employmentEnd = String(employmentEndDates[normalizeAttendanceText(employee.username)] || '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(employmentEnd) && !orderTime.isBefore(dayjs(employmentEnd), 'day')) return;
        const weekStart = getPackingWeekStart(orderTime);
        const weekKey = weekStart.format('YYYY-MM-DD');
        if (!weeks.has(weekKey)) weeks.set(weekKey, new Map());
        const scores = weeks.get(weekKey)!;
        const current = scores.get(employee.id) || { employee, units: 0, orderCount: 0 };
        current.units += calcPacksFromItems(order.items, order.timestamp);
        current.orderCount += Math.max(1, Number(order.orderCount || 1));
        scores.set(employee.id, current);
    });

    return [...weeks.entries()].map(([weekKey, scores]) => {
        const weekStart = dayjs(weekKey).startOf('day');
        const weekEnd = weekStart.add(6, 'day');
        const ranking = [...scores.values()].sort((left, right) =>
            right.orderCount - left.orderCount || right.units - left.units || left.employee.id - right.employee.id
        );
        return {
            weekKey,
            weekStart,
            weekEnd,
            leader: ranking[0]?.employee,
            units: ranking[0]?.units || 0,
            orderCount: ranking[0]?.orderCount || 0,
            completed: asOf.isAfter(weekEnd.endOf('day')),
        };
    }).sort((left, right) => left.weekStart.valueOf() - right.weekStart.valueOf());
}

const packingWeeklyResultToBonus = (result: PackingWeeklyResult, employmentEndDates: Record<string, string> = {}): BonusRecord | null => {
    if (!result.completed || !result.leader || result.units <= 0) return null;
    const employmentEnd = String(employmentEndDates[normalizeAttendanceText(result.leader.username)] || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(employmentEnd) && !result.weekEnd.isBefore(dayjs(employmentEnd), 'day')) return null;
    return {
        id: `auto-packing-week-${result.weekKey}`,
        empId: result.leader.id,
        type: 'Thưởng đóng gói tuần',
        detail: `Top số đơn đóng gói tuần ${result.weekStart.format('DD/MM')} - ${result.weekEnd.format('DD/MM/YYYY')}`,
        amount: PACKING_WEEKLY_REWARD_AMOUNT,
        date: result.weekEnd.endOf('day').toISOString(),
        createdBy: 'system',
        createdByName: 'Hệ thống',
    };
};

const matchTaskAssigneeToEmployee = (assigneeStr: any, emp: any) => {
    if (!assigneeStr || typeof assigneeStr !== 'string') return false;
    // Tasks may store a login username ("nguyenvankhanh") while the attendance
    // record uses a display name ("Nguyen Van Khanh"). Compare compact keys too.
    const toPersonKey = (value: any) => normalizeAttendanceText(String(value || '')).replace(/[^a-z0-9]/g, '');
    const assignee = toPersonKey(assigneeStr);
    const username = toPersonKey(emp.username || '');
    const name = toPersonKey(emp.name || '');
    return !!(
        (username && (assignee === username || assignee.includes(username) || username.includes(assignee))) ||
        (name && (assignee === name || assignee.includes(name) || name.includes(assignee)))
    );
};

// ===== PAYROLL CALCULATION — Cơ chế: Ai đóng gói hưởng 100% =====
function calculatePayroll(
    activeFines: FineRecord[],
    leaveRequests: LeaveRequest[],
    workSchedules: WorkScheduleRecord[],
    packingData: { level1Units: number; level10Units: number },
    employeesList: Employee[],
    bonusesData: BonusRecord[],
    liveLogs: any[],
    monthNum: number,
    yearNum: number,
    orderLogs: PackingOrderLog[],
    packingCommission: PackingCommissionConfig = DEFAULT_PACKING_COMMISSION,
    employmentEndDates: Record<string, string> = {},
    overrides?: Record<string, PayrollOverride>,
    attendanceDeductionsReady = true,
    salesBonusAmount = 0
) {
    const STANDARD_WORK_DAYS = 26;
    const HOURS_PER_SHIFT = 4;
    const normalizedPackingCommission = normalizePackingCommission(packingCommission);
    const packingByEmployee = new Map<number, {
        income: number;
        orderCount: number;
        units: number;
        breakdown: Record<string, { units: number; income: number }>;
    }>();
    const matchedEmployeesByPacker = new Map<string, Employee[]>();
    const employmentEndByEmployee = new Map<number, dayjs.Dayjs | null>();
    employeesList.forEach(employee => {
        const value = String(employmentEndDates[normalizeAttendanceText(employee.username)] || '').trim();
        employmentEndByEmployee.set(employee.id, /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayjs(value) : null);
    });
    const attendanceLogsByEmployee = new Map<number, any[]>();
    liveLogs.forEach(log => {
        const employee = findEmployeeForAttendanceLog(log, employeesList);
        if (!employee) return;
        const rows = attendanceLogsByEmployee.get(employee.id) || [];
        rows.push(log);
        attendanceLogsByEmployee.set(employee.id, rows);
    });
    let totalPackValue_100 = 0;

    // Aggregate every order once. The old implementation rescanned the full
    // order list for every employee and recalculated the same commission.
    orderLogs.forEach(order => {
        const packing = calcPackingCommission(order.items, normalizedPackingCommission, order.timestamp);
        totalPackValue_100 += packing.income;
        const packerKey = String(order.packer || '');
        let matchedEmployees = matchedEmployeesByPacker.get(packerKey);
        if (!matchedEmployees) {
            matchedEmployees = employeesList.filter(employee => matchPacker(packerKey, employee));
            matchedEmployeesByPacker.set(packerKey, matchedEmployees);
        }
        const orderDate = dayjs(order.timestamp);
        matchedEmployees.forEach(employee => {
            const employmentEnd = employmentEndByEmployee.get(employee.id);
            if (employmentEnd?.isValid() && orderDate.isValid() && !orderDate.isBefore(employmentEnd, 'day')) return;
            const aggregate = packingByEmployee.get(employee.id) || { income: 0, orderCount: 0, units: 0, breakdown: {} };
            aggregate.income += packing.income;
            aggregate.orderCount += Math.max(1, Number(order.orderCount || 1));
            aggregate.units += packing.units;
            Object.entries(packing.breakdown).forEach(([key, row]) => {
                if (!aggregate.breakdown[key]) aggregate.breakdown[key] = { units: 0, income: 0 };
                aggregate.breakdown[key].units += row.units;
                aggregate.breakdown[key].income += row.income;
            });
            packingByEmployee.set(employee.id, aggregate);
        });
    });
    const periodKey = `${yearNum}-${String(monthNum).padStart(2, '0')}`;
    const today = dayjs().startOf('day');
    const daysInPayrollMonth = dayjs(`${yearNum}-${monthNum}-01`).daysInMonth();
    const isRestDay = (date: dayjs.Dayjs) => date.day() === 0 || Boolean(isPublicHoliday(date));

    return employeesList.map((emp, idx) => {
        const employmentEndDate = String(employmentEndDates[normalizeAttendanceText(emp.username)] || '').trim();
        const employmentEnd = /^\d{4}-\d{2}-\d{2}$/.test(employmentEndDate) ? dayjs(employmentEndDate) : null;
        // The resignation date itself is the first inactive date: historical
        // work before it remains payable, nothing on/after it is accrued.
        const isWithinEmployment = (date: dayjs.Dayjs) => !employmentEnd || !employmentEnd.isValid() || date.isBefore(employmentEnd, 'day');
        const payrollStart = dayjs(`${yearNum}-${monthNum}-01`, 'YYYY-M-D').startOf('day');
        let shifts = 0;
        let absentDays = 0;
        let extraShifts = 0;
        let extraAdjust = 0;
        let adjustNote = '';
        let hasOverride = false;

        const TOTAL_SHIFTS = STANDARD_WORK_DAYS * 2; // 52 ca
        const salaryPerShift = emp.isHourly
            ? emp.baseSalary * HOURS_PER_SHIFT  // VD: 25,000 × 4h = 100,000đ/ca
            : emp.baseSalary / TOTAL_SHIFTS;

        // === Override (áp dụng cho cả 2 loại: extraAdjust, adjustNote) ===
        const overrideKey = `${emp.id}_${periodKey}`;
        const ov = overrides?.[overrideKey];
        if (ov) {
            if (ov.extraAdjust != null && ov.extraAdjust !== 0) {
                extraAdjust = ov.extraAdjust;
                hasOverride = true;
            }
            if (ov.adjustNote) adjustNote = ov.adjustNote;
        }

        let salaryBase = 0;
        let leaveDeduction = 0;

        if (emp.type === 'Seasonal') {
            // ========== NV THỜI VỤ: Lương theo ca từ điểm danh ==========
            // Match logs cho nhân viên này
            const empLogs = (attendanceLogsByEmployee.get(emp.id) || []).filter((l: any) => {
                const logDate = l.date || (l.timestamp ? l.timestamp.substring(0, 10) : '');
                if (!logDate) return false;
                const d = new Date(logDate);
                return d.getMonth() + 1 === monthNum && d.getFullYear() === yearNum && isWithinEmployment(dayjs(logDate));
            });

            // Đếm ca: Có ít nhất 1 check-in HOẶC check-out = tính 1 ca
            const workedSessions = new Set<string>();
            if (empLogs.length > 0) {
                const dayMap = new Map<string, Set<string>>();
                empLogs.forEach((l: any) => {
                    const logDate = l.date || (l.timestamp ? l.timestamp.substring(0, 10) : '');
                    if (!logDate) return;
                    if (!dayMap.has(logDate)) dayMap.set(logDate, new Set());
                    if (l.checkType) dayMap.get(logDate)!.add(l.checkType);
                });
                dayMap.forEach((checkTypes, logDate) => {
                    if (checkTypes.has('morning_in') || checkTypes.has('morning_out')) {
                        shifts++;
                        workedSessions.add(`${logDate}|morning`);
                    }
                    if (checkTypes.has('afternoon_in') || checkTypes.has('evening_out')) {
                        shifts++;
                        workedSessions.add(`${logDate}|afternoon`);
                    }
                });
            }

            // Thêm ca thủ công (Admin)
            if (ov?.extraShifts != null && ov.extraShifts !== 0) {
                extraShifts = ov.extraShifts;
                shifts += extraShifts;
                hasOverride = true;
            }

            salaryBase = shifts * salaryPerShift;
            const requestedSessions = new Set(
                leaveRequests
                    .filter((leave) => leave.empId === emp.id && !leave.exempt && !leave.unpaid)
                    .map((leave) => `${leave.date}|${leave.session}`)
            );
            const exemptSessions = new Set(
                leaveRequests
                    .filter((leave) => leave.empId === emp.id && leave.exempt)
                    .map((leave) => `${leave.date}|${leave.session}`)
            );
            let paidScheduledAbsences = 0;
            let unpaidScheduledAbsences = 0;
            let legacyUnpaidScheduledAbsences = 0;
            if (attendanceDeductionsReady) {
                workSchedules
                    .filter((schedule) => schedule.empId === emp.id && schedule.session !== 'off')
                    .forEach((schedule) => {
                        const date = dayjs(schedule.date);
                        if (date.month() + 1 !== monthNum || date.year() !== yearNum || !isWithinEmployment(date)) return;
                        if (isRestDay(date) || !date.isBefore(today, 'day')) return;
                        const key = `${schedule.date}|${schedule.session}`;
                        if (workedSessions.has(key)) return;
                        if (exemptSessions.has(key)) return;
                        if (requestedSessions.has(key)) paidScheduledAbsences++;
                        else {
                            unpaidScheduledAbsences++;
                            // From 19/09/2026, no-shows are recorded as a fixed
                            // 100,000đ fine instead of a second salary deduction.
                            if (schedule.date < '2026-09-19') legacyUnpaidScheduledAbsences++;
                        }
                    });
            }
            absentDays = (paidScheduledAbsences + unpaidScheduledAbsences) / 2;
            leaveDeduction = Math.round(legacyUnpaidScheduledAbsences * salaryPerShift);
        } else {
            // ========== NV CHÍNH THỨC: Lương cố định ==========
            shifts = TOTAL_SHIFTS;
            salaryBase = emp.baseSalary;
            const empLogs = (attendanceLogsByEmployee.get(emp.id) || []).filter((l: any) => {
                const logDate = l.date || (l.timestamp ? l.timestamp.substring(0, 10) : '');
                if (!logDate) return false;
                const d = new Date(logDate);
                return d.getMonth() + 1 === monthNum && d.getFullYear() === yearNum && isWithinEmployment(dayjs(logDate));
            });
            const workedSessions = new Set<string>();
            empLogs.forEach((l: any) => {
                const logDate = l.date || (l.timestamp ? l.timestamp.substring(0, 10) : '');
                if (!logDate) return;
                if (l.checkType === 'morning_in' || l.checkType === 'morning_out') workedSessions.add(`${logDate}|morning`);
                if (l.checkType === 'afternoon_in' || l.checkType === 'evening_out') workedSessions.add(`${logDate}|afternoon`);
            });
            const requestedSessions = new Set(
                leaveRequests
                    .filter((leave) => leave.empId === emp.id && !leave.exempt && !leave.unpaid)
                    .map((leave) => `${leave.date}|${leave.session}`)
            );
            const exemptSessions = new Set(
                leaveRequests
                    .filter((leave) => leave.empId === emp.id && leave.exempt)
                    .map((leave) => `${leave.date}|${leave.session}`)
            );
            let approvedLeaveSessions = 0;
            let unapprovedLeaveSessions = 0;
            if (attendanceDeductionsReady) {
                for (let day = 1; day <= daysInPayrollMonth; day++) {
                    const date = dayjs(`${yearNum}-${monthNum}-${day}`, 'YYYY-M-D');
                    if (isRestDay(date) || !date.isBefore(today, 'day') || !isWithinEmployment(date)) continue;
                    const dateStr = date.format('YYYY-MM-DD');
                    (['morning', 'afternoon'] as LeaveSession[]).forEach((session) => {
                        const key = `${dateStr}|${session}`;
                        if (workedSessions.has(key)) return;
                        if (exemptSessions.has(key)) return;
                        if (requestedSessions.has(key)) approvedLeaveSessions++;
                        else unapprovedLeaveSessions++;
                    });
                }
            }
            const dailySalary = emp.baseSalary / STANDARD_WORK_DAYS;
            const absentSessions = approvedLeaveSessions + unapprovedLeaveSessions;
            // Mỗi ca là nửa ngày lương. Trước đây ca không phép bị nhân thêm 2,
            // khiến nghỉ đủ một ngày bị khấu trừ thành hai ngày lương.
            leaveDeduction = Math.round(absentSessions * 0.5 * dailySalary);
            absentDays = absentSessions / 2;
            if (employmentEnd && employmentEnd.isValid() && employmentEnd.isBefore(payrollStart.add(daysInPayrollMonth), 'day')) {
                let eligibleWorkDays = 0;
                for (let day = 1; day <= daysInPayrollMonth; day++) {
                    const date = dayjs(`${yearNum}-${monthNum}-${day}`, 'YYYY-M-D');
                    if (isWithinEmployment(date) && !isRestDay(date)) eligibleWorkDays++;
                }
                shifts = Math.min(eligibleWorkDays, STANDARD_WORK_DAYS) * 2;
                salaryBase = Math.round(emp.baseSalary * Math.min(eligibleWorkDays, STANDARD_WORK_DAYS) / STANDARD_WORK_DAYS);
            }
        }

        const autoShifts = shifts - extraShifts; // Số ca gốc từ điểm danh
        const autoSalaryBase = salaryBase;

        // === Tính thu nhập đóng gói CÁ NHÂN bằng match linh hoạt ===
        const packingAggregate = packingByEmployee.get(emp.id);
        const calculatedPackIncome = packingAggregate?.income || 0;
        const packOrderCount = packingAggregate?.orderCount || 0;
        const packTotalUnits = packingAggregate?.units || 0;
        const packBreakdown = packingAggregate?.breakdown || {};

        const autoPackIncome = ov?.incomeRecipients?.packing === false ? 0 : calculatedPackIncome;

        const isAccruedDuringEmployment = (record: { date?: string; attendanceDate?: string }) => {
            const date = dayjs(finePeriodDate(record) || '');
            return !employmentEnd || !record.date || !date.isValid() || isWithinEmployment(date);
        };
        const myFines = activeFines.filter(f => f.empId === emp.id && isAccruedDuringEmployment(f)).reduce((sum, f) => sum + f.amount, 0);

        const fineShare = 0;

        // Keep in step with accruedBonusItems, which lists these same records in the overview.
        const empBonusRecords = bonusesData.filter(b => b.empId === emp.id && isAccruedDuringEmployment(b));
        const grossSalesBonus = emp.type === 'Official'
            && ov?.incomeRecipients?.sales !== false
            && (!employmentEnd || employmentEnd.isAfter(dayjs(`${yearNum}-${monthNum}-${daysInPayrollMonth}`), 'day'))
            ? Math.max(0, Math.round(salesBonusAmount))
            : 0;
        // Admin Trả / Tạm giữ / Trừ decisions per bonus line (made before lock).
        const bonusDecision = applyBonusDecisions([
            { key: PACKING_LINE_KEY, label: 'Lương năng suất (Đóng gói)', amount: autoPackIncome },
            { key: SALES_LINE_KEY, label: 'Thưởng doanh số', amount: grossSalesBonus },
            ...empBonusRecords.map(b => ({ key: bonusRecordLineKey(b.id), label: b.type || 'Thưởng', amount: b.amount })),
        ], ov?.bonusDecisions);
        const paidByKey = new Map(bonusDecision.lines.map(line => [line.key, line.paid]));
        const packIncome = paidByKey.get(PACKING_LINE_KEY) || 0;
        const salesBonus = paidByKey.get(SALES_LINE_KEY) || 0;
        const mBonus = empBonusRecords.reduce((sum, b) => sum + (paidByKey.get(bonusRecordLineKey(b.id)) || 0), 0);
        const totalBonus = mBonus + salesBonus;
        const bonusLines = bonusDecision.lines.filter(line => line.amount !== 0);
        const heldBonus = bonusDecision.held;
        const deductedBonus = bonusDecision.deducted;
        const finalSalary = salaryBase + packIncome + totalBonus - myFines - leaveDeduction + extraAdjust;
        return {
            ...emp, shifts, absentDays, salaryBase, packIncome, totalPackValue_100,
            fineShare, mBonus, salesBonus, myFines, totalBonus, finalSalary, leaveDeduction,
            bonusLines, heldBonus, deductedBonus,
            packOrderCount, packTotalUnits, packBreakdown,
            // Giá trị gốc (auto) để so sánh trên UI
            autoShifts, autoSalaryBase, autoPackIncome,
            extraShifts, extraAdjust, adjustNote, hasOverride, salaryPerShift,
            employmentEndDate: employmentEndDate || null,
        };
    });
}

// ===== NGÀY LỄ QUỐC GIA VIỆT NAM =====
// Ngày lễ cố định hàng năm (MM-DD)
const FIXED_HOLIDAYS: string[] = [
    '01-01', // Tết Dương lịch
    '04-30', // Giải phóng Miền Nam
    '05-01', // Quốc tế Lao động
    '09-02', // Quốc khánh
];

// Ngày lễ âm lịch/thay đổi theo từng năm (YYYY-MM-DD)
const VARIABLE_HOLIDAYS: string[] = [
    // Tết Nguyên Đán 2025
    '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-01', '2025-02-02', '2025-02-03',
    // Giỗ Tổ Hùng Vương 2025
    '2025-04-07',
    // Tết Nguyên Đán 2026
    '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22',
    // Giỗ Tổ Hùng Vương 2026
    '2026-03-27',
];

const isPublicHoliday = (date: dayjs.Dayjs): string | null => {
    const mmdd = date.format('MM-DD');
    const yyyymmdd = date.format('YYYY-MM-DD');
    if (VARIABLE_HOLIDAYS.includes(yyyymmdd)) {
        if (yyyymmdd.includes('-01-28') || yyyymmdd.includes('-01-29') || yyyymmdd.includes('-01-30') ||
            yyyymmdd.includes('-01-31') || yyyymmdd.includes('-02-01') || yyyymmdd.includes('-02-02') ||
            yyyymmdd.includes('-02-03') || yyyymmdd.includes('-02-16') || yyyymmdd.includes('-02-17') ||
            yyyymmdd.includes('-02-18') || yyyymmdd.includes('-02-19') || yyyymmdd.includes('-02-20') ||
            yyyymmdd.includes('-02-21') || yyyymmdd.includes('-02-22')) return 'Tết Nguyên Đán';
        if (mmdd === '04-07' || mmdd === '03-27') return 'Giỗ Tổ Hùng Vương';
        return 'Ngày Lễ';
    }
    if (mmdd === '01-01') return 'Tết Dương Lịch';
    if (mmdd === '04-30') return 'Giải phóng Miền Nam';
    if (mmdd === '05-01') return 'Quốc tế Lao động';
    if (mmdd === '09-02') return 'Quốc khánh';
    return null;
};

// ===== PILL COMPONENT =====
const ShiftPill = ({ label, status, time, outTime }: { label: string; status: 0 | 1 | 2; time?: string; outTime?: string }) => {
    const config = {
        0: { className: 'is-rest', tooltip: 'Nghỉ' },
        1: { className: 'is-on-time', tooltip: 'Đúng giờ' },
        2: { className: 'is-late', tooltip: 'Đi muộn' },
    };
    const c = config[status];
    const pendingCheckout = status > 0 && Boolean(time) && !outTime;
    const timeInfo = time ? ` vào ${time}` : '';
    const outInfo = outTime ? ` → ra ${outTime}` : (pendingCheckout ? ' → chưa checkout' : '');
    const tooltipContent = `${label}: ${c.tooltip}${timeInfo}${outInfo}`;
    return (
        <Tooltip title={tooltipContent}>
            <div className={`att-shift-pill ${pendingCheckout ? 'is-pending-checkout' : c.className}`} aria-label={tooltipContent}>
                <span className="att-shift-pill__label">{label}{pendingCheckout && <WarningOutlined className="att-shift-pill__warning" aria-hidden="true" />}</span>
                <span className="att-shift-pill__time">
                    {time || '----'}{outTime ? ` - ${outTime}` : ''}
                </span>
            </div>
        </Tooltip>
    );
};

const SundayRestCell = () => (
    <div className="att-matrix-rest-cell">
        <CoffeeOutlined /> Nghỉ
    </div>
);

const HolidayRestCell = ({ label }: { label: string }) => (
    <Tooltip title={label}>
        <div className="att-matrix-rest-cell is-holiday">
            <FlagOutlined /> Nghỉ lễ
        </div>
    </Tooltip>
);

const LeavePill = ({
    label,
    request,
    isDue,
    onClick,
}: {
    label: string;
    request?: LeaveRequest;
    isDue: boolean;
    onClick?: () => void;
}) => {
    const status = request?.exempt ? 'exempt' : request?.unpaid ? 'unpaid' : (request ? (isDue ? 'paid' : 'planned') : (isDue ? 'unpaid' : 'empty'));
    const tooltip = request
        ? `${label}: ${request.exempt ? 'Miễn trừ' : request.unpaid ? 'Nghỉ không phép' : (isDue ? 'Nghỉ có phép' : 'Đã xin nghỉ')}${request.note ? ` - ${request.note}` : ''}`
        : `${label}: ${isDue ? 'Nghỉ không phép' : 'Chưa có trạng thái'}`;

    return (
        <Tooltip title={tooltip}>
            <button
                type="button"
                className={`att-leave-pill att-leave-pill-${status}`}
                onClick={onClick}
                disabled={!onClick}
            >
                <span>{label}</span>
                {(request || isDue) && <span>{request ? (request.exempt ? 'Miễn trừ' : request.unpaid ? 'Không phép' : (isDue ? 'Có phép' : 'Đã xin')) : 'Không phép'}</span>}
            </button>
        </Tooltip>
    );
};

const WorkSchedulePill = ({
    label,
    schedule,
    request,
    isDue,
    onClick,
}: {
    label: string;
    schedule?: WorkScheduleRecord;
    request?: LeaveRequest;
    isDue: boolean;
    onClick?: () => void;
}) => {
    const isOffDeclaration = schedule?.session === 'off';
    const status = request?.exempt
        ? 'exempt'
        : request?.unpaid
            ? 'unpaid'
        : request
            ? (isDue ? 'paid' : 'planned')
            : (!schedule ? 'empty' : (isOffDeclaration ? 'exempt' : (!isDue ? 'planned' : 'unpaid')));
    const unscheduledRequestLabel = !schedule && request
        ? (request.exempt ? 'Mien tru' : request.unpaid ? 'Khong phep' : (isDue ? 'Co phep' : 'Da xin'))
        : '';
    const tooltip = !schedule
        ? `${label}: Chưa có lịch làm`
        : isOffDeclaration
            ? `${label}: Đã khai báo không đi làm${schedule.note ? ` - ${schedule.note}` : ''}`
        : request
            ? `${label}: ${request.exempt ? 'Đã xếp lịch, miễn trừ' : request.unpaid ? 'Đã xếp lịch, nghỉ không phép' : 'Đã xếp lịch, nghỉ có phép'}${request.note ? ` - ${request.note}` : ''}`
            : `${label}: ${isDue ? 'Đã xếp lịch nhưng không đi làm - không phép' : 'Đã xếp lịch làm'}`;

    return (
        <Tooltip title={tooltip}>
            <button
                type="button"
                className={`att-leave-pill att-leave-pill-${status}`}
                onClick={onClick}
                disabled={!onClick}
            >
                <span>{label}</span>
                {unscheduledRequestLabel && <span>{unscheduledRequestLabel}</span>}
                {schedule && <span>{isOffDeclaration ? 'Đã báo nghỉ' : request?.exempt ? 'Miễn trừ' : request?.unpaid ? 'Không phép' : (!isDue ? 'Đã xếp' : (request ? 'Có phép' : 'Không phép'))}</span>}
            </button>
        </Tooltip>
    );
};

const InlineSchedulePopover = ({
    emp,
    date,
    session,
    schedule,
    request,
    isDue,
    onSave,
    children
}: {
    emp: any;
    date: dayjs.Dayjs;
    session: LeaveSession;
    schedule?: WorkScheduleRecord;
    request?: LeaveRequest;
    isDue: boolean;
    onSave: (action: 'save' | 'clear' | 'off', scope: LeaveSession | 'full_day', note: string) => void;
    children: React.ReactNode;
}) => {
    const [open, setOpen] = useState(false);
    const [note, setNote] = useState(schedule?.note || '');

    useEffect(() => {
        if (open) {
            setNote(schedule?.note || '');
        }
    }, [open, schedule]);

    const handleAction = (action: 'save' | 'clear' | 'off', scope: LeaveSession | 'full_day') => {
        onSave(action, scope, note);
        setOpen(false);
    };

    const sessionLabel = session === 'morning' ? 'Ca sáng' : 'Ca chiều';

    const content = (
        <div style={{ width: 210, padding: '2px 0' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1e293b', marginBottom: 8, padding: '0 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
                <CalendarOutlined style={{ color: '#722ed1', fontSize: 13 }} />
                <span>Xếp ca: {emp.name}</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <Button
                    type="primary"
                    size="small"
                    style={{ background: '#722ed1', color: '#fff', border: 'none', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('save', session)}
                >
                    ⚡ Xếp {sessionLabel}
                </Button>
                <Button
                    size="small"
                    style={{ background: '#f8fafc', color: '#475569', border: '1px solid #cbd5e1', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('off', session)}
                >
                    Khai báo không đi làm
                </Button>

                {schedule && (
                    <Button
                        size="small"
                        style={{ background: '#fff0f6', color: '#eb2f96', border: '1px solid #ffadd2', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                        onClick={() => handleAction('clear', session)}
                    >
                        ❌ Xóa lịch làm ca này
                    </Button>
                )}
            </div>

            <Divider style={{ margin: '8px 0' }} />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', padding: '0 4px' }}>Ghi chú (tùy chọn)</div>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <Input
                        size="small"
                        placeholder="Ghi chú..."
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        style={{ fontSize: 11, height: 24, borderRadius: 4, flex: 1 }}
                    />
                    <Button
                        type="primary"
                        size="small"
                        style={{ background: '#10b981', borderColor: '#10b981', color: '#fff', height: 24, fontSize: 11, fontWeight: 700, borderRadius: 4, padding: '0 8px' }}
                        onClick={() => handleAction('save', session)}
                    >
                        Lưu
                    </Button>
                </div>
            </div>
        </div>
    );

    return (
        <Popover
            content={content}
            title={null}
            trigger={[]}
            open={open}
            onOpenChange={setOpen}
            placement="bottomLeft"
            overlayStyle={{ zIndex: 1050 }}
        >
            <span
                style={{ display: 'block' }}
                onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setOpen(current => !current);
                }}
            >{children}</span>
        </Popover>
    );
};

const InlineLeavePopover = ({
    emp,
    date,
    session,
    request,
    isDue,
    onSave,
    children
}: {
    emp: any;
    date: dayjs.Dayjs;
    session: LeaveSession;
    request?: LeaveRequest;
    isDue: boolean;
    onSave: (action: 'save' | 'clear' | 'unpaid' | 'exempt', scope: LeaveSession | 'full_day', note: string) => Promise<boolean>;
    children: React.ReactNode;
}) => {
    const [open, setOpen] = useState(false);
    const [note, setNote] = useState(request?.note || '');
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);

    useEffect(() => {
        if (open) {
            setNote(request?.note || '');
        }
    }, [open, request]);

    const handleAction = async (action: 'save' | 'clear' | 'unpaid' | 'exempt', scope: LeaveSession | 'full_day') => {
        if (savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        try {
            if (await onSave(action, scope, note)) setOpen(false);
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    const sessionLabel = session === 'morning' ? 'Ca sáng' : 'Ca chiều';

    const content = (
        <div style={{ width: 210, padding: '2px 0' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1e293b', marginBottom: 8, padding: '0 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
                <CalendarOutlined style={{ color: '#1677ff', fontSize: 13 }} />
                <span>{saving ? 'Đang lưu nghỉ và cập nhật phạt…' : `Nghỉ phép: ${emp.name}`}</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <Button
                    type="primary"
                    size="small"
                    style={{ background: '#1677ff', color: '#fff', border: 'none', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('save', session)}
                    disabled={saving}
                >
                    Nghỉ có phép {sessionLabel}
                </Button>
                <Button
                    size="small"
                    style={{ background: '#e6f4ff', color: '#1677ff', border: '1px solid #91caff', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('save', 'full_day')}
                    disabled={saving}
                >
                    Nghỉ có phép cả ngày
                </Button>
                <Button
                    size="small"
                    style={{ background: '#fff1f0', color: '#a8071a', border: '1px solid #ff7875', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('unpaid', session)}
                    disabled={saving}
                >
                    Nghỉ không phép {sessionLabel}
                </Button>
                <Button
                    size="small"
                    style={{ background: '#fff2e8', color: '#ad2102', border: '1px solid #ffbb96', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('unpaid', 'full_day')}
                    disabled={saving}
                >
                    Nghỉ không phép cả ngày
                </Button>
                <Button
                    size="small"
                    style={{ background: '#ecfeff', color: '#0891b2', border: '1px solid #67e8f9', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('exempt', session)}
                    disabled={saving}
                >
                    Miễn trừ {sessionLabel}
                </Button>
                <Button
                    size="small"
                    style={{ background: '#f0fdfa', color: '#0f766e', border: '1px solid #5eead4', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                    onClick={() => handleAction('exempt', 'full_day')}
                    disabled={saving}
                >
                    Miễn trừ cả ngày
                </Button>

                {request && (
                    <Button
                        size="small"
                        style={{ background: '#fff0f0', color: '#ff4d4f', border: '1px solid #ffccc7', height: 26, fontSize: 11, fontWeight: 700, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                        onClick={() => handleAction('clear', session)}
                        disabled={saving}
                    >
                        ❌ Xóa lịch xin nghỉ
                    </Button>
                )}
            </div>

            <Divider style={{ margin: '8px 0' }} />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', padding: '0 4px' }}>Lý do xin nghỉ</div>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <Input
                        size="small"
                        placeholder="Lý do..."
                        disabled={saving}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        style={{ fontSize: 11, height: 24, borderRadius: 4, flex: 1 }}
                    />
                    <Button
                        type="primary"
                        size="small"
                        style={{ background: '#10b981', borderColor: '#10b981', color: '#fff', height: 24, fontSize: 11, fontWeight: 700, borderRadius: 4, padding: '0 8px' }}
                        onClick={() => handleAction('save', session)}
                        loading={saving}
                    >
                        Lưu
                    </Button>
                </div>
            </div>
        </div>
    );

    return (
        <Popover
            content={content}
            title={null}
            trigger={[]}
            open={open}
            onOpenChange={setOpen}
            placement="bottomLeft"
            overlayStyle={{ zIndex: 1050 }}
        >
            {/* Control the trigger explicitly so nested table/tooltip handlers cannot swallow the click. */}
            <span
                style={{ display: 'block' }}
                onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (savingRef.current) return;
                    setOpen(current => !current);
                }}
            >{children}</span>
        </Popover>
    );
};

// ===============================================
// ===== FACE ATTENDANCE TAB COMPONENT =====
// ===============================================
const ATTENDANCE_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
});

const formatAttendanceTime = (value: string | Date) => {
    const parsed = value instanceof Date ? value : new Date(value);
    return Number.isNaN(parsed.getTime()) ? '' : ATTENDANCE_TIME_FORMATTER.format(parsed);
};

const CHECK_TYPE_LABELS: Record<string, { label: string; color: string }> = {
    morning_in: { label: 'Sáng vào', color: '#52c41a' },
    morning_out: { label: 'Sáng ra', color: '#fa8c16' },
    afternoon_in: { label: 'Chiều vào', color: '#1677ff' },
    evening_out: { label: 'Tối ra', color: '#722ed1' },
};

export interface FaceAttendanceTabHandle {
    toggleCamera: () => Promise<void>;
    openRegister: () => void;
}

interface FaceAttendanceRewardProps {
    summary?: AttendanceRewardSummary | null;
    employeeName?: string;
    employeeType?: string;
    rewardAmount?: number;
    requiredDays?: number;
    standardWorkDays?: number;
}

const FaceAttendanceTab = forwardRef<FaceAttendanceTabHandle, {
    employees: any[],
    systemUsers?: any[],
    children?: React.ReactNode,
    toolbarActions?: React.ReactNode,
    onLogAdded?: () => void,
    config?: PenaltyConfig,
    onLateFine?: (fine: FineRecord) => void,
    onLateWaiver?: (waiver: { fine?: FineRecord; reason?: string }) => void,
    isAdmin?: boolean,
    reward?: FaceAttendanceRewardProps,
}>(({ employees, systemUsers = [], children, toolbarActions, onLogAdded, config, onLateFine, onLateWaiver, isAdmin, reward }, ref) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);       // capture frame (hidden)
    const overlayCanvasRef = useRef<HTMLCanvasElement>(null); // vẽ bounding box realtime
    const regCanvasRef = useRef<HTMLCanvasElement>(null);
    const regAnimRef = useRef<number>(0);
    const overlayAnimRef = useRef<number>(0);
    const recognizeTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const cameraStartPromiseRef = useRef<Promise<boolean> | null>(null);
    const cameraSessionRef = useRef(0);
    const lastFaceBoxRef = useRef<any>(null);   // lưu face_box mới nhất để draw
    const lastResultRef = useRef<any>(null);    // lưu result mới nhất để draw tên

    const [serviceOk, setServiceOk] = useState(false);
    const [serviceStatus, setServiceStatus] = useState<'idle' | 'ready' | 'initializing' | 'error'>('idle');
    const serviceCheckPromiseRef = useRef<Promise<boolean> | null>(null);
    const [deviceAccess, setDeviceAccess] = useState<{ allowed: boolean; status?: string; deviceCode?: string; machineName?: string } | null>(null);
    const [cameraOn, setCameraOn] = useState(false);
    const cameraOnRef = useRef(false);
    const [recognizing, setRecognizing] = useState(false);
    const [cameraExpanded, setCameraExpanded] = useState(false);
    const [attendanceDetailsReady, setAttendanceDetailsReady] = useState(false);
    const [lastResult, setLastResult] = useState<any>(null);
    const [todayLogs, setTodayLogs] = useState<any[]>([]);
    const [profiles, setProfiles] = useState<any[]>([]);
    const [profilesDrawerOpen, setProfilesDrawerOpen] = useState(false);
    const [faceBox, setFaceBox] = useState<{ top: number; right: number; bottom: number; left: number } | null>(null);
    const [regFaceStatus, setRegFaceStatus] = useState<'no_face' | 'too_far' | 'not_centered' | 'ok'>('no_face');

    // Register modal
    const [registerOpen, setRegisterOpen] = useState(false);
    const [regFaceId, setRegFaceId] = useState('');
    const [regUserName, setRegUserName] = useState('');
    const [regImages, setRegImages] = useState<string[]>([]);
    const [regCapturing, setRegCapturing] = useState(false);
    const [regLoading, setRegLoading] = useState(false);
    const [regDetecting, setRegDetecting] = useState(false);

    const api = (window as any).electronAPI?.attendance;
    const todayLogRows = useMemo(() => (
        todayLogs.map((log, i) => {
            const employee = findEmployeeForAttendanceLog(log, employees);
            return {
                ...log,
                key: i,
                displayUserName: employee?.name || log.userName || log.faceId || 'Không xác định',
            };
        })
    ), [todayLogs, employees]);

    // Check service status
    const checkService = useCallback(async () => {
        if (serviceCheckPromiseRef.current) return serviceCheckPromiseRef.current;
        const task = (async () => {
            if (!api) return false;
            setServiceStatus('initializing');
            const res = await api.status();
            setServiceOk(res.success);
            if (res.success && res.data?.status) {
                setServiceStatus(res.data.status);
                return res.data.status === 'ready';
            } else {
                setServiceStatus('error');
                return false;
            }
        })();
        serviceCheckPromiseRef.current = task;
        try {
            await task;
        } finally {
            if (serviceCheckPromiseRef.current === task) serviceCheckPromiseRef.current = null;
        }
    }, [api]);

    // Load today logs + profiles
    const loadData = useCallback(async () => {
        if (!api) return;
        const [logsRes, profRes] = await Promise.all([
            api.getLogs({ today: true }),
            api.getProfiles(),
        ]);
        if (logsRes.success) setTodayLogs(logsRes.data);
        if (profRes.success) setProfiles(profRes.data);
    }, [api]);

    useEffect(() => {
        console.log('[Face:mount] Attendance component mounted. api=', !!api);
        // Danh sách log/profile dùng DB và không cần khởi động engine khuôn mặt.
        loadData();
    }, [api, loadData]);

    useEffect(() => {
        if (!serviceOk) return;
        const healthCheckInterval = window.setInterval(() => { void checkService(); }, 30000);
        return () => window.clearInterval(healthCheckInterval);
    }, [checkService, serviceOk]);

    const checkDeviceAccess = useCallback(async () => {
        const deviceApi = (window as any).electronAPI?.attendanceDevices;
        if (typeof deviceApi?.current !== 'function') return;
        try {
            const result = await deviceApi.current();
            if (result.success && result.data) setDeviceAccess(result.data);
        } catch (error) {
            console.warn('[Attendance Device] Không kiểm tra được quyền máy:', error);
        }
    }, []);

    useEffect(() => {
        checkDeviceAccess();
        const interval = window.setInterval(checkDeviceAccess, 30000);
        return () => window.clearInterval(interval);
    }, [checkDeviceAccess]);

    useEffect(() => {
        let secondFrame = 0;
        const firstFrame = window.requestAnimationFrame(() => {
            secondFrame = window.requestAnimationFrame(() => setAttendanceDetailsReady(true));
        });
        return () => {
            window.cancelAnimationFrame(firstFrame);
            if (secondFrame) window.cancelAnimationFrame(secondFrame);
        };
    }, []);

    // Camera start/stop
    const startCamera = useCallback((): Promise<boolean> => {
        if (cameraOnRef.current && mediaStreamRef.current) return Promise.resolve(true);
        if (cameraStartPromiseRef.current) return cameraStartPromiseRef.current;
        if (!navigator.mediaDevices?.getUserMedia) {
            message.error('Thiết bị không hỗ trợ truy cập camera');
            return Promise.resolve(false);
        }
        const cameraSession = ++cameraSessionRef.current;

        const startPromise = (async () => {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: { ideal: 'user' },
                        width: { ideal: 640, max: 1280 },
                        height: { ideal: 480, max: 720 },
                    },
                    audio: false,
                });
                if (cameraSession !== cameraSessionRef.current) {
                    stream.getTracks().forEach(track => track.stop());
                    return false;
                }
                const video = videoRef.current;
                if (!video) {
                    stream.getTracks().forEach(track => track.stop());
                    message.error('Không khởi tạo được khung camera');
                    return false;
                }

                mediaStreamRef.current = stream;
                video.srcObject = stream;
                await video.play();
                if (cameraSession !== cameraSessionRef.current) {
                    if (video.srcObject === stream) video.srcObject = null;
                    stream.getTracks().forEach(track => track.stop());
                    if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
                    return false;
                }
                cameraOnRef.current = true;
                setCameraOn(true);
                return true;
            } catch (error: any) {
                if (cameraSession !== cameraSessionRef.current) return false;
                mediaStreamRef.current?.getTracks().forEach(track => track.stop());
                mediaStreamRef.current = null;
                if (videoRef.current?.srcObject) videoRef.current.srcObject = null;
                cameraOnRef.current = false;
                setCameraOn(false);

                const errorName = String(error?.name || '');
                const detail = errorName === 'NotAllowedError'
                    ? 'Bạn chưa cấp quyền camera cho ứng dụng'
                    : errorName === 'NotReadableError'
                        ? 'Camera đang được ứng dụng khác sử dụng hoặc driver camera gặp lỗi'
                        : 'Không thể mở camera trên thiết bị này';
                message.error(detail);
                console.warn('[Face:camera] getUserMedia failed:', error);
                return false;
            } finally {
                if (cameraSession === cameraSessionRef.current) cameraStartPromiseRef.current = null;
            }
        })();

        cameraStartPromiseRef.current = startPromise;
        return startPromise;
    }, []);

    const stopCamera = useCallback(() => {
        cameraSessionRef.current += 1;
        cameraStartPromiseRef.current = null;
        if (idleTimerRef.current) {
            clearTimeout(idleTimerRef.current);
            idleTimerRef.current = null;
        }
        // Detach video elements before stopping tracks. This avoids Chromium
        // holding a stale camera frame during a rapid open/close cycle.
        if (videoRef.current?.srcObject) {
            videoRef.current.pause();
            videoRef.current.srcObject = null;
        }
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach(t => t.stop());
            mediaStreamRef.current = null;
        }

        isRecognizingRef.current = false;
        cameraOnRef.current = false;
        setCameraOn(false);
        setRecognizing(false);
        setFaceBox(null);
        if (recognizeTimerRef.current) {
            clearTimeout(recognizeTimerRef.current as unknown as ReturnType<typeof setTimeout>);
            recognizeTimerRef.current = null;
        }
    }, []);

    // Capture frame as base64
    const captureFrame = useCallback((fastMode: boolean = false): string | null => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || !cameraOnRef.current) return null;

        let targetW = video.videoWidth || 640;
        let targetH = video.videoHeight || 480;

        // Ép nhỏ ảnh xuống 320x240 để Python nhận diện siêu tốc (nhanh như tool gốc)
        if (fastMode && targetW > 320) {
            const scale = 320 / targetW;
            targetW = 320;
            targetH = Math.floor(targetH * scale);
        }

        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, targetW, targetH);
        return canvas.toDataURL('image/jpeg', fastMode ? 0.6 : 0.8);
    }, []);

    // ─── Canvas Overlay Draw Loop ───────────────────────────────────────────────
    // Vẽ trực tiếp lên canvas — giống cv2.rectangle + cv2.putText của tool gốc
    const startOverlayDraw = useCallback(() => {
        cancelAnimationFrame(overlayAnimRef.current);
        let cachedW = 0, cachedH = 0;

        const draw = () => {
            const video = videoRef.current;
            const canvas = overlayCanvasRef.current;
            if (!canvas || !video) {
                overlayAnimRef.current = requestAnimationFrame(draw);
                return;
            }

            const W = video.videoWidth;
            const H = video.videoHeight;

            if (W === 0 || H === 0) {
                overlayAnimRef.current = requestAnimationFrame(draw);
                return;
            }

            // Chỉ reset canvas khi kích thước thay đổi (tránh xóa canvas mỗi frame)
            if (W !== cachedW || H !== cachedH) {
                canvas.width = W;
                canvas.height = H;
                cachedW = W;
                cachedH = H;
            }

            const ctx = canvas.getContext('2d');
            if (!ctx) { overlayAnimRef.current = requestAnimationFrame(draw); return; }
            ctx.clearRect(0, 0, W, H);

            const box = lastFaceBoxRef.current;
            const result = lastResultRef.current;

            if (box) {
                // Tỉ lệ scale ngược lại từ ảnh 320px lên kích thước thực của video
                const imgW = box.img_width || W;
                const imgH = box.img_height || H;
                const scaleX = W / imgW;
                const scaleY = H / imgH;

                const top = box.top * scaleY;
                const right = box.right * scaleX;
                const bottom = box.bottom * scaleY;
                const left = box.left * scaleX;

                const isMatch = result?.success;
                const isDuplicate = result?.reason === 'duplicate';
                const isNotCheckoutTime = result?.reason === 'not_checkout_time';
                const color = isMatch ? '#52c41a' : (isDuplicate || isNotCheckoutTime) ? '#faad14' : '#1677ff';

                // Vẽ hình chữ nhật (cv2.rectangle)
                ctx.strokeStyle = color;
                ctx.lineWidth = 3;
                ctx.shadowColor = color;
                ctx.shadowBlur = 12;
                ctx.strokeRect(left, top, right - left, bottom - top);
                ctx.shadowBlur = 0;

                // Vẽ tên (cv2.putText)
                const name = result?.userName || '';
                if (name) {
                    const label = isMatch
                        ? `${name} (${Math.round((result.confidence || 0) * 100)}%)`
                        : isDuplicate ? `${name} - Đã chấm công` : isNotCheckoutTime ? `${name} - Chưa tới giờ ra ca` : name;
                    ctx.font = 'bold 18px Arial';
                    const textW = ctx.measureText(label).width + 12;
                    ctx.fillStyle = color;
                    ctx.fillRect(left, top - 28, textW, 26);
                    ctx.fillStyle = '#fff';
                    ctx.fillText(label, left + 6, top - 8);
                } else {
                    // Chưa nhận ra → Scanning...
                    ctx.font = 'bold 14px Arial';
                    ctx.fillStyle = '#1677ffcc';
                    ctx.fillRect(left, top - 24, 110, 22);
                    ctx.fillStyle = '#fff';
                    ctx.fillText('Scanning...', left + 6, top - 6);
                }
            }

            overlayAnimRef.current = requestAnimationFrame(draw);
        };
        overlayAnimRef.current = requestAnimationFrame(draw);
    }, []);

    const stopOverlayDraw = useCallback(() => {
        cancelAnimationFrame(overlayAnimRef.current);
        overlayAnimRef.current = 0;
        lastFaceBoxRef.current = null;
        lastResultRef.current = null;
        const canvas = overlayCanvasRef.current;
        if (canvas) {
            const ctx = canvas.getContext('2d');
            ctx?.clearRect(0, 0, canvas.width, canvas.height);
        }
    }, []);

    // Auto recognize loop
    const isRecognizingRef = useRef(false);
    const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeAttendanceRef = useRef<(() => void) | null>(null); // callback đóng camera từ ngoài vào

    const resetIdleTimer = useCallback(() => {
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        idleTimerRef.current = setTimeout(() => {
            closeAttendanceRef.current?.();
        }, 15000);
    }, []);

    const startRecognizing = useCallback(() => {
        if (recognizeTimerRef.current) return;
        isRecognizingRef.current = true;
        setRecognizing(true);
        startOverlayDraw(); // ← canvas draw loop bắt đầu


        const doRecognize = async () => {
            if (!isRecognizingRef.current) return;
            const frame = captureFrame(true); // true = fast mode (downscale)
            if (frame && api) {
                let res: any;
                try {
                    res = await api.recognize(frame);
                } catch (error) {
                    console.warn('[Face] recognize IPC failed:', error);
                    setLastResult({ error: 'Mất kết nối với dịch vụ nhận diện' });
                    if (isRecognizingRef.current) {
                        recognizeTimerRef.current = setTimeout(doRecognize, 3000) as unknown as ReturnType<typeof setInterval>;
                    }
                    return;
                }

                // Service lỗi kết nối → thử lại sau 3 giây để chờ auto-heal
                if (res.error) {
                    console.warn('Face service error:', res.error);
                    setLastResult({ error: res.error, blocked: res.blocked === true });

                    if (isRecognizingRef.current) {
                        recognizeTimerRef.current = setTimeout(doRecognize, 3000) as unknown as ReturnType<typeof setInterval>;
                    }
                    return;
                }

                // Luôn cập nhật face_box dù match hay không (overlay realtime)
                const box = res.face_box || res.data?.face_box || null;
                if (box) {
                    box.img_width = res.img_width || res.data?.img_width || 640;
                    box.img_height = res.img_height || res.data?.img_height || 480;
                }
                setFaceBox(box);
                lastFaceBoxRef.current = box; // ← canvas draw loop dùng cái này

                if (res.success && res.data) {
                    // ✅ Match thành công → hiện tên + chấm công
                    try {
                        const actx = sharedAudioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
                        if (actx.state === 'suspended') actx.resume();
                        const osc1 = actx.createOscillator(), osc2 = actx.createOscillator();
                        const gain1 = actx.createGain(), gain2 = actx.createGain();
                        osc1.connect(gain1); gain1.connect(actx.destination);
                        osc2.connect(gain2); gain2.connect(actx.destination);

                        osc1.type = 'sine'; osc1.frequency.value = 1046.50; // C5
                        gain1.gain.setValueAtTime(0.5, actx.currentTime);
                        gain1.gain.exponentialRampToValueAtTime(0.01, actx.currentTime + 0.3);
                        osc1.start(actx.currentTime); osc1.stop(actx.currentTime + 0.3);

                        osc2.type = 'sine'; osc2.frequency.value = 1318.51; // E5
                        gain2.gain.setValueAtTime(0.5, actx.currentTime + 0.1);
                        gain2.gain.exponentialRampToValueAtTime(0.01, actx.currentTime + 0.6);
                        osc2.start(actx.currentTime + 0.1); osc2.stop(actx.currentTime + 0.6);

                        const msg = new SpeechSynthesisUtterance(`Xin chào ${res.data.userName}`);
                        msg.lang = 'vi-VN';
                        window.speechSynthesis.speak(msg);
                    } catch (e) { console.error(e); }

                    const matchResult = {
                        success: true,
                        userName: res.data.userName,
                        checkType: res.data.checkType,
                        confidence: res.data.confidence,
                        face_box: box,
                    };
                    setLastResult(matchResult);
                    lastResultRef.current = matchResult;
                    loadData();
                    if (onLogAdded) onLogAdded();

                    // Backend ghi phạt cùng lúc với log chấm công; frontend chỉ đồng bộ để hiển thị ngay.
                    if (res.data.lateFine && onLateFine) onLateFine(res.data.lateFine);
                    if (res.data.lateWaiver && onLateWaiver) onLateWaiver(res.data.lateWaiver);
                    // Reset idle timer sau mỗi lần chấm thành công
                    resetIdleTimer();
                    // Hiện kết quả 2s rồi tiếp tục nhận diện người tiếp theo
                    setTimeout(() => {
                        if (isRecognizingRef.current) {
                            recognizeTimerRef.current = setTimeout(doRecognize, 120) as unknown as ReturnType<typeof setInterval>;
                        }
                    }, 2000);
                    return;
                } else if (res.reason === 'duplicate') {
                    // Đã chấm công rồi — hiện tên vàng
                    const isSameUserDuplicate = lastResultRef.current?.reason === 'duplicate' && lastResultRef.current?.userName === res.userName;
                    const dupResult = { reason: 'duplicate', userName: res.userName, face_box: box };
                    setLastResult(dupResult);
                    lastResultRef.current = dupResult;

                    if (!isSameUserDuplicate) {
                        try {
                            const actx = sharedAudioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
                            if (actx.state === 'suspended') actx.resume();
                            const osc = actx.createOscillator();
                            const gain = actx.createGain();
                            osc.connect(gain); gain.connect(actx.destination);
                            osc.type = 'square'; osc.frequency.value = 220; // Âm trầm (cảnh báo nhẹ)
                            gain.gain.setValueAtTime(0.1, actx.currentTime);
                            gain.gain.exponentialRampToValueAtTime(0.01, actx.currentTime + 0.3);
                            osc.start(actx.currentTime); osc.stop(actx.currentTime + 0.3);

                            const msg = new SpeechSynthesisUtterance(`Bạn đã chấm công rồi`);
                            msg.lang = 'vi-VN';
                            window.speechSynthesis.speak(msg);
                        } catch (e) { }

                        // Lần đầu cảnh báo thì dừng hình 2s để user nhìn rõ màn hình
                        setTimeout(() => {
                            if (isRecognizingRef.current) {
                                recognizeTimerRef.current = setTimeout(doRecognize, 120) as unknown as ReturnType<typeof setInterval>;
                            }
                        }, 2000);
                        return;
                    }
                    // Nếu vẫn là người đó và vẫn duplicate, thì chỉ tracking khung vàng realtime, KHÔNG thông báo âm thanh nữa
                } else if (res.reason === 'not_checkout_time') {
                    const waitResult = {
                        reason: 'not_checkout_time',
                        userName: res.userName,
                        allowedFrom: res.allowedFrom,
                        nextCheckType: res.nextCheckType,
                        face_box: box
                    };
                    const isSameWait = lastResultRef.current?.reason === 'not_checkout_time' && lastResultRef.current?.userName === res.userName;
                    setLastResult(waitResult);
                    lastResultRef.current = waitResult;

                    if (!isSameWait) {
                        try {
                            const msg = new SpeechSynthesisUtterance(`Chưa tới giờ ra ca, vui lòng chấm lại sau ${res.allowedFrom || ''}`);
                            msg.lang = 'vi-VN';
                            window.speechSynthesis.speak(msg);
                        } catch (e) { }

                        setTimeout(() => {
                            if (isRecognizingRef.current) {
                                recognizeTimerRef.current = setTimeout(doRecognize, 120) as unknown as ReturnType<typeof setInterval>;
                            }
                        }, 2000);
                        return;
                    }
                } else if (res.reason === 'out_of_hours') {
                    const oohResult = { reason: 'out_of_hours', userName: res.userName, face_box: box };
                    setLastResult(oohResult);
                    lastResultRef.current = oohResult;
                } else {
                    // Phát hiện mặt nhưng không khớp ai
                    lastFaceBoxRef.current = box;
                    lastResultRef.current = null;
                    setLastResult(null);
                }
            }

            if (isRecognizingRef.current) {
                // Tốc độ update box (càng nhỏ càng mượt, 120ms + thời gian xử lý ~ 100ms = ~4-5 FPS)
                recognizeTimerRef.current = setTimeout(doRecognize, 120) as unknown as ReturnType<typeof setInterval>;
            }
        };

        recognizeTimerRef.current = setTimeout(doRecognize, 100) as unknown as ReturnType<typeof setInterval>;
    }, [api, captureFrame, loadData, startOverlayDraw, resetIdleTimer]);



    const stopRecognizing = useCallback(() => {
        isRecognizingRef.current = false;
        setRecognizing(false);
        setLastResult(null);
        setFaceBox(null);
        lastFaceBoxRef.current = null;
        lastResultRef.current = null;
        if (recognizeTimerRef.current) {
            clearTimeout(recognizeTimerRef.current as unknown as ReturnType<typeof setTimeout>);
            recognizeTimerRef.current = null;
        }
        stopOverlayDraw();
    }, [stopOverlayDraw]);

    const toggleCamera = useCallback(async () => {
        if (!cameraExpanded && !deviceAccess) {
            message.info('Đang kiểm tra quyền thiết bị, vui lòng thử lại sau giây lát.');
            return;
        }
        if (!cameraExpanded && deviceAccess && !deviceAccess.allowed) {
            message.error(`Máy chưa được cấp quyền chấm công${deviceAccess.deviceCode ? ` (${deviceAccess.deviceCode})` : ''}. Vui lòng liên hệ Admin.`);
            return;
        }
        if (!cameraExpanded && serviceStatus !== 'ready') {
            const hide = message.loading('Đang khởi động nhận diện khuôn mặt...', 0);
            const ready = await checkService().catch(() => false);
            hide();
            if (!ready) {
                message.warning('Dịch vụ nhận diện khuôn mặt chưa sẵn sàng. Vui lòng thử lại sau.');
                return;
            }
        }
        if (cameraExpanded) {
            if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
            closeAttendanceRef.current = null;
            stopRecognizing();
            stopCamera();
            setCameraExpanded(false);
            return;
        }

        setCameraExpanded(true);
        closeAttendanceRef.current = () => {
            stopRecognizing();
            stopCamera();
            setCameraExpanded(false);
            closeAttendanceRef.current = null;
        };
        const cameraStart = startCamera();
        const requestedCameraSession = cameraSessionRef.current;
        const cameraStarted = await cameraStart;
        if (requestedCameraSession !== cameraSessionRef.current) return;
        if (!cameraStarted) {
            setCameraExpanded(false);
            closeAttendanceRef.current = null;
            return;
        }
        startRecognizing();
        resetIdleTimer();
    }, [cameraExpanded, checkService, deviceAccess, resetIdleTimer, serviceStatus, startCamera, startRecognizing, stopCamera, stopRecognizing]);

    useEffect(() => {
        if (deviceAccess && !deviceAccess.allowed && cameraExpanded) closeAttendanceRef.current?.();
    }, [cameraExpanded, deviceAccess]);

    useEffect(() => () => {
        stopCamera();
        stopOverlayDraw();
        if (idleTimerRef.current) {
            clearTimeout(idleTimerRef.current);
            idleTimerRef.current = null;
        }
    }, [stopCamera, stopOverlayDraw]);

    // Mirror video feed + oval guide vào canvas trong modal
    const regFaceStatusRef = useRef<'no_face' | 'too_far' | 'not_centered' | 'ok'>('no_face');
    useEffect(() => { regFaceStatusRef.current = regFaceStatus; }, [regFaceStatus]);

    useEffect(() => {
        if (!registerOpen || !cameraOn) {
            cancelAnimationFrame(regAnimRef.current);
            return;
        }
        const draw = () => {
            const video = videoRef.current;
            const canvas = regCanvasRef.current;
            if (video && canvas && video.readyState >= 2) {
                const W = video.videoWidth || 640;
                const H = video.videoHeight || 480;
                canvas.width = W;
                canvas.height = H;
                const ctx = canvas.getContext('2d');
                if (!ctx) { regAnimRef.current = requestAnimationFrame(draw); return; }

                // Vẽ video
                ctx.drawImage(video, 0, 0);

                // Tối vùng ngoài oval (nhỏ lại để nhận diện xa hơn)
                const cx = W / 2, cy = H / 2;
                const rx = W * 0.22, ry = H * 0.30;
                ctx.save();
                ctx.fillStyle = 'rgba(0,0,0,0.55)';
                ctx.beginPath();
                ctx.rect(0, 0, W, H);
                ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
                ctx.fill('evenodd');

                // Viền oval — màu theo trạng thái
                const status = regFaceStatusRef.current;
                ctx.beginPath();
                ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
                ctx.strokeStyle = status === 'ok' ? '#52c41a' : status === 'too_far' ? '#faad14' : status === 'not_centered' ? '#1890ff' : '#ffffff';
                ctx.lineWidth = status === 'ok' ? 4 : 2.5;
                if (status !== 'ok') ctx.setLineDash([12, 8]);
                ctx.stroke();
                ctx.setLineDash([]);

                // Debug text
                ctx.fillStyle = 'red';
                ctx.font = '16px sans-serif';
                const r = (window as any)._lastRes;
                const dbgText = r ? (r.error ? `ERR: ${r.error}` : `found:${r.found} reason:${r.reason}`) : ((window as any)._frameIsNull ? 'frame=null' : 'waiting...');
                ctx.fillText(`STATUS: ${status} | isD: ${!!(api as any).detect} | ${dbgText}`, 10, 30);

                ctx.restore();
            }
            regAnimRef.current = requestAnimationFrame(draw);
        };
        regAnimRef.current = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(regAnimRef.current);
    }, [registerOpen, cameraOn]);

    // Detect face realtime + kiểm tra khoảng cách trong modal
    const MIN_FACE_RATIO = 0.15; // mặt phải chiếm ít nhất 15% chiều cao frame
    useEffect(() => {
        // Chỉ detect khi đã điền đủ thông tin (bắt buộc) + camera đang bật
        // Không dừng detect khi regCapturing — cần biết mặt có còn trong vùng không
        if (!registerOpen || !cameraOn || !regFaceId || !regUserName) {
            setRegFaceStatus('no_face');
            setRegDetecting(false);
            return;
        }
        let active = true;
        setRegDetecting(true);
        const check = async () => {
            if (!active || !api) return;
            try {
                // Tắt fastMode trong modal để HOG bắt mặt to/gần chính xác hơn (640x480)
                const frame = captureFrame(false);
                if (frame) {
                    // Sử dụng api.detect để không so khớp với profile cũ, tránh lag
                    const detectFn = (api as any).detect || api.recognize;

                    let done = false;
                    const timeoutTimer = setTimeout(() => {
                        if (!done) (window as any)._lastRes = { error: 'IPC_HANG_OR_SLOW' };
                    }, 2000);

                    const res = await detectFn(frame);
                    done = true;
                    clearTimeout(timeoutTimer);

                    (window as any)._lastRes = res;

                    if (active) {
                        // api.detect/recognize trả về: { success, found, face_box, img_height }
                        const hasBox = res.face_box != null;
                        const notFound = !hasBox || res.reason === 'no_face' || res.reason === 'no_encoding';
                        if (notFound) {
                            setRegFaceStatus('no_face');
                        } else {
                            const imgW = res.img_width || 640;
                            const imgH = res.img_height || 480;
                            const faceH = (res.face_box.bottom - res.face_box.top) / imgH;

                            // Kiểm tra tâm khuôn mặt có nằm trong vùng giữa màn hình (gần vòng tròn) không
                            const faceCX = (res.face_box.left + res.face_box.right) / 2;
                            const faceCY = (res.face_box.top + res.face_box.bottom) / 2;
                            const cx = imgW / 2;
                            const cy = imgH / 2;

                            // Cho phép sai số 15% chiều rộng và 20% chiều cao (xấp xỉ kích thước vòng tròn)
                            const isCentered = Math.abs(faceCX - cx) < imgW * 0.15 && Math.abs(faceCY - cy) < imgH * 0.20;

                            if (faceH < MIN_FACE_RATIO) {
                                setRegFaceStatus('too_far');
                            } else if (!isCentered) {
                                setRegFaceStatus('not_centered');
                            } else {
                                setRegFaceStatus('ok');
                            }
                        }
                    }
                } else {
                    (window as any)._frameIsNull = true;
                }
            } catch {
                // ignore lỗi từng frame, tiếp tục loop
            }
            if (active) setTimeout(check, 700);
        };
        check();
        return () => { active = false; setRegDetecting(false); };
    }, [registerOpen, cameraOn, api, captureFrame, regFaceId, regUserName]);

    // ===== Auto-capture giống tool gốc (takeImage.py) =====
    // Khi face vào đúng vị trí + đã điền thông tin → tự chụp liên tiếp 50 ảnh
    const REG_TARGET = 50;
    const [regCapturedCount, setRegCapturedCount] = useState(0);
    const regImagesRef = useRef<string[]>([]);
    const regCapturingRef = useRef(false);

    const captureForRegister = useCallback(async () => {
        if (regCapturingRef.current) return;
        regCapturingRef.current = true;
        setRegCapturing(true);
        setRegCapturedCount(0);
        regImagesRef.current = [];

        // Chụp liên tiếp — kiểm tra face status qua ref để tránh flicker
        let cancelled = false;
        let faceGoneFrames = 0;
        const FACE_GONE_THRESHOLD = 5; // 5 frame liên tiếp (~1s) mới coi là mặt thật sự rời
        for (let i = 0; i < REG_TARGET; i++) {
            if (!regCapturingRef.current) { cancelled = true; break; } // hủy thủ công
            if (regFaceStatusRef.current !== 'ok') {
                faceGoneFrames++;
                if (faceGoneFrames >= FACE_GONE_THRESHOLD) { cancelled = true; break; }
            } else {
                faceGoneFrames = 0;
                const frame = captureFrame();
                if (frame) {
                    regImagesRef.current.push(frame);
                    setRegCapturedCount(regImagesRef.current.length);
                }
            }
            await new Promise(r => setTimeout(r, 200));
        }

        setRegCapturing(false);
        regCapturingRef.current = false;

        // Bị hủy giữa chừng (mặt rời vùng) → reset im lặng, không báo gì
        if (cancelled) {
            regImagesRef.current = [];
            setRegImages([]);
            setRegCapturedCount(0);
            return;
        }

        // Capture hoàn thành 30 lượt
        setRegImages(regImagesRef.current);
        if (regImagesRef.current.length >= 5) {
            message.success(`Đã chụp ${regImagesRef.current.length} ảnh — bấm Lưu để hoàn tất`);
        } else {
            message.warning('Không đủ ảnh, thử lại');
        }
    }, [captureFrame]);

    // Hủy chụp giữa chừng
    const cancelCapture = useCallback(() => {
        regCapturingRef.current = false;
        setRegCapturing(false);
    }, []);

    // AUTO-CAPTURE: khi mặt vào đúng vị trí + đã điền đủ thông tin → đếm ngược 5s rồi tự chụp
    const autoCaptureFiredRef = useRef(false);
    const regStartedCameraRef = useRef(false); // camera được bật bởi nút "Đăng ký khuôn mặt mới"
    const [regCountdown, setRegCountdown] = useState(0);
    const regTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    // Tự bật camera khi chọn xong nhân viên trong modal đăng ký
    useEffect(() => {
        if (registerOpen && regFaceId && regUserName && !cameraOnRef.current) {
            regStartedCameraRef.current = true;
            startCamera();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [registerOpen, regFaceId, regUserName]); // KHÔNG đưa cameraOn vào đây — tránh loop

    useEffect(() => {
        if (regFaceStatus === 'ok' && regFaceId && regUserName && !regCapturing && regImages.length === 0 && cameraOn) {
            if (!autoCaptureFiredRef.current) {
                autoCaptureFiredRef.current = true;
                setRegCountdown(5); // Bắt đầu đếm ngược 5 giây
                playTingSound(); // Phát âm thanh báo hiệu

                let count = 5;
                if (regTimerRef.current) clearInterval(regTimerRef.current);

                regTimerRef.current = setInterval(() => {
                    count -= 1;
                    setRegCountdown(count);
                    if (count <= 0) {
                        clearInterval(regTimerRef.current!);
                        captureForRegister();
                    }
                }, 1000);
            }
        } else if (regFaceStatus !== 'ok') {
            // Hủy đếm ngược + dừng chụp nếu mặt ra khỏi vùng
            autoCaptureFiredRef.current = false;
            setRegCountdown(0);
            if (regTimerRef.current) {
                clearInterval(regTimerRef.current);
                regTimerRef.current = null;
            }
        }
    }, [regFaceStatus, regFaceId, regUserName, regCapturing, regImages.length, cameraOn, captureForRegister]);

    const handleRegister = useCallback(async () => {
        if (!regFaceId || !regUserName || regImages.length === 0) {
            message.warning('Điền đầy đủ thông tin và chụp ảnh trước');
            return;
        }
        setRegLoading(true);
        const matchedEmployee = employees.find(emp =>
            emp.username === regFaceId ||
            normalizeAttendanceText(emp.name) === normalizeAttendanceText(regUserName)
        );
        const linkedAccount = systemUsers.find((account: any) =>
            normalizeAttendanceText(account?.username) === normalizeAttendanceText(matchedEmployee?.username || regFaceId)
            || normalizeAttendanceText(account?.fullName) === normalizeAttendanceText(regUserName)
        );
        const res = await api.register({
            face_id: regFaceId,
            user_name: regUserName,
            user_id: linkedAccount?.id,
            images: regImages,
        });
        setRegLoading(false);
        if (res.success) {
            message.success(`Đăng ký thành công! Đã lưu ${res.saved} ảnh`);
            setRegisterOpen(false);
            setRegFaceId('');
            setRegUserName('');
            setRegImages([]);
            if (regStartedCameraRef.current) {
                regStartedCameraRef.current = false;
                stopCamera();
            }
            loadData();
        } else {
            message.error(res.error || 'Đăng ký thất bại');
        }
    }, [api, regFaceId, regUserName, regImages, loadData, employees, systemUsers]);

    const openRegister = useCallback(() => {
        setProfilesDrawerOpen(false);
        setRegFaceId('');
        setRegUserName('');
        setRegImages([]);
        setRegCapturedCount(0);
        autoCaptureFiredRef.current = false;
        setRegisterOpen(true);
    }, []);

    useImperativeHandle(ref, () => ({ toggleCamera, openRegister }), [openRegister, toggleCamera]);

    const logColumns = [
        { title: 'Nhân viên', dataIndex: 'displayUserName', key: 'userName', render: (v: string) => <Text strong>{v}</Text> },
        { title: 'Loại', dataIndex: 'checkType', key: 'checkType', width: 140, render: (v: string) => { const c = CHECK_TYPE_LABELS[v]; return <Tag color={c?.color} style={{ fontWeight: 700 }}>{c?.label || v}</Tag>; } },
        { title: 'Giờ', dataIndex: 'timestamp', key: 'timestamp', width: 140, render: (v: string) => <Text>{formatAttendanceTime(v)}</Text> },
        { title: 'Độ chính xác', dataIndex: 'confidence', key: 'confidence', width: 150, render: (v: number) => <Text type="secondary">{Math.round((v || 0) * 100)}%</Text> },
    ];

    const rewardSummary = reward?.summary;
    const rewardStreak = rewardSummary?.currentStreak || 0;
    const waiverTargetDays = rewardSummary?.waiver.streakDays || 7;
    const resolvedToolbarActions = useMemo(() => {
        if (!toolbarActions || !isValidElement(toolbarActions)) return toolbarActions;
        const action = toolbarActions as React.ReactElement<any>;
        const deviceBlocked = !deviceAccess || !deviceAccess.allowed;
        return cloneElement(action, {
            disabled: action.props.disabled || deviceBlocked,
            title: !deviceAccess
                ? 'Đang kiểm tra quyền thiết bị'
                : deviceBlocked
                ? `Thiết bị chưa được cấp quyền chấm công${deviceAccess?.deviceCode ? ` (${deviceAccess.deviceCode})` : ''}`
                : action.props.title,
        });
    }, [deviceAccess, toolbarActions]);

    return (
        <div className="att-face-layout">
            <div className="att-face-toolbar">
                <Space className="att-face-toolbar__service" size={8} wrap>
                    <Badge
                        status={serviceStatus === 'ready' ? 'success' : serviceStatus === 'initializing' ? 'processing' : serviceStatus === 'idle' ? 'default' : 'error'}
                        text={<Text style={{ fontWeight: 700 }}>{
                            serviceStatus === 'ready' ? 'Python service: Sẵn sàng'
                            : serviceStatus === 'initializing' ? 'Python service: Đang khởi tạo...'
                            : serviceStatus === 'idle' ? 'Python service: Chờ chấm công'
                            : 'Python service: Không kết nối được'
                        }</Text>}
                    />
                    <Button size="small" icon={<SyncOutlined />} onClick={() => { checkService(); loadData(); }}>Làm mới</Button>
                    <Dropdown
                        trigger={['click']}
                        menu={{
                            items: [
                                {
                                    key: 'manage-faces',
                                    icon: <UserOutlined />,
                                    label: 'Quản lý khuôn mặt',
                                    onClick: () => setProfilesDrawerOpen(true),
                                },
                                ...(isAdmin ? [{
                                    key: 'register-face',
                                    icon: <PlusOutlined />,
                                    label: 'Đăng ký khuôn mặt mới',
                                    onClick: openRegister,
                                }] : []),
                            ],
                        }}
                    >
                        <Button size="small" icon={<UserOutlined />}>
                            Khuôn mặt ({profiles.length}) <DownOutlined />
                        </Button>
                    </Dropdown>
                </Space>
                {resolvedToolbarActions && <Space className="att-face-toolbar__actions" size={8} wrap>{resolvedToolbarActions}</Space>}
            </div>

            {deviceAccess && !deviceAccess.allowed && (
                <Alert
                    className="att-device-access-alert"
                    type="error"
                    showIcon
                    icon={<LockOutlined />}
                    message="Thiết bị chưa được cấp quyền chấm công"
                    description={`Máy ${deviceAccess.machineName || 'hiện tại'}${deviceAccess.deviceCode ? ` · Mã ${deviceAccess.deviceCode}` : ''}. Vui lòng liên hệ Admin để cấp quyền.`}
                    action={<Button size="small" danger onClick={checkDeviceAccess}>Kiểm tra lại</Button>}
                />
            )}

            <canvas ref={canvasRef} style={{ display: 'none' }} />

            <Row gutter={20}>
                {/* Giữ một video duy nhất luôn mounted để tránh mở cùng stream
                    trên hai video element, vốn dễ làm crash driver ở máy yếu. */}
                <Col span={24} style={{ display: cameraExpanded ? 'block' : 'none' }}>
                    <Card
                        title={<Space><CameraOutlined style={{ color: '#1677ff' }} /><Text strong>Camera nhận diện</Text></Space>}
                        style={{ borderTop: '3px solid #1677ff' }}
                        extra={
                            <Space>
                                {!cameraOn ? (
                                    <Button type="primary" icon={<CameraOutlined />} onClick={startCamera}>Bật camera</Button>
                                ) : (
                                    <>
                                        {!recognizing ? (
                                            <Button type="primary" icon={<SmileOutlined />} onClick={startRecognizing} disabled={serviceStatus !== 'ready' || Boolean(deviceAccess && !deviceAccess.allowed)}>Bắt đầu nhận diện</Button>
                                        ) : (
                                            <Button danger onClick={stopRecognizing}>Dừng nhận diện</Button>
                                        )}
                                        <Button onClick={stopCamera}>Tắt camera</Button>
                                    </>
                                )}
                            </Space>
                        }
                    >
                        <div style={{ position: 'relative', background: '#000', borderRadius: 8, overflow: 'hidden', minHeight: 360 }}>
                            <video
                                id="att-display-video"
                                ref={videoRef}
                                style={{ width: '100%', display: 'block' }}
                                muted
                                playsInline
                            />
                            {/* Canvas overlay — vẽ trực tiếp như cv2.rectangle+putText của tool gốc */}
                            <canvas
                                ref={overlayCanvasRef}
                                style={{
                                    position: 'absolute',
                                    top: 0, left: 0,
                                    width: '100%',
                                    height: '100%',
                                    pointerEvents: 'none',
                                }}
                            />
                            {!cameraOn && (
                                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#666' }}>
                                    <CameraOutlined style={{ fontSize: 48 }} />
                                </div>
                            )}
                        </div>

                        {/* Recognition Result */}
                        {lastResult?.success && (
                            <div style={{
                                marginTop: 16, padding: '16px 20px',
                                background: 'linear-gradient(135deg, #f6ffed, #d9f7be)',
                                borderRadius: 10, border: '1px solid #b7eb8f',
                                textAlign: 'center',
                            }}>
                                <Text style={{ fontSize: 22, fontWeight: 800, color: '#237804' }}>
                                    Xin chào, {lastResult.userName}!
                                </Text>
                                <div style={{ marginTop: 6 }}>
                                    <Tag color={CHECK_TYPE_LABELS[lastResult.checkType]?.color} style={{ fontWeight: 700, fontSize: 13 }}>
                                        {CHECK_TYPE_LABELS[lastResult.checkType]?.label || lastResult.checkType}
                                    </Tag>
                                    <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                                        {Math.round((lastResult.confidence || 0) * 100)}% chính xác
                                    </Text>
                                </div>
                            </div>
                        )}
                        {lastResult?.reason === 'duplicate' && (
                            <div style={{ marginTop: 12, padding: '10px 16px', background: '#fff7e6', borderRadius: 8, border: '1px solid #ffd591', textAlign: 'center' }}>
                                <Text style={{ color: '#d46b08', fontWeight: 700 }}>Đã chấm công rồi</Text>
                            </div>
                        )}
                        {lastResult?.reason === 'not_checkout_time' && (
                            <div style={{ marginTop: 12, padding: '10px 16px', background: '#fff7e6', borderRadius: 8, border: '1px solid #ffd591', textAlign: 'center' }}>
                                <Text style={{ color: '#d46b08', fontWeight: 700 }}>
                                    {lastResult.userName ? `${lastResult.userName} - Chưa tới giờ ra ca` : 'Chưa tới giờ ra ca'}
                                    {lastResult.allowedFrom ? ` (${lastResult.allowedFrom})` : ''}
                                </Text>
                            </div>
                        )}
                        {lastResult?.reason === 'out_of_hours' && (
                            <div style={{ marginTop: 12, padding: '10px 16px', background: '#fff1f0', borderRadius: 8, border: '1px solid #ffccc7', textAlign: 'center' }}>
                                <Text style={{ color: '#cf1322', fontWeight: 700 }}>
                                    {lastResult.userName ? `${lastResult.userName} - Ngoài giờ chấm công` : 'Ngoài giờ chấm công'}
                                </Text>
                            </div>
                        )}
                        {lastResult?.error && (
                            <div style={{ marginTop: 12, padding: '10px 16px', background: '#fff1f0', borderRadius: 8, border: '1px solid #ffccc7', textAlign: 'center' }}>
                                <Text style={{ color: '#cf1322', fontWeight: 700 }}>
                                    {lastResult?.blocked ? 'Chấm công đang tạm khóa' : 'Mất kết nối với AI nhận diện'}
                                </Text>
                                <div><Text type="secondary" style={{ fontSize: 12 }}>
                                    {lastResult?.blocked ? lastResult.error : 'Hệ thống đang tự động khôi phục...'}
                                </Text></div>
                            </div>
                        )}
                    </Card>
                </Col>

            </Row>

            <Drawer
                title={<Space><UserOutlined style={{ color: '#00ab56' }} /><Text strong>Quản lý khuôn mặt ({profiles.length})</Text></Space>}
                open={profilesDrawerOpen}
                onClose={() => setProfilesDrawerOpen(false)}
                width={360}
            >
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    {isAdmin && (
                        <Button type="primary" block icon={<PlusOutlined />} disabled={serviceStatus !== 'ready'} onClick={openRegister}>
                            Đăng ký khuôn mặt mới
                        </Button>
                    )}
                    {profiles.length === 0 ? (
                        <Text type="secondary">Chưa có profile nào</Text>
                    ) : profiles.map(p => (
                        <div key={p.faceId} className="att-face-profile-row">
                            <div>
                                <Text strong style={{ fontSize: 13 }}>{p.userName}</Text>
                                <div><Text type="secondary" style={{ fontSize: 11 }}>{p.faceId} · {p.photoCount} ảnh</Text></div>
                            </div>
                            {isAdmin && <Tooltip title="Xóa khuôn mặt">
                                <Button
                                    size="small" danger type="text" icon={<DeleteOutlined />}
                                    onClick={() => {
                                        const faceId = p.faceId;
                                        const userName = p.userName;
                                        Modal.confirm({
                                            title: `Xóa khuôn mặt "${userName}"?`,
                                            content: 'Nhân viên này sẽ không thể chấm công bằng khuôn mặt nữa.',
                                            okText: 'Xóa', okType: 'danger', cancelText: 'Hủy',
                                            onOk: () => api.deleteProfile(faceId).then((res: any) => {
                                                if (res.success) { message.success('Đã xóa khuôn mặt'); loadData(); }
                                                else { message.error(res.error || 'Xóa thất bại'); }
                                            }),
                                        });
                                    }}
                                />
                            </Tooltip>}
                        </div>
                    ))}
                </Space>
            </Drawer>

            <section className="att-attendance-achievement" aria-label="Thành tích điểm danh">
                <div className="att-attendance-achievement__identity">
                    <div className="att-attendance-achievement__icon"><TrophyOutlined /></div>
                    <div>
                        <Text strong>{reward?.employeeName ? `Thành tích của ${reward.employeeName}` : 'Thành tích đi làm đúng giờ'}</Text>
                        <div className="att-attendance-achievement__streak">Đúng giờ <strong>{rewardStreak} ngày</strong> liên tiếp</div>
                    </div>
                </div>
                <Tag className="att-attendance-achievement__badge" icon={<Medal weight="fill" />}>
                    {rewardSummary?.badgeUnlocked ? `Đúng giờ +${rewardStreak} ngày` : `Mục tiêu huy hiệu: ${rewardSummary?.badgeStreakDays || 3} ngày`}
                </Tag>
                <div className="att-attendance-achievement__hint">
                    {rewardSummary?.waiver?.upgraded
                        ? `Đã nâng lượt miễn phạt lên ${rewardSummary.waiver.upgradeLateMaxMinutes} phút`
                        : rewardSummary?.waiver?.eligible
                        ? `Đã đạt lượt miễn phạt ${rewardSummary.waiver.lateMaxMinutes} phút`
                        : `Còn ${Math.max(0, waiverTargetDays - rewardStreak)} ngày để đạt mốc miễn 1 phạt nhẹ`}
                </div>
            </section>

            {attendanceDetailsReady ? children : (
                <div style={{ minHeight: 180, display: 'grid', placeItems: 'center' }}>
                    <Space direction="vertical" align="center">
                        <Spin />
                        <Text type="secondary">Đang hiển thị dữ liệu điểm danh...</Text>
                    </Space>
                </div>
            )}

            {/* Today Logs đẩy xuống tận cùng dưới Dashboard (Ma trận, Thống kê) */}
            <Card
                title={<Space><ClockCircleOutlined style={{ color: '#52c41a' }} /><Text strong>Nhật ký nhận diện hôm nay ({new Date().toLocaleDateString('vi-VN')})</Text></Space>}
                style={{ borderTop: '3px solid #52c41a', marginTop: 24 }}
                bodyStyle={{ padding: 0 }}
            >
                <Table
                    dataSource={todayLogRows}
                    columns={logColumns}
                    pagination={false}
                    size="small"
                    locale={{ emptyText: 'Chưa có lượt chấm công hôm nay' }}
                    scroll={{ y: 300 }}
                />
            </Card>

            {/* Register Modal — Auto-capture giống tool gốc */}
            <Modal
                title="Đăng ký khuôn mặt nhân viên"
                open={registerOpen}
                onCancel={() => {
                    setRegisterOpen(false);
                    setRegImages([]);
                    setRegCapturedCount(0);
                    cancelCapture();
                    autoCaptureFiredRef.current = false;
                    if (regStartedCameraRef.current) {
                        regStartedCameraRef.current = false;
                        stopCamera();
                    }
                }}
                onOk={handleRegister}
                okText="Lưu đăng ký"
                width={560}
                confirmLoading={regLoading}
                okButtonProps={{ disabled: regImages.length < 5 || !regFaceId || !regUserName }}
            >
                <Form layout="vertical">
                    {/* Bước 1: Chọn nhân viên từ danh sách */}
                    <Form.Item
                        label={<Text strong>① Chọn nhân viên cần đăng ký</Text>}
                        validateStatus={regUserName ? 'success' : ''}
                        help={!regUserName ? '* Bắt buộc — vui lòng chọn một nhân viên từ danh sách' : ''}
                    >
                        <Select
                            showSearch
                            placeholder="VD: Nguyễn Đình Toàn"
                            value={regFaceId || undefined}
                            onChange={(val) => {
                                const emp = employees.find(e => e.username === val || e.id.toString() === val);
                                if (emp) {
                                    setRegUserName(emp.name);
                                    // Dùng username làm ID nhận diện khuôn mặt luôn (map 1-1 với DB hệ thống)
                                    setRegFaceId(emp.username || val);
                                    // useEffect sẽ tự bật camera khi regFaceId + regUserName có giá trị
                                }
                            }}
                            disabled={regCapturing}
                            optionFilterProp="children"
                        >
                            {employees.map(emp => (
                                <Select.Option key={emp.id} value={emp.username || emp.id.toString()}>
                                    {emp.name}
                                </Select.Option>
                            ))}
                        </Select>
                    </Form.Item>
                    <Form.Item
                        label={<Text strong>② Mã nhân viên (Tự động map)</Text>}
                        validateStatus={regFaceId ? 'success' : ''}
                    >
                        <Input
                            placeholder="Mã nhận diện (VD: toan, khanh...)"
                            value={regFaceId}
                            disabled={true}
                            prefix={<UserOutlined style={{ color: regFaceId ? '#52c41a' : '#bbb' }} />}
                        />
                    </Form.Item>

                    {/* Bước 2: Camera — chỉ hiện khi đã điền đủ thông tin */}
                    <Form.Item label={<Text strong>③ Chụp khuôn mặt</Text>}>
                        {(!regFaceId || !regUserName) ? (
                            <div style={{
                                padding: '28px 20px',
                                background: 'linear-gradient(135deg, #f8f8f8, #f0f0f0)',
                                borderRadius: 10,
                                border: '2px dashed #d9d9d9',
                                textAlign: 'center',
                            }}>
                                <div style={{ fontSize: 32, marginBottom: 8 }}>📝</div>
                                <Text type="secondary" style={{ fontSize: 13 }}>
                                    Vui lòng điền đủ <Text strong>Mã NV</Text> và <Text strong>Tên</Text> ở trên trước
                                </Text>
                            </div>
                        ) : !cameraOn ? (
                            <div style={{ padding: '20px', background: '#fff7e6', borderRadius: 8, textAlign: 'center', border: '1px solid #ffd591' }}>
                                <Text style={{ color: '#d46b08', fontWeight: 600 }}>⚠️ Cần bật camera ở màn hình chính trước</Text>
                            </div>
                        ) : (
                            <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', background: '#000' }}>
                                <canvas ref={regCanvasRef} style={{ width: '100%', display: 'block' }} />
                                {/* Face status indicator */}
                                <div style={{
                                    position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)',
                                    background: regFaceStatus === 'ok' ? 'rgba(82,196,26,0.92)' : regFaceStatus === 'too_far' ? 'rgba(250,173,20,0.92)' : regFaceStatus === 'not_centered' ? 'rgba(24,144,255,0.92)' : 'rgba(0,0,0,0.65)',
                                    color: '#fff', fontSize: 12, fontWeight: 700,
                                    padding: '4px 14px', borderRadius: 20, whiteSpace: 'nowrap',
                                }}>
                                    {regCapturing
                                        ? `📸 Đang chụp ${regCapturedCount}/${REG_TARGET}... Xoay mặt nhẹ!`
                                        : regFaceStatus === 'ok'
                                            ? (regFaceId && regUserName
                                                ? (regCountdown > 0 ? `✓ Giữ yên! Tự chụp sau ${regCountdown}s...` : '✓ Đang chuẩn bị chụp...')
                                                : '✓ Khuôn mặt OK — điền thông tin bên dưới')
                                            : regFaceStatus === 'not_centered' ? 'Đưa mặt vào giữa vòng tròn!'
                                                : regFaceStatus === 'too_far' ? 'Lại gần hơn nữa...'
                                                    : regDetecting ? '⏳ Đang tìm khuôn mặt...' : 'Đưa mặt vào khung hình'}
                                </div>

                                {/* Progress bar khi đang chụp */}
                                {regCapturing && (
                                    <div style={{
                                        position: 'absolute', bottom: 0, left: 0, right: 0,
                                        background: 'rgba(0,0,0,0.7)', padding: '10px 16px',
                                    }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                                            <Text style={{ color: '#52c41a', fontWeight: 700, fontSize: 13 }}>
                                                Đã chụp {regCapturedCount}/{REG_TARGET} ảnh
                                            </Text>
                                            <Button size="small" danger type="text" onClick={cancelCapture}
                                                style={{ color: '#ff7875', fontSize: 11 }}>Hủy</Button>
                                        </div>
                                        <div style={{ background: 'rgba(255,255,255,0.2)', borderRadius: 4, height: 6 }}>
                                            <div style={{
                                                background: 'linear-gradient(90deg, #52c41a, #73d13d)',
                                                height: 6, borderRadius: 4,
                                                width: `${(regCapturedCount / REG_TARGET) * 100}%`,
                                                transition: 'width 0.15s',
                                            }} />
                                        </div>
                                    </div>
                                )}

                                {/* Hướng dẫn khi chưa chụp */}
                                {!regCapturing && cameraOn && regImages.length === 0 && (
                                    <div style={{
                                        position: 'absolute', bottom: 0, left: 0, right: 0,
                                        background: 'rgba(0,0,0,0.6)', padding: '8px 12px', textAlign: 'center',
                                    }}>
                                        <Text style={{ color: '#d9d9d9', fontSize: 11 }}>
                                            Điền mã NV + tên → đưa mặt vào khung → tự chụp {REG_TARGET} ảnh
                                        </Text>
                                    </div>
                                )}
                            </div>
                        )}
                    </Form.Item>

                    {/* Kết quả */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {regImages.length > 0 && !regCapturing && (
                            <>
                                <Tag color="success" style={{ fontWeight: 700, fontSize: 13, padding: '4px 12px' }}>
                                    ✓ {regImages.length} ảnh — sẵn sàng lưu
                                </Tag>
                                <Button size="small" onClick={() => { setRegImages([]); setRegCapturedCount(0); autoCaptureFiredRef.current = false; }}>
                                    Chụp lại
                                </Button>
                            </>
                        )}
                        {regImages.length === 0 && !regCapturing && cameraOn && regFaceStatus === 'ok' && regFaceId && regUserName && (
                            <Button type="primary" icon={<CameraOutlined />} onClick={captureForRegister}>
                                Bắt đầu chụp
                            </Button>
                        )}
                    </div>
                </Form>
            </Modal>
        </div>
    );
});

type AttendancePeriod = [dayjs.Dayjs, dayjs.Dayjs];

const AttendancePeriodSelector = ({
    value,
    onChange,
}: {
    value: AttendancePeriod;
    onChange: (value: AttendancePeriod) => void;
}) => {
    const now = dayjs();
    const [start, end] = value;
    const thisWeekStart = getPackingWeekStart(now);
    const thisWeekEnd = thisWeekStart.add(6, 'day').endOf('day');
    const previousWeekStart = thisWeekStart.subtract(7, 'day');
    const previousWeekEnd = previousWeekStart.add(6, 'day').endOf('day');

    const presets = [
        { label: 'Tuần này', value: [thisWeekStart, thisWeekEnd] as AttendancePeriod },
        { label: 'Tuần trước', value: [previousWeekStart, previousWeekEnd] as AttendancePeriod },
        { label: 'Tháng này', value: [now.startOf('month'), now.endOf('month')] as AttendancePeriod },
        { label: 'Tháng trước', value: [now.subtract(1, 'month').startOf('month'), now.subtract(1, 'month').endOf('month')] as AttendancePeriod },
        { label: 'Trong 7 ngày qua', value: [now.subtract(6, 'day').startOf('day'), now.endOf('day')] as AttendancePeriod },
        { label: 'Trong 30 ngày qua', value: [now.subtract(29, 'day').startOf('day'), now.endOf('day')] as AttendancePeriod },
    ];

    return (
        <div className="att-header-period">
            <DatePicker.RangePicker
                className="att-header-period__picker"
                value={[start, end]}
                presets={presets}
                format="DD/MM/YYYY"
                separator={<RightOutlined />}
                suffixIcon={<CalendarOutlined />}
                allowClear={false}
                inputReadOnly
                placement="bottomRight"
                getPopupContainer={() => document.body}
                onChange={(dates) => {
                    if (dates?.[0] && dates[1]) {
                        onChange([dates[0].startOf('day'), dates[1].endOf('day')]);
                    }
                }}
            />
        </div>
    );
};

// ===============================================
// ===== MAIN COMPONENT =====
// ===============================================
export default function Attendance() {
    const isAttendanceUiTest = import.meta.env.DEV && new URLSearchParams(window.location.search).has('attendanceUiTest');
    const { user } = useAuth();
    const { setHeaderExtra, clearHeaderExtra } = usePageHeader();
    const currentUser = useCurrentUser();
    const [, startBackgroundTransition] = useTransition();
    const isAdmin = currentUser === 'admin' || user?.role === 'admin';
    const isManager = user?.role === 'manager';
    const canManageBonuses = isAdmin;
    const canManageAttendance = isAdmin || isManager;
    const canCreateFundTx = isAdmin || isManager;
    const fineAuditActor = useMemo(() => ({
        username: user?.username || currentUser || 'System',
        displayName: user?.fullName || user?.username || currentUser || 'System',
    }), [currentUser, user?.fullName, user?.username]);
    const [configModalOpen, setConfigModalOpen] = useState(false);
    const [activeConfigTab, setActiveConfigTab] = useState('rules');
    const [payslipModal, setPayslipModal] = useState<any>(null);
    // false = Xem chi tiết (read-only preview, exactly what the employee gets);
    // true = Sửa phiếu lương (admin Trả / Tạm giữ / Trừ controls).
    const [payslipEditMode, setPayslipEditMode] = useState(false);
    // "Xác nhận đúng lương": employee confirmations of locked payslips, keyed `${empId}_${YYYY-MM}`.
    const [payslipConfirmations, setPayslipConfirmations] = useState<Record<string, PayslipConfirmation>>({});
    const [confirmingPayslip, setConfirmingPayslip] = useState(false);
    // Which summary lines (A / B / C) are expanded at the end of the payslip.
    const [payslipSummaryOpen, setPayslipSummaryOpen] = useState<Record<string, boolean>>({});
    const [pdfExporting, setPdfExporting] = useState(false);
    const [payslipPdfDetailOpen, setPayslipPdfDetailOpen] = useState(false);
    const [bonusDetailRow, setBonusDetailRow] = useState<any>(null);
    const [gmailSending, setGmailSending] = useState(false);
    const pdfImageCacheRef = useRef(new Map<string, Promise<string>>());
    const [staffBreakdownDetail, setStaffBreakdownDetail] = useState<{
        label: string;
        note: string;
        value: number;
        positive: boolean;
        items: Array<{ label: string; amount: number }>;
    } | null>(null);
    const [attendanceRewardSummaries, setAttendanceRewardSummaries] = useState<AttendanceRewardSummary[]>([]);
    const [attendanceRewardConfig, setAttendanceRewardConfig] = useState<{
        enabled: boolean;
        badgeStreakDays: number;
        waiverStreakDays: number;
        waiverLateMaxMinutes: number;
        waiverUpgradeStreakDays: number;
        waiverUpgradeLateMaxMinutes: number;
        waiverMaxPerPeriod: number;
        monthlyRequiredDays: number;
        standardWorkDays: number;
        monthlyRewardAmount: number;
        graceMinutes: number;
    } | null>(null);
    const [attendanceRewardReadyKey, setAttendanceRewardReadyKey] = useState('');
    const [attendanceRewardRefreshKey, setAttendanceRewardRefreshKey] = useState(0);
    const attendanceActionsRef = useRef<FaceAttendanceTabHandle>(null);
    const [showShiftDetails, setShowShiftDetails] = useState(true);

    const [leaveRecords, setLeaveRecords] = useState<LeaveRequest[]>(() => {
        try {
            const raw = localStorage.getItem('att-leave-records-v1');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    const [workSchedules, setWorkSchedules] = useState<WorkScheduleRecord[]>(() => {
        try {
            const raw = localStorage.getItem('att-work-schedules-v1');
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    useEffect(() => {
        localStorage.setItem('att-leave-records-v1', JSON.stringify(leaveRecords));
    }, [leaveRecords]);

    useEffect(() => {
        localStorage.setItem('att-work-schedules-v1', JSON.stringify(workSchedules));
    }, [workSchedules]);

    const waitForPaint = () => new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    const fetchImageAsDataUrl = async (url: string, timeoutMs = 4000) => {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const blob = await response.blob();
            return await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(reader.error || new Error('Không đọc được ảnh'));
                reader.readAsDataURL(blob);
            });
        } finally {
            window.clearTimeout(timeout);
        }
    };

    const isValidEmailAddress = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());

    const buildPayslipPDF = async (payslipData?: any) => {
        const data = payslipData ?? payslipModal;
        if (!data) return;
        const startedAt = performance.now();
        const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
            import('html2canvas'),
            import('jspdf'),
        ]);
        const expectedEmployeeId = String(data.id);
        const expectedPeriodKey = overviewDateRange[0].format('YYYY-MM');
        let source: HTMLElement | undefined;
        for (let attempt = 0; attempt < 10; attempt += 1) {
            source = Array.from(document.querySelectorAll<HTMLElement>('.ps-print-view')).find(element =>
                element.dataset.employeeId === expectedEmployeeId
                && element.dataset.periodKey === expectedPeriodKey
            );
            if (source) break;
            await waitForPaint();
        }
        if (!source) {
            throw new Error(`Không tạo phiếu cho ${data.name}: nội dung đang hiển thị không khớp đúng nhân viên.`);
        }
        const el = source.cloneNode(true) as HTMLElement;
        // Admin controls (Trả / Tạm giữ / Trừ) never belong on an exported payslip.
        el.querySelectorAll('.ps-admin-only').forEach(node => node.remove());
        el.classList.add('ps-print-view-detail', 'ps-inv-redesign');
        el.style.cssText = [
            'display:block!important',
            'position:fixed',
            'top:-100000px',
            'left:0',
            'width:1320px',
            'background:#eef2f5',
            'padding:12px',
            'visibility:visible',
            'pointer-events:none',
            'z-index:-1',
        ].join(';');
        document.body.appendChild(el);
        try {
            // Preload external images thành data URL để html2canvas không re-fetch qua network
            const externalImgs = Array.from(el.querySelectorAll('img')).filter(img => {
                const s = img.getAttribute('src') || '';
                return s.startsWith('http://') || s.startsWith('https://');
            });
            await Promise.all(externalImgs.map(async (img) => {
                try {
                    const url = img.src;
                    let pending = pdfImageCacheRef.current.get(url);
                    if (!pending) {
                        pending = img.dataset.payslipQr === 'true'
                            ? window.electronAPI.attendance.getPayslipQrImage({ url }).then(result => {
                                if (!result?.success || !result.data?.dataUrl) throw new Error(result?.error || 'Không tải được QR chuyển khoản.');
                                return result.data.dataUrl;
                            })
                            : fetchImageAsDataUrl(url);
                        pdfImageCacheRef.current.set(url, pending);
                        pending.catch(() => pdfImageCacheRef.current.delete(url));
                    }
                    img.src = await pending;
                    await img.decode().catch(() => undefined);
                } catch (error) {
                    if (img.dataset.payslipQr === 'true') {
                        const fallback = document.createElement('div');
                        fallback.style.cssText = [
                            'width:220px',
                            'min-height:120px',
                            'display:flex',
                            'align-items:center',
                            'justify-content:center',
                            'padding:16px',
                            'border:1px solid #f59e0b',
                            'border-radius:8px',
                            'background:#fffbeb',
                            'color:#92400e',
                            'font-size:13px',
                            'font-weight:700',
                            'text-align:center',
                        ].join(';');
                        fallback.textContent = 'Chưa tạo được QR chuyển khoản. Vui lòng xuất lại phiếu lương hoặc chuyển khoản theo số tài khoản.';
                        img.replaceWith(fallback);
                        console.warn('[PAYSLIP] VietQR unavailable:', error);
                    } else {
                        img.remove();
                    }
                }
            }));
            const canvas = await html2canvas(el, {
                scale: 1.4,
                useCORS: false,
                backgroundColor: '#ffffff',
                logging: false,
            });
            const pdf = new jsPDF({ orientation: source.classList.contains('ps-audit-ledger-view') ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
            const pageW = pdf.internal.pageSize.getWidth();
            const pageH = pdf.internal.pageSize.getHeight();
            const margin = 10;
            const maxW = pageW - margin * 2;
            const pageContentH = pageH - margin * 2;
            const pageSlicePx = Math.floor((pageContentH * canvas.width) / maxW);
            let renderedPx = 0;
            let pageIndex = 0;

            while (renderedPx < canvas.height) {
                const sliceH = Math.min(pageSlicePx, canvas.height - renderedPx);
                const pageCanvas = document.createElement('canvas');
                pageCanvas.width = canvas.width;
                pageCanvas.height = sliceH;
                const ctx = pageCanvas.getContext('2d');
                if (!ctx) break;
                ctx.drawImage(canvas, 0, renderedPx, canvas.width, sliceH, 0, 0, canvas.width, sliceH);

                if (pageIndex > 0) pdf.addPage();
                const imgH = (sliceH * maxW) / canvas.width;
                const imgData = pageCanvas.toDataURL('image/jpeg', 0.9);
                pdf.addImage(imgData, 'JPEG', margin, margin, maxW, imgH, undefined, 'FAST');

                renderedPx += sliceH;
                pageIndex += 1;
            }
            const name = data.name.replace(/\s+/g, '-');
            const period = overviewDateRange[0].format('MM-YYYY');
            console.log(`[PAYSLIP] Rendered ${data.name} in ${Math.round(performance.now() - startedAt)}ms`);
            return { pdf, name, period, fileName: `phieu-luong-${name}-${period}.pdf` };
        } finally {
            el.remove();
        }
    };

    const handleExportPayslipPDF = async () => {
        if (!payslipModal) return;
        if (!isPayrollDataReady) {
            message.info('Dữ liệu lương và các khoản phạt đang tổng hợp. Vui lòng chờ hoàn tất trước khi xuất phiếu lương.');
            return;
        }
        setPdfExporting(true);
        try {
            await waitForPaint();
            const result = await buildPayslipPDF();
            if (!result) return;
            const { pdf, name, period, fileName } = result;
            pdf.save(fileName);
            message.success(`Đã tải xuống phiếu lương ${name.replace(/-/g, ' ')} — ${period}`);
        } catch (error: any) {
            message.error(error?.message || 'Không thể tạo PDF phiếu lương.');
        } finally {
            setPdfExporting(false);
        }
    };

    const handleSendPayslipGmail = async () => {
        if (!payslipModal) return;
        if (!isPayrollDataReady) {
            message.info('Dữ liệu lương và các khoản phạt đang tổng hợp. Vui lòng chờ hoàn tất trước khi gửi phiếu lương.');
            return;
        }
        const api = (window as any).electronAPI;
        if (!api?.attendance?.sendPayslipEmail) {
            message.error('Chưa có API gửi Gmail. Vui lòng khởi động lại app.');
            return;
        }
        setGmailSending(true);
        try {
            const usersRes = await api.users?.getAll?.();
            const users = usersRes?.success && Array.isArray(usersRes.data) ? usersRes.data : [];
            const recipientUser = findExactPayrollAccount(users, payslipModal);
            const recipientEmail = recipientUser?.email?.trim();
            if (!recipientEmail) {
                message.error(`Chưa có Gmail cho ${payslipModal.name}. Vào Cài đặt > Quản trị > Sửa người dùng để bổ sung Gmail.`);
                return;
            }
            if (!isValidEmailAddress(recipientEmail)) {
                message.error(`Email của ${payslipModal.name} không hợp lệ: ${recipientEmail}. Vui lòng sửa trong Cài đặt > Quản trị.`);
                return;
            }
            await waitForPaint();
            const result = await buildPayslipPDF();
            if (!result) return;
            const { pdf, fileName, period } = result;
            const pdfBytes = new Uint8Array(pdf.output('arraybuffer'));
            const res = await api.attendance.sendPayslipEmail({
                to: recipientEmail,
                employeeName: payslipModal.name,
                period,
                fileName,
                pdfBytes,
            });
            if (res?.success) {
                const periodKey = `${overviewDateRange[0].year()}-${String(overviewDateRange[0].month() + 1).padStart(2, '0')}`;
                setGmailSentLog(prev => ({ ...prev, [`${payslipModal.id}_${periodKey}`]: new Date().toISOString() }));
                message.success(`Gmail đã tiếp nhận phiếu lương gửi tới ${recipientEmail}. Thư trả lại (nếu có) sẽ xuất hiện sau trong hộp thư Gmail.`);
            } else if (res?.reauthRequired) {
                message.warning(res.error || 'Gmail chưa được cấp quyền gửi email. Cần đăng nhập Google lại với quyền Gmail.');
            } else {
                message.error(res?.error || 'Gửi Gmail thất bại');
            }
        } catch (error: any) {
            message.error(error?.message || 'Không thể tạo hoặc gửi phiếu lương.');
        } finally {
            setGmailSending(false);
        }
    };

    const handleBulkSendGmail = async () => {
        if (!isPayrollDataReady) {
            message.info('Dữ liệu lương và các khoản phạt đang tổng hợp. Vui lòng chờ hoàn tất trước khi gửi phiếu lương.');
            return;
        }
        const api = (window as any).electronAPI;
        if (!api?.attendance?.sendPayslipEmail) {
            message.error('Chưa có API gửi Gmail. Vui lòng khởi động lại app.');
            return;
        }
        const loadingKey = 'bulk-gmail-data-ready';
        message.loading({ key: loadingKey, content: 'Đang đồng bộ dữ liệu đóng gói trước khi gửi Gmail...', duration: 0 });
        let freshPayrollData = payrollData;
        if (lockedPayrollSnapshot) {
            message.success({ key: loadingKey, content: 'Đang dùng đúng snapshot đã chốt, không tính lại từ dữ liệu nền.', duration: 2 });
        } else {
            try {
                const freshPackingLogs = await loadPackingOrders(getPackingLoadStart(overviewDateRange[0]).toISOString(), { strict: true, range: overviewDateRange });
                freshPayrollData = buildPayrollDataFromPackingLogs(freshPackingLogs);
                message.success({ key: loadingKey, content: 'Đã đồng bộ dữ liệu đóng gói đầy đủ.', duration: 2 });
            } catch (error: any) {
                message.error({ key: loadingKey, content: error?.message || 'Không tải được dữ liệu đóng gói. Chưa gửi Gmail để tránh thiếu lương đóng gói.', duration: 5 });
                return;
            }
        }

        const usersRes = await api.users?.getAll?.();
        const users = usersRes?.success && Array.isArray(usersRes.data) ? usersRes.data : [];

        // Same audience as the visible payroll table; the fresh account list also
        // catches a resignation saved after this page loaded.
        const toSend = freshPayrollData.filter(isPayrollRowVisible).filter(p => {
            const account = findExactPayrollAccount(users, p);
            if (account?.archived || account?.employmentStatus === 'resigned') return false;
            return Boolean(account?.email?.trim());
        });

        if (toSend.length === 0) {
            message.warning('Không tìm thấy nhân viên nào có Gmail. Vào Cài đặt > Quản trị để bổ sung Gmail.');
            return;
        }

        Modal.confirm({
            title: 'Gửi Gmail hàng loạt',
            icon: <SendOutlined style={{ color: '#1677ff' }} />,
            content: (
                <div>
                    <p>Sẽ gửi phiếu lương tới <strong>{toSend.length}</strong> nhân viên có Gmail:</p>
                    <ul style={{ margin: '8px 0', paddingLeft: 20, maxHeight: 150, overflowY: 'auto' }}>
                        {toSend.map(p => <li key={p.id}>{p.name}</li>)}
                    </ul>
                    <p style={{ color: '#888', fontSize: 12 }}>Nhân viên chưa có Gmail sẽ bị bỏ qua.</p>
                </div>
            ),
            okText: 'Gửi ngay',
            cancelText: 'Hủy',
            onOk: () => { void (async () => {
                const periodKey = `${overviewDateRange[0].year()}-${String(overviewDateRange[0].month() + 1).padStart(2, '0')}`;
                setBulkSendProgress({ running: true, current: 0, total: toSend.length, currentName: '', results: [] });
                const results: { name: string; success: boolean; error?: string }[] = [];
                setPayslipPdfDetailOpen(false);

                for (let i = 0; i < toSend.length; i++) {
                    const p = toSend[i];
                    setBulkSendProgress(prev => prev ? { ...prev, current: i + 1, currentName: `Đang tạo PDF: ${p.name}` } : prev);
                    try {
                        const u = findExactPayrollAccount(users, p);
                        const recipientEmail = u?.email?.trim();
                        if (!recipientEmail) {
                            results.push({ name: p.name, success: false, error: 'Chưa có Gmail' });
                            continue;
                        }
                        if (!isValidEmailAddress(recipientEmail)) {
                            results.push({ name: p.name, success: false, error: `Email không hợp lệ: ${recipientEmail}` });
                            continue;
                        }
                        setPayslipModal(p);
                        await waitForPaint();
                        await waitForPaint();
                        const pdfResult = await buildPayslipPDF(p);
                        if (!pdfResult) {
                            results.push({ name: p.name, success: false, error: 'Lỗi render PDF' });
                            continue;
                        }
                        const { pdf, fileName, period } = pdfResult;
                        const pdfBytes = new Uint8Array(pdf.output('arraybuffer'));
                        setBulkSendProgress(prev => prev ? { ...prev, currentName: `Đang chuyển Gmail: ${p.name}` } : prev);
                        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
                        const res = await api.attendance.sendPayslipEmail({ to: recipientEmail, employeeName: p.name, period, fileName, pdfBytes });
                        if (res?.reauthRequired) {
                            const authError = res.error || 'Can dang nhap Google lai';
                            results.push({ name: p.name, success: false, error: authError });
                            for (let j = i + 1; j < toSend.length; j++) {
                                results.push({ name: toSend[j].name, success: false, error: 'Chua gui - can dang nhap Google lai' });
                            }
                            message.warning(authError);
                            break;
                        }
                        if (res?.success) {
                            results.push({ name: p.name, success: true });
                            setGmailSentLog(prev => ({ ...prev, [`${p.id}_${periodKey}`]: new Date().toISOString() }));
                        } else if (res?.reauthRequired) {
                            results.push({ name: p.name, success: false, error: 'Cần đăng nhập Google lại' });
                        } else {
                            results.push({ name: p.name, success: false, error: res?.error || 'Gửi thất bại' });
                        }
                    } catch (err: any) {
                        results.push({ name: p.name, success: false, error: err?.message || 'Lỗi không xác định' });
                    }
                    await new Promise<void>(resolve => window.setTimeout(resolve, 0));
                }
                setPayslipModal(null);
                setBulkSendProgress({ running: false, current: toSend.length, total: toSend.length, currentName: '', results });
            })(); },
        });
    };

    const [activeTab, setActiveTab] = useState(() => {
        if (isAttendanceUiTest) return 'attendance';
        // Bảng công luôn bắt đầu từ Tổng quát; không khôi phục tab cũ vì tab
        // Điểm danh còn phải khởi động dịch vụ nhận diện khuôn mặt.
        return 'overview';
    });
    const [bonusCategory, setBonusCategory] = useState<'sales' | 'additional'>('sales');
    const [bonusView, setBonusView] = useState<'personal' | 'manage'>(() => isAdmin ? 'manage' : 'personal');
    const [bonusSearch, setBonusSearch] = useState('');
    const [config, setConfig] = useState<PenaltyConfig>({
        graceMinutes: 5,
        // NV Chính thức theo Plan mục 3
        officialFineLevel1: 30000,   // 6-15p
        officialFineLevel2: 70000,   // 16-30p
        officialFineLevel3: 120000,  // >30p
        // NV Thời vụ theo Plan mục 3
        seasonalFineLevel1: 10000,
        seasonalFineLevel2: 30000,
        seasonalFineLevel3: 60000,
        // Đóng gói sai
        wrongOrderFineOfficial: 30000,
        wrongOrderFineSeasonal: 15000,
        // Ca làm
        morningStart: '08:00',
        afternoonStart: '13:30',
        standardWorkDays: 26,
        packingCommission: DEFAULT_PACKING_COMMISSION,
    });
    const [tempConfig, setTempConfig] = useState<PenaltyConfig>(config);
    const [scheduleEffectiveDate, setScheduleEffectiveDate] = useState(() => dayjs().startOf('day'));
    const [packingCatalog, setPackingCatalog] = useState<PackingCatalogItem[]>([]);
    const [packingSkuSearch, setPackingSkuSearch] = useState('');
    const [selectedPackingSkus, setSelectedPackingSkus] = useState<Array<string | number>>([]);
    const [packingConfigView, setPackingConfigView] = useState<'unassigned' | 'assigned'>('unassigned');
    const [packingAssignmentOpen, setPackingAssignmentOpen] = useState(false);
    const [packingAssignmentMode, setPackingAssignmentMode] = useState<'assign' | 'change'>('assign');
    const [pendingPackingLevel, setPendingPackingLevel] = useState<string>('easy');
    const [pendingPackingCustomRate, setPendingPackingCustomRate] = useState<number | null>(null);
    const [customPackingLevelOpen, setCustomPackingLevelOpen] = useState(false);
    const [customPackingLevelName, setCustomPackingLevelName] = useState('');
    const [customPackingLevelRate, setCustomPackingLevelRate] = useState<number>(100);
    const [customPackingLevelUnit, setCustomPackingLevelUnit] = useState('kiện');
    const [editingCustomPackingLevelKey, setEditingCustomPackingLevelKey] = useState<string | null>(null);
    const [packingConfigSaving, setPackingConfigSaving] = useState(false);
    const [packingRatesExpanded, setPackingRatesExpanded] = useState(false);
    const [packingSaleDatesInput, setPackingSaleDatesInput] = useState('');

    const [employees, setEmployees] = useState<Employee[]>([]);
    const canSelfScheduleSeasonal = useMemo(() => {
        const loginUsername = normalizeAttendanceText(user?.username || currentUser || '');
        const loginFullName = normalizeAttendanceText(user?.fullName || '');
        return employees.some(emp => emp.type === 'Seasonal' && (
            (loginUsername && normalizeAttendanceText(emp.username) === loginUsername)
            || (loginFullName && normalizeAttendanceText(emp.name) === loginFullName)
        ));
    }, [currentUser, employees, user?.fullName, user?.username]);
    const canManageWorkSchedules = isAdmin || isManager || canSelfScheduleSeasonal;
    const [salesBonusSummary, setSalesBonusSummary] = useState<SalesBonusSummary>(EMPTY_SALES_BONUS_SUMMARY);
    const [salesBonusReadyKey, setSalesBonusReadyKey] = useState('');
    const [salesBonusLoading, setSalesBonusLoading] = useState(false);
    const [salesBonusError, setSalesBonusError] = useState('');
    const salesBonusRequestRef = useRef('');

    // === State cho quỹ + audit ===
    const [bonusModalOpen, setBonusModalOpen] = useState(false);
    const [editingBonus, setEditingBonus] = useState<BonusRecord | null>(null);
    const [bonusAuditLog, setBonusAuditLog] = useState<BonusAuditLog[]>([]);
    const [fundModalType, setFundModalType] = useState<'in' | 'out' | null>(null);
    const [editingFundTx, setEditingFundTx] = useState<FundTransaction | null>(null);
    const [extraBonuses, setExtraBonuses] = useState<BonusRecord[]>([]);
    const [extraFundTx, setExtraFundTx] = useState<FundTransaction[]>([]);
    const [fundAuditLog, setFundAuditLog] = useState<FundAuditLog[]>([]);
    const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
    const currentFundActorKeys = useMemo(() => {
        return [currentUser, user?.username, user?.fullName]
            .filter(Boolean)
            .map(value => normalizeAttendanceText(String(value)));
    }, [currentUser, user?.fullName, user?.username]);
    const canEditFundTx = useCallback((tx: FundTransaction) => {
        const isManualFundTx = extraFundTx.some(item => item.id === tx.id);
        if (!isManualFundTx) return false;
        if (isAdmin) return true;
        if (!canCreateFundTx) return false;

        const createdMs = getFundTxCreatedMs(tx);
        if (!createdMs) return false;
        if (Date.now() - createdMs > FUND_TX_EDIT_WINDOW_MS) return false;

        const owner = normalizeAttendanceText(tx.createdBy || tx.person || '');
        if (!owner) return false;
        return currentFundActorKeys.includes(owner);
    }, [canCreateFundTx, currentFundActorKeys, extraFundTx, isAdmin]);
    const [bonusForm] = Form.useForm();
    const bonusKind = Form.useWatch('bonusKind', bonusForm);
    const overtimeHours = Form.useWatch('overtimeHours', bonusForm);

    useEffect(() => {
        if (bonusKind !== 'overtime') return;
        bonusForm.setFieldsValue({ amount: calculateOvertimeBonus(Number(overtimeHours) || 0) });
    }, [bonusKind, overtimeHours, bonusForm]);

    // === State cho phạt thủ công ===
    const [extraFines, setExtraFines] = useState<FineRecord[]>([]);
    const [fineOverrides, setFineOverrides] = useState<Record<string, FineRecord>>({});
    const [fineAuditLog, setFineAuditLog] = useState<FineAuditLog[]>([]);
    // Kept separately from the fine ledger so a waived violation is visible
    // on the employee's payslip without affecting net pay.
    const [fineWaivers, setFineWaivers] = useState<FineWaiverRecord[]>([]);
    const [fineEmployeeFilter, setFineEmployeeFilter] = useState<number | 'all'>('all');
    const [selectedFineKeys, setSelectedFineKeys] = useState<string[]>([]);
    const [bulkFineDeleting, setBulkFineDeleting] = useState(false);
    const bulkFineDeleteBusyRef = useRef(false);
    const bulkFineDeleteConfirmRef = useRef(false);
    const [editingFine, setEditingFine] = useState<{
        isManual: boolean;
        manualIndex: number;
        overrideKey?: string;
        fine: FineRecord;
    } | null>(null);
    const employeesRef = useRef<Employee[]>([]);
    const fineAuditActorRef = useRef(fineAuditActor);

    useEffect(() => {
        employeesRef.current = employees;
    }, [employees]);

    useEffect(() => {
        fineAuditActorRef.current = fineAuditActor;
    }, [fineAuditActor]);

    // === State cho danh sách kỳ đã chốt ===
    const [lockedPeriods, setLockedPeriods] = useState<LockedPeriod[]>([]);
    const lockedSnapshotRequestsRef = useRef(new Set<string>());
    const [lockedSnapshotError, setLockedSnapshotError] = useState('');
    // Overview defaults to the current calendar month. Keep this state near
    // the lock metadata so loading effects can skip live sources immediately
    // when the selected period is already frozen.
    const [overviewDateRange, setOverviewDateRange] = useState<AttendancePeriod>([
        dayjs().startOf('month'),
        dayjs().endOf('month'),
    ]);
    const selectedLockedPeriod = useMemo(() => lockedPeriods.find(period =>
        dayjs(period.start).isSame(overviewDateRange[0], 'day')
        && dayjs(period.end).isSame(overviewDateRange[1], 'day')
    ), [lockedPeriods, overviewDateRange]);
    const isSelectedPeriodLocked = Boolean(selectedLockedPeriod);

    // === Ghi đè lương thủ công (Admin) ===
    const [payrollOverrides, setPayrollOverrides] = useState<Record<string, PayrollOverride>>({});
    // === Log Gmail đã gửi: key = `${empId}_${periodKey}`, value = ISO timestamp ===
    const [gmailSentLog, setGmailSentLog] = useState<Record<string, string>>({});
    const [bulkSendProgress, setBulkSendProgress] = useState<{
        running: boolean;
        current: number;
        total: number;
        currentName: string;
        results: { name: string; success: boolean; error?: string }[];
    } | null>(null);
    const [purchaseVatTracking, setPurchaseVatTracking] = useState<PurchaseVatTracking[]>([]);
    const [returnOverdueTracking, setReturnOverdueTracking] = useState<ReturnOverdueTracking[]>([]);
    const [refundOverdueTracking, setRefundOverdueTracking] = useState<RefundOverdueTracking[]>([]);
    const [dailyTaskTracking, setDailyTaskTracking] = useState<any[]>([]);
    const [evidencePenaltyRecords, setEvidencePenaltyRecords] = useState<any[]>([]);
    const [stockCheckSessions, setStockCheckSessions] = useState<any[]>([]);
    const [stockBalanceRecords, setStockBalanceRecords] = useState<any[]>([]);
    const [fineSourcesReadyKey, setFineSourcesReadyKey] = useState('');
    const finePerfSessionRef = useRef<{ key: string; startedAt: number; firstRenderLogged: boolean; readyLogged: boolean } | null>(null);
    const logFinesPerf = useCallback((event: string, payload: Record<string, unknown> = {}) => {
        if (!import.meta.env.DEV) return;
        console.info(`[Attendance:fines:${event}]`, JSON.stringify(payload));
    }, []);

    const [isDbLoaded, setIsDbLoaded] = useState(false);
    const [isCoreSnapshotReady, setIsCoreSnapshotReady] = useState(false);
    const payrollLoadStartedAt = useRef(performance.now());
    const [isBackgroundSyncComplete, setIsBackgroundSyncComplete] = useState(false);
    const [backgroundSyncError, setBackgroundSyncError] = useState('');
    const [systemUsernames, setSystemUsernames] = useState<string[]>([]);
    const [systemUsers, setSystemUsers] = useState<any[]>([]);

    const [packingCatalogReady, setPackingCatalogReady] = useState(false);
    const [packingCatalogError, setPackingCatalogError] = useState('');
    const [packingCatalogAttempt, setPackingCatalogAttempt] = useState(0);
    const packingComponentsRequestRef = useRef<Promise<any> | null>(null);

    const loadPackingComponents = useCallback(() => {
        if (packingComponentsRequestRef.current) return packingComponentsRequestRef.current;
        const api = (window as any).electronAPI;
        const request = Promise.resolve().then(() =>
            api.combos.getPackingComponents
                ? api.combos.getPackingComponents()
                : api.combos.getAll()
        );
        packingComponentsRequestRef.current = request;
        const clear = () => {
            if (packingComponentsRequestRef.current === request) packingComponentsRequestRef.current = null;
        };
        void request.then(clear, clear);
        return request;
    }, []);

    // Catalog loading must not delay employee data or the monthly log query.
    useEffect(() => {
        if (activeTab !== 'overview' && activeTab !== 'packaging') return;
        if (activeTab === 'overview' && isSelectedPeriodLocked) {
            return;
        }
        if (packingCatalogReady) return;
        if (isAttendanceUiTest) {
            setPackingCatalogReady(true);
            return;
        }
        let cancelled = false;
        const loadCatalog = async () => {
            const startedAt = performance.now();
            setPackingCatalogError('');
            try {
                const api = (window as any).electronAPI;
                const [productsRes, combosRes] = await Promise.all([
                    api.products.getPackingCatalog
                        ? api.products.getPackingCatalog()
                        : api.products.getAll(),
                    loadPackingComponents(),
                ]);
                if (cancelled) return;
                if (!productsRes?.success || !Array.isArray(productsRes.data) ||
                    !combosRes?.success || !Array.isArray(combosRes.data)) {
                    throw new Error('Không tải đủ danh mục tính thưởng đóng gói.');
                }
                const catalogBySku = new Map<string, PackingCatalogItem>();
                const addCatalogItem = (sku: unknown, productName: unknown, memberSkus: unknown[] = []) => {
                    const normalizedSku = normalizePackingSku(sku);
                    if (!normalizedSku || catalogBySku.has(normalizedSku)) return;
                    const normalizedMembers = [...new Set([normalizedSku, ...memberSkus.map(normalizePackingSku)].filter(Boolean))];
                    catalogBySku.set(normalizedSku, {
                        sku: normalizedSku,
                        productName: String(productName || normalizedSku),
                        memberSkus: normalizedMembers,
                    });
                };
                if (productsRes?.success && Array.isArray(productsRes.data)) {
                    productsRes.data.forEach((product: any) => {
                        let variants: any[] = [];
                        try {
                            const parsedVariants = typeof product.variants === 'string'
                                ? JSON.parse(product.variants || '[]')
                                : (product.variants || []);
                            if (Array.isArray(parsedVariants)) variants = parsedVariants;
                        } catch { }
                        addCatalogItem(product.sku, product.name, variants.map(variant => variant?.sku));
                    });
                }
                // Build the reverse lookup once. The previous implementation
                // scanned every catalog product for every combo, which became
                // an avoidable O(combos * products) CPU spike on large catalogs.
                const parentByMemberSku = new Map<string, PackingCatalogItem>();
                catalogBySku.forEach(product => {
                    product.memberSkus.forEach(memberSku => {
                        if (!parentByMemberSku.has(memberSku)) parentByMemberSku.set(memberSku, product);
                    });
                });
                if (combosRes?.success && Array.isArray(combosRes.data)) {
                    combosRes.data.forEach((combo: any) => {
                        if (combo?.status === 'inactive') return;
                        const comboSku = normalizePackingSku(combo?.sku);
                        const components = parsePackingComboItems(combo?.items);
                        if (!comboSku || components.length === 0) return;
                        const parent = components
                            .map(component => parentByMemberSku.get(component.sku))
                            .find(Boolean);
                        if (parent && !parent.memberSkus.includes(comboSku)) parent.memberSkus.push(comboSku);
                    });
                }
                startBackgroundTransition(() => {
                    setPackingCatalog([...catalogBySku.values()].sort((a, b) => a.sku.localeCompare(b.sku)));
                    setPackingCatalogReady(true);
                });
                console.info('[Attendance:load] catalog ms:', Math.round(performance.now() - startedAt));
            } catch (error) {
                console.error('Không thể tải danh mục đóng gói:', error);
                if (!cancelled) setPackingCatalogError('Chưa tải đủ danh mục đóng gói. Chưa thể chốt hoặc gửi lương kỳ đang mở.');
            }
        };
        // Catalog is independent from the attendance snapshot. Start it on
        // the first event-loop turn so it can overlap the core DB read.
        const timer = window.setTimeout(loadCatalog, 0);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [activeTab, isAttendanceUiTest, isSelectedPeriodLocked, loadPackingComponents, packingCatalogAttempt, packingCatalogReady, startBackgroundTransition]);

    // 1. Tải dữ liệu từ DB lúc mở component
    useEffect(() => {
        let cancelled = false;
        const applyAttendanceSnapshot = (snapshot: any) => {
            if (!snapshot || cancelled) return;
            const d = snapshot;
            if (d.config) {
                const normalizedConfig = {
                    ...d.config,
                    packingCommission: normalizePackingCommission(d.config.packingCommission),
                } as PenaltyConfig;
                setConfig(normalizedConfig);
                setTempConfig(normalizedConfig);
            }
            if (d.employees && Array.isArray(d.employees) && d.employees.length > 0) {
                const merged = d.employees.map((emp: any) => ({
                    ...emp,
                    username: emp.username || (initialEmployees.find(ie => ie.id === emp.id)?.username || ''),
                }));
                setEmployees(merged);
            } else if (!d.employees) {
                setEmployees(initialEmployees);
            }
            // An empty employees array is meaningful and must remain empty.
            if (d.bonusAuditLog) setBonusAuditLog(d.bonusAuditLog);
            if (d.extraBonuses) setExtraBonuses(d.extraBonuses);
            if (d.extraFundTx) setExtraFundTx(d.extraFundTx);
            if (d.fundAuditLog) setFundAuditLog(d.fundAuditLog);
            if (d.extraFines) {
                setExtraFines(d.extraFines.map((fine: FineRecord, index: number) => ensureFineId(fine, index)));
            }
            if (d.fineOverrides) setFineOverrides(d.fineOverrides);
            if (d.fineAuditLog) setFineAuditLog(d.fineAuditLog);
            if (d.fineWaivers) setFineWaivers(d.fineWaivers);
            if (d.lockedPeriods) {
                d.lockedPeriods.forEach((period: LockedPeriod) => {
                    if (period?.payrollSnapshot) {
                        lockedPayrollSnapshotCache.set(
                            buildLockedPayrollSnapshotKey(period.start, period.end),
                            { lockIdentity: getLockedPeriodIdentity(period), snapshot: period.payrollSnapshot },
                        );
                    }
                });
                setLockedPeriods(d.lockedPeriods);
            }
            if (d.payrollOverrides) setPayrollOverrides(d.payrollOverrides);
            if (d.payslipConfirmations && typeof d.payslipConfirmations === 'object') setPayslipConfirmations(d.payslipConfirmations);
            if (d.gmailSentLog) setGmailSentLog(d.gmailSentLog);
            if (Array.isArray(d.leaveRecords)) setLeaveRecords(d.leaveRecords);
            if (Array.isArray(d.workSchedules)) setWorkSchedules(d.workSchedules);
        };

        // Paint from the previous in-session snapshot immediately, then let
        // the network refresh replace it. This removes the spinner on tab
        // remounts without weakening freshness or data-safety checks.
        if (!isAttendanceUiTest && attendanceInitialDataCache?.data) {
            applyAttendanceSnapshot(attendanceInitialDataCache.data);
            setIsDbLoaded(true);
            console.info('[Attendance:load] painted from in-session snapshot');
        }

        const loadData = async () => {
            const startedAt = performance.now();
            try {
                const api = (window as any).electronAPI;
                if (isAttendanceUiTest && !api) {
                    setIsCoreSnapshotReady(true);
                    setEmployees(initialEmployees);
                    setSystemUsers(initialEmployees.map(employee => ({
                        id: employee.id,
                        username: employee.username,
                        fullName: employee.name,
                        role: 'staff',
                        isActive: true,
                    })));
                    return;
                }

                // Start both reads together, but only the attendance snapshot
                // gates the first paint. The account roster is auxiliary data
                // used by fines/face registration and can arrive afterwards.
                const measurePrimary = async (label: string, request: Promise<any>) => {
                    const requestedAt = performance.now();
                    try {
                        return await request;
                    } finally {
                        console.info(`[Attendance:load] ${label} ms:`, Math.round(performance.now() - requestedAt));
                    }
                };
                // Include archived metadata so the attendance roster can hide
                // former employees without dropping their historical ledger.
                const usersPromise = measurePrimary('users', api.users.getAll(true)).catch(() => null);
                const attendancePromise = measurePrimary(
                    'attendanceData',
                    api.attendance?.getInitialData
                        ? api.attendance.getInitialData()
                        : api.appConfig.get('attendanceData')
                );
                const rs = await attendancePromise;

                if (rs && rs.success && rs.data) {
                    attendanceInitialDataCache = {
                        data: rs.data,
                        updatedAt: rs.updatedAt || null,
                    };
                    applyAttendanceSnapshot(rs.data);
                    if (!cancelled) setIsCoreSnapshotReady(true);
                } else {
                    if (!attendanceInitialDataCache?.data) setEmployees(initialEmployees);
                }

                // The account roster is auxiliary to the first Attendance
                // render. Apply it when ready and repair legacy usernames
                // without holding the initial page gate.
                void usersPromise.then((usersRes) => {
                    try {
                        if (cancelled) return;
                        if (!usersRes?.success || !Array.isArray(usersRes.data)) return;
                        const users = usersRes.data;
                        setSystemUsers(users);
                        const knownUsernames = users
                            .filter((u: any) => u?.username && u.username.toLowerCase() !== 'admin')
                            .map((u: any) => u.username);
                        const sysUsernames = users
                            .filter((u: any) =>
                                u?.username &&
                                u.username.toLowerCase() !== 'admin' &&
                                u.isActive !== false &&
                                u.operationalAssignee !== false
                            )
                            .map((u: any) => u.username);
                        setSystemUsernames(sysUsernames);
                        setEmployees(current => current.map((emp: any) => {
                            if (!emp?.username) return emp;
                            if (knownUsernames.includes(emp.username)) return emp;
                            const matched = knownUsernames.find((name: string) => name.endsWith(emp.username));
                            return matched ? { ...emp, username: matched } : emp;
                        }));
                    } catch (_) { }
                });
            } catch (err) {
                console.error('Lỗi tải dữ liệu chấm công từ DB:', err);
            } finally {
                setIsDbLoaded(true);
                console.info('[Attendance:load] interactive core ms:', Math.round(performance.now() - startedAt));
            }
        };
        void loadData();

        // Lắng nghe fine mới từ trang Trả hàng
        const handleFineAdded = (e: Event) => {
            const newFine = (e as CustomEvent).detail;
            if (newFine) {
                const fineWithId = ensureFineId(newFine, Date.now());
                setExtraFines(prev => [...prev, fineWithId]);
                const now = new Date().toLocaleString('vi-VN');
                const actor = fineAuditActorRef.current;
                const employeeName = employeesRef.current.find(emp => emp.id === fineWithId.empId)?.name || '';
                setFineAuditLog(prev => [...prev, {
                    id: 'flog-' + Date.now(),
                    action: 'create',
                    timestamp: now,
                    changedBy: actor.username,
                    changedByName: actor.displayName,
                    after: fineWithId,
                    note: 'Thêm phạt: ' + employeeName + ' — ' + fmt(newFine.amount || 0) + ' — "' + (newFine.detail || '') + '"',
                }]);
            }
        };
        const handleFineRemoved = (e: Event) => {
            const { complaintCode } = (e as CustomEvent).detail || {};
            if (complaintCode) {
                setExtraFines(prev => {
                    const removedFines = prev.filter((f: any) =>
                        f.source === 'returns' && f.detail && f.detail.includes(complaintCode)
                    );
                    if (removedFines.length > 0) {
                        const now = new Date().toLocaleString('vi-VN');
                        const actor = fineAuditActorRef.current;
                        setFineAuditLog(logPrev => [
                            ...logPrev,
                            ...removedFines.map((fine: FineRecord, index: number) => ({
                                id: 'flog-' + Date.now() + '-' + index,
                                action: 'delete' as const,
                                timestamp: now,
                                changedBy: actor.username,
                                changedByName: actor.displayName,
                                before: fine,
                                note: 'Xóa khoản phạt: ' + (employeesRef.current.find(emp => emp.id === fine.empId)?.name || '') + ' — ' + fmt(fine.amount) + ' — "' + fine.detail + '"',
                            })),
                        ]);
                    }
                    return prev.filter((f: any) =>
                        !(f.source === 'returns' && f.detail && f.detail.includes(complaintCode))
                    );
                });
            }
        };
        const handleFineChanged = async () => {
            try {
                const result = await window.electronAPI.appConfig.get('attendanceData');
                if (result?.success && result.data) {
                    const data = typeof result.data === 'string' ? JSON.parse(result.data) : result.data;
                    setExtraFines((Array.isArray(data.extraFines) ? data.extraFines : [])
                        .map((fine: FineRecord, index: number) => ensureFineId(fine, index)));
                }
            } catch (error) {
                console.error('Không thể tải lại phạt sau cập nhật phiếu trả:', error);
            }
        };
        window.addEventListener('attendance:fineAdded', handleFineAdded);
        window.addEventListener('attendance:fineRemoved', handleFineRemoved);
        window.addEventListener('attendance:fineChanged', handleFineChanged);
        return () => {
            cancelled = true;
            window.removeEventListener('attendance:fineAdded', handleFineAdded);
            window.removeEventListener('attendance:fineRemoved', handleFineRemoved);
            window.removeEventListener('attendance:fineChanged', handleFineChanged);
        };
    }, []);

    // Ref lưu snapshot mới nhất để flush khi unmount hoặc đóng app
    const latestSnapshotRef = useRef<object | null>(null);

    // 2a. Luôn cập nhật ref khi state thay đổi (không debounce, không ghi DB)
    useEffect(() => {
        if (!isDbLoaded || employees.length === 0) return;
        latestSnapshotRef.current = { config, bonusAuditLog, extraBonuses, extraFundTx, fundAuditLog, extraFines, fineOverrides, fineAuditLog, fineWaivers, lockedPeriods, payrollOverrides, gmailSentLog, leaveRecords, workSchedules };
    }, [config, employees, bonusAuditLog, extraBonuses, extraFundTx, fundAuditLog, extraFines, fineOverrides, fineAuditLog, fineWaivers, lockedPeriods, payrollOverrides, gmailSentLog, leaveRecords, workSchedules, isDbLoaded]);

    const mergeAttendanceSnapshotWithDb = useCallback(async (snapshot: Record<string, any>) => {
        const api = (window as any).electronAPI;
        // Employee identities are managed only in Settings > Administration.
        // Never let an open Attendance screen overwrite a newer employee list.
        const { employees: _ignoredEmployees, ...safeSnapshot } = snapshot;
        try {
            const latest = await api.appConfig.get('attendanceData');
            if (!latest?.success) {
                throw new Error(latest?.error || 'Không đọc được attendanceData mới nhất trước khi lưu.');
            }
            const dbData = latest?.success && latest.data ? latest.data : {};
            const mergedFineAuditLog = mergeAuditLogs(dbData.fineAuditLog || [], safeSnapshot.fineAuditLog || []);
            const mergedFineOverrides: Record<string, any> = {
                ...(dbData.fineOverrides || {}),
                ...(safeSnapshot.fineOverrides || {}),
            };
            // Restoring an amnestied fine may happen while an older Attendance
            // screen is still open. A stale snapshot must not disable it again.
            Object.entries(dbData.fineOverrides || {}).forEach(([key, dbOverride]: [string, any]) => {
                const restoredAt = dayjs(dbOverride?.waiverRestoredAt);
                const localRestoredAt = dayjs((safeSnapshot.fineOverrides || {})[key]?.waiverRestoredAt);
                if (restoredAt.isValid() && (!localRestoredAt.isValid() || restoredAt.isAfter(localRestoredAt))) {
                    mergedFineOverrides[key] = dbOverride;
                }
            });
            return {
                ...dbData,
                ...safeSnapshot,
                extraFines: mergeFinesWithDeletes(
                    dbData.extraFines || [],
                    safeSnapshot.extraFines || [],
                    mergedFineAuditLog,
                    dbData.fineAuditLog || [],
                    safeSnapshot.fineAuditLog || [],
                ),
                fineOverrides: mergedFineOverrides,
                fineAuditLog: mergedFineAuditLog,
                // Waivers are administered centrally. Keep the latest DB list
                // so an already-open renderer cannot recreate a revoked waiver.
                fineWaivers: dbData.fineWaivers ?? safeSnapshot.fineWaivers ?? [],
                // Payroll locks are changed only through the atomic lock API.
                // An old open renderer must never overwrite a newer lock state.
                lockedPeriods: dbData.lockedPeriods ?? safeSnapshot.lockedPeriods ?? [],
            };
        } catch (error) {
            console.error('Dừng autosave vì không xác nhận được trạng thái khóa mới nhất:', error);
            throw error;
        }
    }, []);

    const extraFinesRef = useRef<FineRecord[]>([]);
    const fineAuditLogStateRef = useRef<any[]>([]);
    const backgroundSyncPromiseRef = useRef<Promise<void>>(Promise.resolve());
    useEffect(() => {
        extraFinesRef.current = extraFines;
        fineAuditLogStateRef.current = fineAuditLog;
    }, [extraFines, fineAuditLog]);

    // Đọc lại ledger khi mở tab Phạt để các khoản vừa được đối soát trong DB
    // hiện ngay, không cần reload toàn bộ ứng dụng.
    useEffect(() => {
        if (!isDbLoaded || activeTab !== 'fines' || isSelectedPeriodLocked) return;
        const sessionKey = 'tab';
        if (!finePerfSessionRef.current || finePerfSessionRef.current.key !== sessionKey) {
            finePerfSessionRef.current = {
                key: sessionKey,
                startedAt: performance.now(),
                firstRenderLogged: false,
                readyLogged: false,
            };
            logFinesPerf('tab-mounted', { rangeKey: sessionKey });
        }
        let cancelled = false;
        const refreshFineLedger = async () => {
            const startedAt = performance.now();
            logFinesPerf('ledger-start');
            try {
                const api = (window as any).electronAPI;
                const latest = await api.appConfig.get('attendanceData');
                if (cancelled || !latest?.success || !latest.data) return;
                const dbFines = Array.isArray(latest.data.extraFines) ? latest.data.extraFines : [];
                const dbAuditLog = Array.isArray(latest.data.fineAuditLog) ? latest.data.fineAuditLog : [];
                const localAuditLog = fineAuditLogStateRef.current;
                const mergedAuditLog = mergeAuditLogs(dbAuditLog, localAuditLog);
                const mergedFines = mergeFinesWithDeletes(
                    dbFines.map((fine: FineRecord, index: number) => ensureFineId(fine, index)),
                    extraFinesRef.current,
                    mergedAuditLog,
                    dbAuditLog,
                    localAuditLog,
                );
                startBackgroundTransition(() => {
                    setFineAuditLog(mergedAuditLog);
                    setExtraFines(mergedFines);
                });
                logFinesPerf('ledger-end', {
                    ms: Math.round(performance.now() - startedAt),
                    fines: dbFines.length,
                    audit: dbAuditLog.length,
                });
            } catch (error) {
                console.error('Không thể làm mới danh sách phạt:', error);
                logFinesPerf('ledger-error', { ms: Math.round(performance.now() - startedAt) });
            }
        };
        const refreshTimer = window.setTimeout(() => { void refreshFineLedger(); }, 150);
        return () => {
            cancelled = true;
            window.clearTimeout(refreshTimer);
            if (finePerfSessionRef.current?.key === sessionKey) finePerfSessionRef.current = null;
        };
    }, [activeTab, isDbLoaded, isSelectedPeriodLocked, logFinesPerf]);

    // Bảo trì dữ liệu chạy sau lần render đầu. Không thay đổi logic đối soát;
    // chỉ không bắt toàn bộ giao diện phải chờ quét lịch sử chấm công.
    useEffect(() => {
        if (!isCoreSnapshotReady) return;
        setBackgroundSyncError('');
        if (isAttendanceUiTest) {
            setIsBackgroundSyncComplete(true);
            return;
        }
        // A locked period is fully represented by its persisted payroll
        // snapshot. Do not re-run the live ledger reconciliation just to paint
        // a period whose numbers are already frozen.
        if (isSelectedPeriodLocked) {
            setIsBackgroundSyncComplete(true);
            return;
        }
        let cancelled = false;
        const syncStartedAt = performance.now();
        let syncSucceeded = false;
        setIsBackgroundSyncComplete(false);
        const syncTask = (async () => {
            // The fresh core snapshot is already committed. Reconciliation
            // gates payroll readiness, so do not add an artificial 700ms wait.
            if (cancelled) return;
            const api = (window as any).electronAPI;
            try {
                let dbFines = extraFinesRef.current;
                let dbFineWaivers = fineWaivers;
                let dbAuditLog = fineAuditLogStateRef.current;

                if (isAdmin && api.attendance?.reconcileLateFines) {
                    const reconcileStartedAt = performance.now();
                    const reconcileResult = await api.attendance.reconcileLateFines({ month: overviewDateRange[0].format('YYYY-MM') });
                    console.info('[Attendance:load] late-fine reconcile ms:', Math.round(performance.now() - reconcileStartedAt));
                    if (!reconcileResult?.success) {
                        throw new Error(reconcileResult?.error || 'Không đối soát được số liệu lương mới nhất.');
                    } else if (Array.isArray(reconcileResult.data?.ledger?.extraFines)
                        && Array.isArray(reconcileResult.data?.ledger?.fineAuditLog)) {
                        // The ledger is from the committed reconciliation snapshot;
                        // avoid reading the large attendance document a second time.
                        dbFines = reconcileResult.data.ledger.extraFines;
                        if (Array.isArray(reconcileResult.data.ledger.fineWaivers)) {
                            dbFineWaivers = reconcileResult.data.ledger.fineWaivers;
                        }
                        dbAuditLog = reconcileResult.data.ledger.fineAuditLog;
                    } else throw new Error('Đối soát chưa trả về số liệu lương đã xác nhận.');
                }

                if (cancelled) return;

                // Publish the reconciled ledger immediately. Legacy return-date
                // normalization is corrective maintenance and may require a
                // second network read; it must not keep the payroll readiness
                // gate (and the visible "Đang đồng bộ" banner) open.
                const publishLedger = (sourceFines: FineRecord[]) => {
                    const localAuditLog = fineAuditLogStateRef.current;
                    const mergedAuditLog = mergeAuditLogs(dbAuditLog, localAuditLog);
                    const normalizedFines = sourceFines.map((fine: FineRecord, index: number) => ensureFineId(fine, index));
                    const mergedFines = mergeFinesWithDeletes(
                        normalizedFines,
                        extraFinesRef.current,
                        mergedAuditLog,
                        dbAuditLog,
                        localAuditLog,
                    );
                    startBackgroundTransition(() => {
                        setFineAuditLog(mergedAuditLog);
                        setExtraFines(mergedFines);
                        setFineWaivers(dbFineWaivers);
                    });
                };
                publishLedger(dbFines);
                syncSucceeded = true;
                if (dbFines.some((fine) => fine?.source === 'returns')) {
                    void normalizeReturnFineDates(api, dbFines)
                        .then((normalized) => {
                            if (!cancelled && normalized.changed) publishLedger(normalized.fines);
                        })
                        .catch((error) => console.warn('[Attendance] Không chuẩn hóa ngày phạt trả hàng nền:', error?.message || error));
                }
            } catch (err) {
                console.error('Lỗi đồng bộ nền dữ liệu chấm công:', err);
                if (!cancelled) setBackgroundSyncError(err instanceof Error ? err.message : 'Không đồng bộ được bảng công.');
            } finally {
                if (!cancelled) {
                    setIsBackgroundSyncComplete(syncSucceeded);
                    console.info('[Attendance:load] background sync ready ms:', Math.round(performance.now() - syncStartedAt));
                }
            }
        })();
        backgroundSyncPromiseRef.current = syncTask;

        return () => {
            cancelled = true;
        };
    }, [isAdmin, isAttendanceUiTest, isCoreSnapshotReady, isSelectedPeriodLocked, overviewDateRange[0].format('YYYY-MM'), attendanceRewardRefreshKey]);

    const saveAttendanceSnapshot = useCallback(async (snapshot: Record<string, any>) => {
        // Mọi đường ghi đều xếp sau đối soát để không thể ghi snapshot cũ đè kết quả nền.
        await backgroundSyncPromiseRef.current;
        const api = (window as any).electronAPI;
        const mergedSnapshot = await mergeAttendanceSnapshotWithDb(snapshot);
        const result = await api.appConfig.set('attendanceData', mergedSnapshot);
        if (result?.success) latestSnapshotRef.current = mergedSnapshot;
        return result;
    }, [mergeAttendanceSnapshotWithDb]);

    const persistAttendanceSnapshotNow = useCallback(async (patch: Record<string, any>) => {
        if (!isDbLoaded || employees.length === 0) return false;
        const baseSnapshot = latestSnapshotRef.current || {
            config,
            bonusAuditLog,
            extraBonuses,
            extraFundTx,
            fundAuditLog,
            extraFines,
            fineOverrides,
            fineAuditLog,
            fineWaivers,
            lockedPeriods,
            payrollOverrides,
            gmailSentLog,
            leaveRecords,
            workSchedules,
        };
        const snapshot = { ...baseSnapshot, ...patch };
        latestSnapshotRef.current = snapshot;
        try {
            const result = await saveAttendanceSnapshot(snapshot);
            if (!result?.success) throw new Error(result?.error || 'Lưu dữ liệu chấm công thất bại');
            return true;
        } catch (err) {
            console.error('Lỗi lưu nhanh dữ liệu chấm công vào DB:', err);
        }
    }, [isDbLoaded, employees, config, bonusAuditLog, extraBonuses, extraFundTx, fundAuditLog, extraFines, fineOverrides, fineAuditLog, fineWaivers, lockedPeriods, payrollOverrides, gmailSentLog, leaveRecords, workSchedules, saveAttendanceSnapshot]);

    // 2b. Lưu tự động khi có thay đổi state với Debounce
    const autoSavePrimedRef = useRef(false);
    useEffect(() => {
        if (isAttendanceUiTest) return;
        if (!isDbLoaded || !isBackgroundSyncComplete) return; // Chờ đối soát nền để snapshot cũ không ghi đè DB
        if (employees.length === 0) return; // Chưa có data employees → không ghi đè DB

        // The first state transition after the initial snapshot/reconciliation
        // is already represented by the backend response. Do not immediately
        // serialize the 12 MB attendance document again on page load.
        if (!autoSavePrimedRef.current) {
            autoSavePrimedRef.current = true;
            return;
        }

        const snapshot = { config, bonusAuditLog, extraBonuses, extraFundTx, fundAuditLog, extraFines, fineOverrides, fineAuditLog, fineWaivers, lockedPeriods, payrollOverrides, gmailSentLog, leaveRecords, workSchedules };

        const saveData = async () => {
            try {
                await saveAttendanceSnapshot(snapshot);
            } catch (err) {
                console.error('Lỗi lưu dữ liệu chấm công vào DB:', err);
            }
        };

        const timer = setTimeout(saveData, 500); // Đợi 500ms thao tác cuối rồi mới save
        return () => clearTimeout(timer);
    }, [config, employees, bonusAuditLog, extraBonuses, extraFundTx, fundAuditLog, extraFines, fineOverrides, fineAuditLog, fineWaivers, lockedPeriods, payrollOverrides, gmailSentLog, leaveRecords, workSchedules, isAttendanceUiTest, isDbLoaded, isBackgroundSyncComplete, saveAttendanceSnapshot]);

    // 2c. Flush save khi component unmount (navigate sang tab khác) để tránh mất data
    useEffect(() => {
        return () => {
            if (isAttendanceUiTest) return;
            if (latestSnapshotRef.current) {
                saveAttendanceSnapshot(latestSnapshotRef.current as Record<string, any>)
                    .catch(console.error);
            }
        };
    }, [isAttendanceUiTest, saveAttendanceSnapshot]);

    // Flush save ngay lập tức khi reload hoặc đóng app
    useEffect(() => {
        if (isAttendanceUiTest) return;
        const handleBeforeUnload = () => {
            if (latestSnapshotRef.current) {
                try { void saveAttendanceSnapshot(latestSnapshotRef.current as Record<string, any>); } catch { }
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [isAttendanceUiTest, saveAttendanceSnapshot]);

    const [fineModalOpen, setFineModalOpen] = useState(false);
    const [fineForm] = Form.useForm();
    const [fineTypeDropdownOpen, setFineTypeDropdownOpen] = useState(false);
    const [fineSubmitting, setFineSubmitting] = useState(false);
    const fineSubmitLockRef = useRef(false);
    const [fundForm] = Form.useForm();
    const [empForm] = Form.useForm();
    const [empModalOpen, setEmpModalOpen] = useState(false);
    const [empListModalOpen, setEmpListModalOpen] = useState(false);
    const [editingEmp, setEditingEmp] = useState<Employee | null>(null);

    // Các bảng công/phạt/lương vẫn mở theo tháng. Riêng tab Đóng gói có
    // bộ lọc tuần độc lập để không làm thay đổi kỳ lương đang xem.
    const payrollViewCacheKey = buildPayrollViewCacheKey(
        `${overviewDateRange[0].format('YYYY-MM-DD')}:${overviewDateRange[1].format('YYYY-MM-DD')}`,
        normalizeAttendanceText(user?.username || currentUser || (isAdmin ? 'admin' : 'staff')),
    );
    const [cachedPayrollData, setCachedPayrollData] = useState<any[] | null>(null);
    const [cachedPayrollSavedAt, setCachedPayrollSavedAt] = useState<number | null>(null);
    useEffect(() => {
        try {
            const raw = JSON.parse(window.localStorage.getItem(payrollViewCacheKey) || 'null');
            const rows = readPayrollViewCache(payrollViewCacheKey);
            setCachedPayrollData(rows);
            setCachedPayrollSavedAt(rows && raw?.savedAt ? raw.savedAt : null);
        } catch { setCachedPayrollData(null); setCachedPayrollSavedAt(null); }
    }, [payrollViewCacheKey]);
    const [packingDateRange, setPackingDateRange] = useState<AttendancePeriod>(() => {
        const start = getPackingWeekStart(dayjs());
        return [start, start.add(6, 'day').endOf('day')];
    });
    const activeDateRange = activeTab === 'packaging' ? packingDateRange : overviewDateRange;

    // Fast Refresh có thể giữ lại state tuần từ phiên bản cũ, dù mặc định mới
    // của các tab ngoài Đóng gói đã là tháng. Chỉ chuyển đúng state cũ này.
    useEffect(() => {
        const now = dayjs();
        const oldWeekStart = getPackingWeekStart(now);
        const oldWeekEnd = oldWeekStart.add(6, 'day').endOf('day');
        setOverviewDateRange(current => current[0].isSame(oldWeekStart, 'day') && current[1].isSame(oldWeekEnd, 'day')
            ? [now.startOf('month'), now.endOf('month')]
            : current);
    }, [isAttendanceUiTest]);

    const attendancePeriodSelector = useMemo(() => (
        <AttendancePeriodSelector
            value={activeDateRange}
            onChange={activeTab === 'packaging' ? setPackingDateRange : setOverviewDateRange}
        />
    ), [activeDateRange, activeTab]);

    useEffect(() => {
        setHeaderExtra(attendancePeriodSelector);
        return clearHeaderExtra;
    }, [attendancePeriodSelector, clearHeaderExtra, setHeaderExtra]);

    const loadSalesBonusSummary = useCallback(async (
        range: AttendancePeriod = overviewDateRange,
        options?: { force?: boolean }
    ): Promise<SalesBonusSummary> => {
        const from = range[0].startOf('day').toISOString();
        const to = range[1].endOf('day').toISOString();
        const requestKey = `${range[0].startOf('day').valueOf()}-${range[1].endOf('day').valueOf()}`;
        if (!options?.force && salesBonusReadyKey === requestKey) return salesBonusSummary;
        salesBonusRequestRef.current = requestKey;
        // Do not reset summary here: it is a callback dependency, so resetting
        // it retriggers the loading effect before this request can finish.
        // The period readiness key masks the previous result while loading.
        setSalesBonusLoading(true);
        setSalesBonusError('');
        try {
            const api = (window as any).electronAPI;
            const response = api?.attendance?.getSalesBonusSummary
                ? await api.attendance.getSalesBonusSummary({ from, to, force: Boolean(options?.force) })
                : isAttendanceUiTest
                    ? {
                        success: true,
                        data: {
                            ...EMPTY_SALES_BONUS_SUMMARY,
                            requestedFrom: from,
                            requestedTo: to,
                            calculationFrom: dayjs(SALES_BONUS_EFFECTIVE_AT).toISOString(),
                            grossRevenue: 1320000000,
                            excludedRevenue: 70000000,
                            returnRevenue: 25000000,
                            returnCount: 12,
                            refundRevenue: 45000000,
                            refundCount: 25,
                            eligibleRevenue: 1250000000,
                            completedOrderCount: 1842,
                            excludedOrderCount: 37,
                            bonusAmount: 1250000,
                        },
                    }
                    : { success: false, error: 'Ứng dụng chưa có API thưởng doanh số. Vui lòng khởi động lại app.' };
            if (!response?.success || !response.data) throw new Error(response?.error || 'Không tải được thưởng doanh số.');
            const moneyFields = ['rate', 'grossRevenue', 'excludedRevenue', 'eligibleRevenue', 'bonusAmount'];
            if (moneyFields.some(field => typeof response.data[field] !== 'number'
                || !Number.isFinite(response.data[field]) || response.data[field] < 0)) {
                throw new Error('Dữ liệu thưởng doanh thu chưa đầy đủ. Vui lòng khởi động lại app và đối soát lại.');
            }
            const normalized: SalesBonusSummary = {
                ...EMPTY_SALES_BONUS_SUMMARY,
                ...response.data,
                rate: Number(response.data.rate ?? SALES_BONUS_RATE),
                grossRevenue: Number(response.data.grossRevenue || 0),
                excludedRevenue: Number(response.data.excludedRevenue || 0),
                returnRevenue: Number(response.data.returnRevenue || 0),
                returnCount: Number(response.data.returnCount || 0),
                refundRevenue: Number(response.data.refundRevenue || 0),
                refundCount: Number(response.data.refundCount || 0),
                eligibleRevenue: Number(response.data.eligibleRevenue || 0),
                completedOrderCount: Number(response.data.completedOrderCount || 0),
                excludedOrderCount: Number(response.data.excludedOrderCount || 0),
                bonusAmount: Number(response.data.bonusAmount || 0),
            };
            if (salesBonusRequestRef.current === requestKey) {
                setSalesBonusSummary(normalized);
                setSalesBonusReadyKey(requestKey);
            }
            return normalized;
        } catch (error: any) {
            const errorMessage = error?.message || 'Không tải được thưởng doanh số.';
            if (salesBonusRequestRef.current === requestKey) setSalesBonusError(errorMessage);
            throw error;
        } finally {
            if (salesBonusRequestRef.current === requestKey) setSalesBonusLoading(false);
        }
    }, [isAttendanceUiTest, overviewDateRange, salesBonusReadyKey, salesBonusSummary]);

    useEffect(() => {
        // Sales bonus is an independent aggregate over orders/returns/refunds;
        // do not wait for the slower attendance-fine reconciliation before
        // starting it on the overview tab.
        if (isSelectedPeriodLocked) return;
        if (activeTab !== 'overview' && activeTab !== 'bonuses') return;
        void loadSalesBonusSummary(overviewDateRange).catch(() => undefined);
    }, [activeTab, isSelectedPeriodLocked, loadSalesBonusSummary, overviewDateRange]);

    const [packingOrderLogsData, setPackingOrderLogsData] = useState<PackingOrderLog[]>([]);
    const [packingRewardNow, setPackingRewardNow] = useState(() => dayjs());
    const fineSourcesRangeKeyRef = useRef('');
    const fineSourcePromisesRef = useRef<Map<string, Promise<void>>>(new Map());
    const dailyTaskTrackingPromiseRef = useRef<{ key: string; promise: Promise<void> } | null>(null);

    const packingOrderLogsRef = useRef<PackingOrderLog[]>([]);
    const packingOrderCacheRef = useRef<Map<string, PackingOrderLog[]>>(new Map());
    const packingRequestKeyRef = useRef('');
    const packingLoadCountRef = useRef(0);
    const loadPackingPromiseRef = useRef<{
        key: string;
        summaryOnly: boolean;
        policyKey: string;
        sinceMs: number;
        untilMs: number;
        promise: Promise<PackingOrderLog[]>;
    } | null>(null);
    const [packingReadyKey, setPackingReadyKey] = useState('');
    const [packingReadyPolicy, setPackingReadyPolicy] = useState('');
    const [packingLoadError, setPackingLoadError] = useState('');
    const [packingOrdersLoading, setPackingOrdersLoading] = useState(false);

    const packingCommission = useMemo(() => {
        const commission = normalizePackingCommission(config.packingCommission);
        const expandSkuLevels = (source: Record<string, string>) => {
            const expanded = { ...source };
            packingCatalog.forEach(product => {
                const parentLevel = source[normalizePackingSku(product.sku)];
                if (!parentLevel) return;
                product.memberSkus.forEach(sku => { expanded[normalizePackingSku(sku)] = parentLevel; });
            });
            return expanded;
        };
        return {
            ...commission,
            skuLevels: expandSkuLevels(commission.skuLevels),
            history: (commission.history || []).map(version => ({
                ...version,
                skuLevels: expandSkuLevels(version.skuLevels),
            })),
        };
    }, [config.packingCommission, packingCatalog]);
    const packingPolicyKey = useMemo(() => JSON.stringify(packingCommission), [packingCommission]);

    useEffect(() => {
        if (activeTab !== 'packaging') return;
        setPackingRewardNow(dayjs());
        const timer = window.setInterval(() => setPackingRewardNow(dayjs()), 60_000);
        return () => window.clearInterval(timer);
    }, [activeTab]);

    const loadPackingOrders = async (since?: string, options?: { strict?: boolean; range?: AttendancePeriod; includeComparison?: boolean; silent?: boolean; force?: boolean; summaryOnly?: boolean }): Promise<PackingOrderLog[]> => {
        const requestedRange = options?.range || (activeTab === 'packaging' ? packingDateRange : overviewDateRange);
        const comparisonRange = getPackingComparisonRange(requestedRange);
        const sinceVal = since || getPackingLoadStart(options?.includeComparison ? comparisonRange[0] : requestedRange[0]).toISOString();
        const untilVal = requestedRange[1].endOf('day').toISOString();
        const requestStartMs = dayjs(sinceVal).startOf('day').valueOf();
        const requestEndMs = dayjs(untilVal).endOf('day').valueOf();
        const requestKey = `${requestStartMs}-${requestEndMs}`;
        const summaryOnly = Boolean(options?.summaryOnly);
        const requestIdentity = packingRequestIdentity(requestKey, summaryOnly, packingPolicyKey);
        const filterRequestedRange = (rows: PackingOrderLog[]) => rows.filter(order => {
            const timestamp = Date.parse(order.timestamp);
            return Number.isFinite(timestamp) && timestamp >= requestStartMs && timestamp <= requestEndMs;
        });
        const commitPackingRows = (rows: PackingOrderLog[]) => {
            const sorted = [...rows].sort((a, b) =>
                (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0),
            );
            if (!options?.summaryOnly) {
                packingOrderCacheRef.current.set(requestKey, sorted);
                if (packingOrderCacheRef.current.size > 6) {
                    const oldestKey = packingOrderCacheRef.current.keys().next().value;
                    if (oldestKey) packingOrderCacheRef.current.delete(oldestKey);
                }
            }
            if (packingRequestKeyRef.current === requestIdentity) {
                packingOrderLogsRef.current = sorted;
                startBackgroundTransition(() => {
                    setPackingOrderLogsData(sorted);
                    setPackingReadyKey(requestKey);
                    setPackingReadyPolicy(packingPolicyKey);
                    setPackingLoadError('');
                });
            }
            return sorted;
        };
        // A stale background refresh must never replace the range the user is
        // currently viewing.
        if (options?.silent && packingRequestKeyRef.current !== requestIdentity) {
            return packingOrderLogsRef.current;
        }
        if (!options?.silent) packingRequestKeyRef.current = requestIdentity;

        if (loadPackingPromiseRef.current?.key === requestIdentity) {
            console.log('[PACKING] Await existing loading promise');
            try {
                return await loadPackingPromiseRef.current.promise;
            } catch (error) {
                if (options?.strict) throw error;
                return packingOrderLogsRef.current;
            }
        }

        // The overview normally requests the whole month before the user opens
        // Đóng gói. Reuse that wider request for the weekly range instead of
        // starting another expensive read of the same orders.
        const widerRequest = loadPackingPromiseRef.current;
        if (!options?.force
            && widerRequest
            && !summaryOnly && !widerRequest.summaryOnly
            && widerRequest.policyKey === packingPolicyKey
            && widerRequest.sinceMs <= requestStartMs
            && widerRequest.untilMs >= requestEndMs) {
            try {
                const widerRows = await widerRequest.promise;
                return commitPackingRows(filterRequestedRange(widerRows));
            } catch (error) {
                if (options?.strict) throw error;
            }
        }

        // Reopening the same period should not parse thousands of orders again.
        // Silent revision refreshes intentionally bypass this cache below.
        if (!summaryOnly && !options?.silent && !options?.strict && !options?.force) {
            const cached = packingOrderCacheRef.current.get(requestKey);
            if (cached) {
                packingOrderLogsRef.current = cached;
                startBackgroundTransition(() => {
                    setPackingOrderLogsData(cached);
                    setPackingReadyKey(requestKey);
                    setPackingReadyPolicy(packingPolicyKey);
                    setPackingLoadError('');
                });
                // Show cached data immediately, then validate it in the background.
                window.setTimeout(() => {
                    void loadPackingOrders(since, { ...options, silent: true, force: true });
                }, 0);
                return cached;
            }

            for (const [cachedKey, cachedRows] of packingOrderCacheRef.current) {
                const [cachedStartMs, cachedEndMs] = cachedKey.split('-').map(Number);
                if (cachedStartMs <= requestStartMs && cachedEndMs >= requestEndMs) {
                    const requestedRows = commitPackingRows(filterRequestedRange(cachedRows));
                    window.setTimeout(() => {
                        void loadPackingOrders(since, { ...options, silent: true, force: true });
                    }, 0);
                    return requestedRows;
                }
            }
        }

        const task = (async () => {
        try {
            const api = (window as any).electronAPI;
            if (!api?.ecommerceExports?.getAll) {
                if (isAttendanceUiTest) {
                    packingOrderLogsRef.current = [];
                    startBackgroundTransition(() => {
                        setPackingOrderLogsData([]);
                        setPackingReadyKey(requestKey);
                        setPackingReadyPolicy(packingPolicyKey);
                        setPackingLoadError('');
                    });
                    return [];
                }
                throw new Error('Ứng dụng chưa có API dữ liệu đóng gói. Vui lòng khởi động lại app.');
            }
            const rangeDays = Math.max(requestedRange[1].endOf('day').diff(dayjs(sinceVal).startOf('day'), 'day') + 1, 1);
            const packingFetchLimit = Math.min(Math.max(rangeDays * 800, 2000), 10000);

            // A timeout is not an empty business result. Keep the last known
            // successful data so a transient failure cannot erase payroll.
            const withTimeout = (p: Promise<any>, label: string) =>
                awaitPackingRequest(p, label)
                    .then(r => { console.log(`[PACKING] ✅ ${label}:`, r?.data?.length || 0); return r; })
                    .catch(e => { console.warn(`[PACKING] ⚠️ ${label} failed:`, e); return { success: false, error: String(e) }; });

            if (options?.summaryOnly && api.ecommerceExports.getPackingPayrollSummary) {
                const summaryRes = await withTimeout(
                    api.ecommerceExports.getPackingPayrollSummary({
                        since: sinceVal,
                        until: untilVal,
                        commission: packingCommission,
                    }),
                    'Packing payroll summary',
                );
                if (summaryRes?.success && Array.isArray(summaryRes.data)) {
                    console.log('[PACKING] Payroll summary rows:', summaryRes.data.length, 'cached:', Boolean(summaryRes.cached));
                    return commitPackingRows(summaryRes.data as PackingOrderLog[]);
                }
                throw new Error(summaryRes?.error || 'Không tải được tổng hợp đóng gói cho bảng lương.');
            }

            // Prefer the main-process read model: it parses JSON once, keeps a
            // revision-aware cache across tab remounts, and transfers only the
            // exact rows needed by payroll. Only old preload builds without the
            // endpoint may use the compatibility path. A failed new endpoint
            // must keep the last good data instead of bypassing its snapshot guard.
            if (api.ecommerceExports.getPackingReadModel) {
                const readModelRes = await withTimeout(
                    api.ecommerceExports.getPackingReadModel({ since: sinceVal, until: untilVal }),
                    'Packing read model',
                );
                if (readModelRes?.success && Array.isArray(readModelRes.data)) {
                    console.log('[PACKING] Read model rows:', readModelRes.data.length, 'cached:', Boolean(readModelRes.cached));
                    return commitPackingRows(readModelRes.data as PackingOrderLog[]);
                }
                throw new Error(
                    readModelRes?.error ||
                    'Không tải được snapshot đóng gói nhất quán. Dữ liệu gần nhất được giữ nguyên để tránh sai thưởng.',
                );
            }

            // ComboProducts là nguồn chuẩn để quy đổi một dòng bán thành số gói thực đóng.
            const [initialEcomRes, combosRes] = await Promise.all([
                withTimeout(
                    api.ecommerceExports.getAll({
                        since: sinceVal,
                        until: untilVal,
                        sinceField: 'ecommerceExportDate',
                        statusIn: ['completed'],
                        limit: packingFetchLimit,
                        compact: true,
                    }),
                    'Ecom'
                ),
                api.combos?.getAll
                    ? withTimeout(loadPackingComponents(), 'ComboProducts')
                    : Promise.resolve({ success: false, error: 'Thiếu API ComboProducts' }),
            ]);
            let ecRes = initialEcomRes;
            console.log('[PACKING] Ecom done:', ecRes?.data?.length);
            if (!ecRes?.success || !Array.isArray(ecRes.data)) {
                throw new Error('Không tải được dữ liệu đóng gói từ Supabase. Dữ liệu gần nhất được giữ nguyên để tránh mất thưởng đóng gói.');
            }
            if (!combosRes?.success || !Array.isArray(combosRes.data)) {
                throw new Error('Không tải được cấu phần ComboProducts. Chưa tính hoa hồng để tránh ghi nhận thiếu số gói.');
            }
            const comboBySku = new Map<string, Array<{ sku: string; quantity: number }>>();
            combosRes.data.forEach((combo: any) => {
                if (combo?.status === 'inactive') return;
                const sku = normalizePackingSku(combo?.sku);
                const components = parsePackingComboItems(combo?.items);
                if (sku && components.length > 0) comboBySku.set(sku, components);
            });
            const ecommerceRows = [...ecRes.data];
            while (ecRes.hasMore && ecommerceRows.length < 50000) {
                ecRes = await withTimeout(
                    api.ecommerceExports.getAll({
                        since: sinceVal,
                        until: untilVal,
                        sinceField: 'ecommerceExportDate',
                        statusIn: ['completed'],
                        limit: packingFetchLimit,
                        skip: ecommerceRows.length,
                        compact: true,
                    }),
                    `Ecom page ${Math.floor(ecommerceRows.length / packingFetchLimit) + 1}`
                );
                if (!ecRes?.success || !Array.isArray(ecRes.data)) {
                    throw new Error('Không tải đủ các trang dữ liệu đóng gói. Dữ liệu gần nhất được giữ nguyên để tránh tính thiếu thưởng.');
                }
                if (ecRes.hasMore && ecRes.data.length === 0) {
                    throw new Error('Phân trang dữ liệu đóng gói không tiến triển. Chưa chốt để tránh tính thiếu thưởng.');
                }
                ecommerceRows.push(...ecRes.data);
            }
            if (ecRes.hasMore) {
                throw new Error('Dữ liệu đóng gói của kỳ vượt 50.000 đơn. Chưa chốt để tránh tính thiếu thưởng.');
            }

            const getPlatform = (_source: string, customer: string) => {
                const c = (customer || '').toLowerCase();
                if (c.includes('shopee')) return 'Shopee';
                if (c.includes('tiktok')) return 'TikTok';
                return 'Web';
            };

            const unified: PackingOrderLog[] = [];

            const processOrder = (order: any, source: string) => {
                let items: any[] = typeof order.items === 'string' ? JSON.parse(order.items || '[]') : (order.items || []);

                // Lấy TẤT CẢ sản phẩm (không filter theo SKU cụ thể nữa)
                const validItems = items.filter(it => {
                    const sku = (it.variantSku || it.sku || it.variant_sku || it.product_sku || it.SKU || it.Sku || '');
                    return sku && sku.trim() !== ''; // Chỉ bỏ qua item không có SKU
                });

                if (validItems.length === 0) return;

                const mappedItems = validItems.map(it => {
                    const sku = normalizePackingSku(it.variantSku || it.sku || it.variant_sku || it.product_sku || it.SKU || it.Sku || '');
                    const quantity = Math.max(0, Number(it.quantity ?? it.qty ?? 1));
                    const comboComponents = comboBySku.get(sku);
                    const unitsPerSoldItem = comboComponents?.reduce((sum, component) => sum + component.quantity, 0) || 1;
                    return {
                        sku,
                        productName: it.productName || it.name || '-',
                        variant: it.variant || '',
                        quantity,
                        packingSourceSku: comboComponents?.[0]?.sku,
                        packingUnits: quantity * unitsPerSoldItem,
                    };
                });

                const totalSKU = mappedItems.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0);
                if (totalSKU === 0) return;

                const customerName = order.customer?.name || order.customerName || order.customer || 'Khách';

                unified.push({
                    id: `${source}-${order.id}`,
                    timestamp: String(order.ecommerceExportDate || order.exportDate || order.date || order.createdAt || order.updatedAt || ''),
                    orderNumber: order.orderNumber || order.ecommerceExportCode || `#${source.toUpperCase()}-${order.id}`,
                    platform: getPlatform(source, customerName),
                    customerName,
                    // Packer: dùng pickedBy (string), fallback createdBy (string username)
                    packer: (typeof order.pickedBy === 'string' && order.pickedBy) ? order.pickedBy
                        : (typeof order.createdBy === 'string' && order.createdBy) ? order.createdBy
                            : 'Không ghi nhận',
                    items: mappedItems,
                    totalSKU,
                    status: order.status === 'completed' ? 'completed' : 'issue'
                });
            };

            // Chia nhỏ việc parse hàng nghìn đơn để không khóa renderer trên máy yếu.
            for (let index = 0; index < ecommerceRows.length; index += 1) {
                processOrder(ecommerceRows[index], 'tmdt');
                if (index > 0 && index % 150 === 0) await yieldToRenderer();
            }

            console.log('[PACKING] Done. Ecom:', ecommerceRows.length, '| Unified:', unified.length);

            return commitPackingRows(unified);
        } catch (error) {
            console.error('Lỗi tải dữ liệu đơn hàng:', error);
            const errorMessage = error instanceof Error ? error.message : 'Không thể tải dữ liệu đơn đóng gói.';
            if (!options?.silent && packingRequestKeyRef.current === requestIdentity) {
                setPackingLoadError(errorMessage);
                message.error(errorMessage);
            }
            throw error;
        }
        })();

        loadPackingPromiseRef.current = {
            key: requestIdentity,
            summaryOnly,
            policyKey: packingPolicyKey,
            sinceMs: requestStartMs,
            untilMs: requestEndMs,
            promise: task,
        };
        if (!options?.silent) {
            packingLoadCountRef.current += 1;
            setPackingOrdersLoading(true);
        }
        try {
            return await task;
        } catch (error) {
            if (options?.strict) throw error;
            return packingOrderLogsRef.current;
        } finally {
            if (loadPackingPromiseRef.current?.promise === task) loadPackingPromiseRef.current = null;
            if (!options?.silent) {
                packingLoadCountRef.current = Math.max(0, packingLoadCountRef.current - 1);
                setPackingOrdersLoading(packingLoadCountRef.current > 0);
            }
        }
    };

    // === State cho điểm danh online ===
    const runFineSource = (key: string, loader: () => Promise<void>) => {
        const existing = fineSourcePromisesRef.current.get(key);
        if (existing) return existing;
        const promise = loader().finally(() => {
            if (fineSourcePromisesRef.current.get(key) === promise) fineSourcePromisesRef.current.delete(key);
        });
        fineSourcePromisesRef.current.set(key, promise);
        return promise;
    };

    const loadPurchaseVatTracking = (since?: string, requestKey?: string) => runFineSource(`vat:${requestKey || fineSourcesRangeKeyRef.current || 'current'}`, async () => {
        const startedAt = performance.now();
        logFinesPerf('source-start', { source: 'vat' });
        try {
            const api = (window as any).electronAPI;
            const result = api.purchases.getVatPenaltyReadModel
                ? await api.purchases.getVatPenaltyReadModel({ since })
                : await api.purchases.getAll({ since, limit: 10000 });
            if (!requestKey || fineSourcesRangeKeyRef.current === requestKey) {
                if (result?.success && Array.isArray(result.data)) {
                    startBackgroundTransition(() => setPurchaseVatTracking(result.data));
                } else {
                    console.warn('[Attendance] VAT source returned no usable data; keeping last snapshot.');
                }
            }
            logFinesPerf('source-end', {
                source: 'vat',
                ms: Math.round(performance.now() - startedAt),
                rows: Array.isArray(result?.data) ? result.data.length : 0,
            });
        } catch (error) {
            console.error('Lỗi tải dữ liệu VAT nhập hàng:', error);
            logFinesPerf('source-error', { source: 'vat', ms: Math.round(performance.now() - startedAt) });
        }
    });

    const loadReturnOverdueTracking = (requestKey?: string) => runFineSource(`returns:${requestKey || fineSourcesRangeKeyRef.current || 'current'}`, async () => {
        const startedAt = performance.now();
        logFinesPerf('source-start', { source: 'returns' });
        try {
            const api = (window as any).electronAPI;
            // A return can generate up to 366 historical fine stages. Load
            // only records that could still contribute to the selected
            // period instead of scanning the latest 500 rows globally.
            const since = overviewDateRange[0].subtract(366, 'day').startOf('day').toISOString();
            const result = await api.returns.getAll({ compact: true, since, sinceField: 'returnDate' });
            if (!requestKey || fineSourcesRangeKeyRef.current === requestKey) {
                if (result?.success && Array.isArray(result.data)) {
                    startBackgroundTransition(() => setReturnOverdueTracking(result.data));
                } else {
                    console.warn('[Attendance] Return source returned no usable data; keeping last snapshot.');
                }
            }
            logFinesPerf('source-end', {
                source: 'returns',
                ms: Math.round(performance.now() - startedAt),
                rows: Array.isArray(result?.data) ? result.data.length : 0,
            });
        } catch (error) {
            console.error('Lỗi tải dữ liệu trả hàng quá hạn:', error);
            logFinesPerf('source-error', { source: 'returns', ms: Math.round(performance.now() - startedAt) });
        }
    });

    const loadRefundOverdueTracking = (requestKey?: string) => runFineSource(`refunds:${requestKey || fineSourcesRangeKeyRef.current || 'current'}`, async () => {
        const startedAt = performance.now();
        logFinesPerf('source-start', { source: 'refunds' });
        try {
            const api = (window as any).electronAPI;
            // Keep the same policy window as returns so old completed rows do
            // not occupy the IPC payload when computing current fines.
            const since = overviewDateRange[0].subtract(366, 'day').startOf('day').toISOString();
            const result = await api.refunds.getAll({ compact: true, since, sinceField: 'refundDate' });
            if (!requestKey || fineSourcesRangeKeyRef.current === requestKey) {
                if (result?.success && Array.isArray(result.data)) {
                    startBackgroundTransition(() => setRefundOverdueTracking(result.data));
                } else {
                    console.warn('[Attendance] Refund source returned no usable data; keeping last snapshot.');
                }
            }
            logFinesPerf('source-end', {
                source: 'refunds',
                ms: Math.round(performance.now() - startedAt),
                rows: Array.isArray(result?.data) ? result.data.length : 0,
            });
        } catch (error) {
            console.error('Lỗi tải dữ liệu hàng hoàn quá hạn:', error);
            logFinesPerf('source-error', { source: 'refunds', ms: Math.round(performance.now() - startedAt) });
        }
    });

    const loadDailyTaskTracking = async (requestKey?: string) => {
        const dedupeKey = requestKey || fineSourcesRangeKeyRef.current || 'current';
        if (dailyTaskTrackingPromiseRef.current?.key === dedupeKey) {
            return dailyTaskTrackingPromiseRef.current.promise;
        }

        const task = (async () => {
        const isCurrentRequest = () => !requestKey || fineSourcesRangeKeyRef.current === requestKey;
        const startedAt = performance.now();
        logFinesPerf('source-start', { source: 'daily-tasks' });
        try {
            const api = (window as any).electronAPI;
            const [result, penaltyResult, balanceResult, stockCheckResult] = await Promise.all([
                api.dailyTasks.list({ summary: true }),
                api.dailyTasks.listEvidencePenalties({
                    startDate: overviewDateRange[0].format('YYYY-MM-DD'),
                    endDate: overviewDateRange[1].format('YYYY-MM-DD'),
                }),
                isAdmin ? Promise.resolve(api.stockBalance?.getAll?.({ limit: 500 })).catch(() => null) : Promise.resolve(null),
                isAdmin ? Promise.resolve(api.stockCheck.getSessions({ maintenance: false })).catch(() => null) : Promise.resolve(null),
            ]);
            if (!isCurrentRequest()) return;
            startBackgroundTransition(() => {
                if (result?.success && Array.isArray(result.data)) setDailyTaskTracking(result.data);
                if (penaltyResult?.success && Array.isArray(penaltyResult.data)) setEvidencePenaltyRecords(penaltyResult.data);
                if (balanceResult?.success && Array.isArray(balanceResult.data)) setStockBalanceRecords(balanceResult.data);
                if (isAdmin && stockCheckResult?.success && Array.isArray(stockCheckResult.data)) {
                    setStockCheckSessions(stockCheckResult.data);
                }
            });
            logFinesPerf('source-end', {
                source: 'daily-tasks',
                ms: Math.round(performance.now() - startedAt),
                tasks: Array.isArray(result?.data) ? result.data.length : 0,
                evidence: Array.isArray(penaltyResult?.data) ? penaltyResult.data.length : 0,
                stockBalance: Array.isArray(balanceResult?.data) ? balanceResult.data.length : 0,
                stockChecks: Array.isArray(stockCheckResult?.data) ? stockCheckResult.data.length : 0,
            });
        } catch (error) {
            console.error('Lỗi tải dữ liệu deadline công việc:', error);
            logFinesPerf('source-error', { source: 'daily-tasks', ms: Math.round(performance.now() - startedAt) });
        }
        })();

        dailyTaskTrackingPromiseRef.current = { key: dedupeKey, promise: task };
        try {
            return await task;
        } finally {
            if (dailyTaskTrackingPromiseRef.current?.promise === task) {
                dailyTaskTrackingPromiseRef.current = null;
            }
        }
    };

    const [liveAttendanceLogs, setLiveAttendanceLogs] = useState<any[]>([]);
    const [overviewAttendanceLogs, setOverviewAttendanceLogs] = useState<any[]>([]);
    const [overviewAttendanceLogsKey, setOverviewAttendanceLogsKey] = useState('');
    const [overviewAttendanceLoadError, setOverviewAttendanceLoadError] = useState('');
    const [overviewAttendanceLoading, setOverviewAttendanceLoading] = useState(false);
    const overviewAttendanceRequestRef = useRef(0);
    const overviewAttendancePendingRequestRef = useRef<{ month: string; promise: Promise<void> } | null>(null);
    const attendanceMatrixWrapRef = useRef<HTMLDivElement | null>(null);

    // === State cho đóng gói + lịch sử ===
    const [expandedPackingKeys, setExpandedPackingKeys] = useState<string[]>([]);

    // State cho chọn tháng (dùng cho tab Vân tay)
    const selectedMonth = overviewDateRange[0].month() + 1;
    const selectedYear = overviewDateRange[0].year();
    const attendanceRewardPeriodKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

    useEffect(() => {
        if (!isDbLoaded) return;
        if (isSelectedPeriodLocked) {
            setAttendanceRewardReadyKey(attendanceRewardPeriodKey);
            return;
        }
        let cancelled = false;
        const loadAttendanceRewardSummary = async () => {
            const api = (window as any).electronAPI;
            if (!api?.attendance?.getRewardSummary) {
                if (!cancelled && isAttendanceUiTest) {
                    const previewMonthly = (employeeId: number) => ({
                        periodKey: attendanceRewardPeriodKey,
                        scheduledDays: 26,
                        completedDays: employeeId === 1 ? 6 : 0,
                        onTimeDays: employeeId === 1 ? 6 : 0,
                        lateDays: 0,
                        absentDays: 0,
                        targetDays: 24,
                        requiredRate: 24 / 26,
                        onTimeRate: employeeId === 1 ? 6 / 26 : 0,
                        eligibleEmployee: true,
                        qualified: false,
                        rewardAmount: 200000,
                        qualifiedAt: null,
                        complete: false,
                    });
                    setAttendanceRewardSummaries([1, 2, 3].map(employeeId => ({
                        employeeId,
                        periodKey: attendanceRewardPeriodKey,
                        enabled: true,
                        currentStreak: employeeId === 1 ? 6 : 0,
                        currentStreakStartDate: employeeId === 1 ? `${attendanceRewardPeriodKey}-01` : null,
                        bestStreak: employeeId === 1 ? 6 : 0,
                        badgeUnlocked: employeeId === 1,
                        badgeStreakDays: 3,
                        waiver: { eligible: false, earnedAt: null, upgraded: false, upgradedAt: null, used: false, usedAt: null, available: false, streakDays: 7, lateMaxMinutes: 15, baseLateMaxMinutes: 15, upgradeStreakDays: 15, upgradeLateMaxMinutes: 20, maxPerPeriod: 1 },
                        monthly: previewMonthly(employeeId),
                        statuses: {},
                        evaluatedAt: new Date().toISOString(),
                    })));
                    setAttendanceRewardConfig({ enabled: true, badgeStreakDays: 3, waiverStreakDays: 7, waiverLateMaxMinutes: 15, waiverUpgradeStreakDays: 15, waiverUpgradeLateMaxMinutes: 20, waiverMaxPerPeriod: 1, monthlyRequiredDays: 24, standardWorkDays: 26, monthlyRewardAmount: 200000, graceMinutes: 5 });
                }
                if (!cancelled) setAttendanceRewardReadyKey(attendanceRewardPeriodKey);
                return;
            }
            try {
                const result = await api.attendance.getRewardSummary(attendanceRewardPeriodKey);
                if (cancelled) return;
                if (result?.success && result.data) {
                    setAttendanceRewardSummaries(Array.isArray(result.data.summaries) ? result.data.summaries : []);
                    setAttendanceRewardConfig(result.data.config || null);
                } else {
                    setAttendanceRewardSummaries([]);
                }
            } catch (error) {
                if (!cancelled) {
                    console.error('Lỗi tải thành tích chuyên cần:', error);
                    setAttendanceRewardSummaries([]);
                }
            } finally {
                if (!cancelled) setAttendanceRewardReadyKey(attendanceRewardPeriodKey);
            }
        };
        setAttendanceRewardReadyKey('');
        void loadAttendanceRewardSummary();
        return () => { cancelled = true; };
    }, [attendanceRewardPeriodKey, attendanceRewardRefreshKey, isAttendanceUiTest, isDbLoaded, isSelectedPeriodLocked]);

    const fineSourcesRangeKey = `${overviewDateRange[0].startOf('day').valueOf()}-${overviewDateRange[1].endOf('day').valueOf()}-${isAdmin ? 'admin' : 'user'}`;
    const areFineSourcesReady = isBackgroundSyncComplete && fineSourcesReadyKey === fineSourcesRangeKey;

    useEffect(() => {
        if (!isDbLoaded || activeTab !== 'fines') return;
        const session = finePerfSessionRef.current;
        if (!session) return;
        if (!session.firstRenderLogged) {
            session.firstRenderLogged = true;
            logFinesPerf('first-render', {
                msFromTab: Math.round(performance.now() - session.startedAt),
                ready: areFineSourcesReady,
                fines: extraFines.length,
                audit: fineAuditLog.length,
            });
        }
        if (areFineSourcesReady && !session.readyLogged) {
            session.readyLogged = true;
            logFinesPerf('ready', {
                msFromTab: Math.round(performance.now() - session.startedAt),
                fines: extraFines.length,
                audit: fineAuditLog.length,
                vat: purchaseVatTracking.length,
                returns: returnOverdueTracking.length,
                refunds: refundOverdueTracking.length,
                tasks: dailyTaskTracking.length,
                evidence: evidencePenaltyRecords.length,
            });
        }
    }, [activeTab, areFineSourcesReady, dailyTaskTracking.length, evidencePenaltyRecords.length, extraFines.length, fineAuditLog.length, isDbLoaded, logFinesPerf, purchaseVatTracking.length, refundOverdueTracking.length, returnOverdueTracking.length]);

    // Tải các nguồn tổng hợp phạt khi mở Tổng quan hoặc Phạt.
    useEffect(() => {
        if (!isDbLoaded) return;
        if (activeTab !== 'overview' && activeTab !== 'fines') return;
        if (isSelectedPeriodLocked) {
            setFineSourcesReadyKey(fineSourcesRangeKey);
            return;
        }
        fineSourcesRangeKeyRef.current = fineSourcesRangeKey;
        // Supporting indicators are not needed for the first overview paint.
        // Yield once so the shell and primary attendance data render first.
        const deferredLoad = window.setTimeout(() => {
            const startedAt = performance.now();
            logFinesPerf('sources-start', { rangeKey: fineSourcesRangeKey });
            void Promise.all([
                loadPurchaseVatTracking(overviewDateRange[0].subtract(7, 'day').startOf('day').toISOString(), fineSourcesRangeKey),
                loadReturnOverdueTracking(fineSourcesRangeKey),
                loadRefundOverdueTracking(fineSourcesRangeKey),
                loadDailyTaskTracking(fineSourcesRangeKey),
            ]).finally(() => {
                if (fineSourcesRangeKeyRef.current === fineSourcesRangeKey) {
                    setFineSourcesReadyKey(fineSourcesRangeKey);
                }
                logFinesPerf('sources-end', {
                    rangeKey: fineSourcesRangeKey,
                    ms: Math.round(performance.now() - startedAt),
                });
            });
        }, 0);
        const taskTrackingTimer = window.setInterval(() => {
            if (document.visibilityState === 'visible') void loadDailyTaskTracking(fineSourcesRangeKey);
        }, 60 * 1000);
        return () => {
            window.clearTimeout(deferredLoad);
            window.clearInterval(taskTrackingTimer);
        };
    }, [isDbLoaded, overviewDateRange, activeTab, fineSourcesRangeKey, isSelectedPeriodLocked, logFinesPerf]);

    // Show a provisional summary while the catalog loads. Final payroll still
    // requires the complete SKU expansion and its matching policy revision.
    useEffect(() => {
        if (activeTab !== 'overview' || isSelectedPeriodLocked || !isCoreSnapshotReady) return;
        // Start the server-side payroll summary as soon as the core snapshot
        // is ready. The catalog still triggers a follow-up refresh when its
        // SKU expansion changes the commission policy, but it no longer blocks
        // the first money paint.
        void loadPackingOrders(getPackingLoadStart(overviewDateRange[0]).toISOString(), { range: overviewDateRange, summaryOnly: true });
    }, [activeTab, isCoreSnapshotReady, isSelectedPeriodLocked, overviewDateRange, packingPolicyKey, packingCatalogReady]);

    // Đóng gói dùng khoảng tuần riêng; không thay đổi kỳ tháng của các tab còn lại.
    useEffect(() => {
        if (!isDbLoaded || activeTab !== 'packaging') return;
        const timer = window.setTimeout(() => {
            void loadPackingOrders(undefined, { range: packingDateRange, includeComparison: true });
        }, 0);
        return () => window.clearTimeout(timer);
    }, [isDbLoaded, activeTab, packingDateRange]);

    // Local stock events update immediately; the lightweight revision poll
    // also catches packing completed from another workstation.
    useEffect(() => {
        if (!isDbLoaded || activeTab !== 'packaging') return;
        const api = (window as any).electronAPI;
        if (!api?.ecommerceExports?.getPackingRevision) return;

        let disposed = false;
        let refreshRunning = false;
        let refreshQueued = false;
        let refreshTimer: number | null = null;
        let lastRevision: string | null = null;
        let revisionCheckRunning = false;
        const revisionRange = {
            since: getPackingLoadStart(getPackingComparisonRange(packingDateRange)[0]).toISOString(),
            until: packingDateRange[1].endOf('day').toISOString(),
        };

        const runRefresh = async () => {
            if (disposed) return;
            if (refreshRunning) {
                refreshQueued = true;
                return;
            }
            refreshRunning = true;
            try {
                // If the first tab load is still running, wait for it and then
                // query again so a scan committed mid-request cannot be missed.
                const existingLoad = loadPackingPromiseRef.current?.promise;
                if (existingLoad) {
                    try {
                        await existingLoad;
                    } catch {
                        // The silent retry below keeps the last good dashboard data.
                    }
                    if (disposed) return;
                }
                await loadPackingOrders(undefined, {
                    range: packingDateRange,
                    includeComparison: true,
                    silent: true,
                });
            } finally {
                refreshRunning = false;
                if (refreshQueued && !disposed) {
                    refreshQueued = false;
                    void runRefresh();
                }
            }
        };

        const requestRefresh = (delay = 120) => {
            if (disposed) return;
            if (refreshTimer !== null) window.clearTimeout(refreshTimer);
            refreshTimer = window.setTimeout(() => {
                refreshTimer = null;
                void runRefresh();
            }, delay);
        };

        const checkRevision = async () => {
            if (disposed || revisionCheckRunning || document.visibilityState === 'hidden') return;
            revisionCheckRunning = true;
            try {
                const result = await api.ecommerceExports.getPackingRevision(revisionRange);
                if (disposed || !result?.success || !result.data?.revision) return;
                const nextRevision = String(result.data.revision);
                if (lastRevision === null) {
                    lastRevision = nextRevision;
                    return;
                }
                if (nextRevision !== lastRevision) {
                    lastRevision = nextRevision;
                    requestRefresh(0);
                }
            } catch (error) {
                console.warn('[PACKING] Live revision check failed:', error);
            } finally {
                revisionCheckRunning = false;
            }
        };

        const unsubscribeStock = api.products?.onStockChanged?.((change: any) => {
            if (String(change?.referenceType || '').toUpperCase() === 'TMDT') requestRefresh();
        });
        // Local events refresh immediately. Cross-workstation polling remains
        // bounded because its aggregate fingerprint scans the selected period.
        const revisionTimer = window.setInterval(() => { void checkRevision(); }, 15000);
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') void checkRevision();
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        void checkRevision();

        return () => {
            disposed = true;
            if (refreshTimer !== null) window.clearTimeout(refreshTimer);
            window.clearInterval(revisionTimer);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            unsubscribeStock?.();
        };
    }, [isDbLoaded, activeTab, packingDateRange]);

    const vatPurchaseById = useMemo(
        () => new Map(purchaseVatTracking.map(purchase => [Number(purchase.id), purchase])),
        [purchaseVatTracking],
    );
    const isVatFineOutsideSchedule = useCallback((fine: Partial<FineRecord>) => {
        if (fine.source !== 'purchase_vat_overdue' || !fine.id || !fine.date) return false;
        const fineAt = dayjs(fine.date);
        if (!fineAt.isValid()) return false;
        if (fineAt.day() === 0) return true;
        const idMatch = String(fine.id).match(/^vat-overdue-(\d+)(?:-stage-(\d+))?/);
        if (!idMatch) return false;
        const purchase = vatPurchaseById.get(Number(idMatch[1]));
        if (!purchase) return false;
        const purchaseAt = dayjs(purchase.purchaseDate || purchase.createdAt);
        return purchaseAt.isValid() && !isVatFineOnSchedule(purchaseAt, fineAt, Number(idMatch[2] || 1));
    }, [vatPurchaseById]);

    // Gộp finesData gốc + extraFines
    const autoVatOverdueFines = useMemo(() => {
        return purchaseVatTracking.flatMap((purchase) => {
            const vatStatus = String(purchase.vatInvoiceStatus || 'pending').toLowerCase();
            if (['uploaded', 'verified', 'thht', 'no_vat'].includes(vatStatus)) return [];
            if (purchase.vatGroupId && purchase.vatGroupHasVat) return [];
            if (isCompanyVatComplete(purchase)) return [];

            const purchaseAtRaw = purchase.purchaseDate || purchase.createdAt;
            if (!purchaseAtRaw) return [];

            const purchaseAt = dayjs(purchaseAtRaw);
            if (!purchaseAt.isValid()) return [];
            const fineStage = getVatFineStage(purchaseAt);
            if (fineStage === 0) return [];

            const creatorKey = normalizeAttendanceText(purchase.createdBy || '');
            const creator = employees.find(emp => normalizeAttendanceText(emp.username) === creatorKey)
                || employees.find(emp => matchTaskAssigneeToEmployee(purchase.createdBy, emp));
            if (!creator) return [];
            const creatorAccount = systemUsers.find((item: any) =>
                normalizeAttendanceText(item?.username) === creatorKey
                || matchTaskAssigneeToEmployee(purchase.createdBy, { username: item?.username, name: item?.fullName })
            );
            const resignationDate = creatorAccount?.employmentStatus === 'resigned'
                ? dayjs(creatorAccount.resignationDate)
                : null;

            return Array.from({ length: fineStage }, (_, index) => {
                const stage = index + 1;
                const penaltyDate = getVatFineDate(purchaseAt, stage);
                return {
                // Stable ID lets us persist the fine once and keep it after a
                // late VAT upload, without creating duplicates on reload.
                id: getVatFineId(purchase.id, purchaseAt, stage),
                empId: creator.id,
                type: 'VAT quá hạn nhập hàng',
                detail: `Phiếu ${purchase.poNumber || `#${purchase.id}`}${purchase.supplierName ? ` - ${purchase.supplierName}` : ''} quá hạn ${VAT_FIRST_FINE_AFTER_DAYS + (stage <= 3 ? (stage - 1) * 2 : stage + 1)} ngày chưa cập nhật HĐ VAT - phạt lần ${stage}`,
                amount: getVatFineAmount(stage),
                date: penaltyDate.toISOString(),
                source: 'purchase_vat_overdue' as any,
                };
            }).filter(fine => inOverviewRange(fine.date)
                && (!resignationDate || !resignationDate.isValid() || dayjs(fine.date).isBefore(resignationDate, 'day')));
        });
    }, [employees, purchaseVatTracking, overviewDateRange, systemUsers]);

    // Correct invalid automatic VAT deductions without touching manual fines:
    // - pre-policy rows;
    // - rows whose old calendar schedule counted Sunday in the VAT grace period;
    // - rows created after every real goods company had already uploaded VAT
    //   or selected THHT/no-VAT. Stale "Chưa chọn công ty" data is ignored.
    useEffect(() => {
        if (!isAdmin || !isDbLoaded || employees.length === 0) return;
        const invalidFines = extraFines.filter(fine => {
            if (fine.source !== 'purchase_vat_overdue' || !fine.id || !fine.date) return false;
            const fineAt = dayjs(fine.date);
            if (!fineAt.isValid()) return false;
            if (fineAt.isBefore(VAT_FINE_POLICY_EFFECTIVE_AT)) return true;
            const idMatch = String(fine.id).match(/^vat-overdue-(\d+)(?:-stage-(\d+))?/);
            if (!idMatch) return false;
            const purchase = vatPurchaseById.get(Number(idMatch[1]));
            if (!purchase) return false;
            if (isVatFineOutsideSchedule(fine)) return true;
            return isCompanyVatComplete(purchase, fineAt);
        });
        const invalidFineIds = new Set(invalidFines.map(fine => fine.id).filter(Boolean));
        if (invalidFineIds.size === 0) return;

        const nextFines = extraFines.filter(fine => !invalidFineIds.has(fine.id));
        const now = new Date().toLocaleString('vi-VN');
        const actor = fineAuditActorRef.current;
        const correctionLogs: FineAuditLog[] = invalidFines.map(fine => ({
            id: `flog-vat-correction-${fine.id}-${Date.now()}`,
            action: 'delete',
            timestamp: now,
            changedBy: actor.username,
            changedByName: actor.displayName,
            before: fine,
            note: 'Hệ thống gỡ khoản phạt VAT sai: không tính Chủ nhật trong 5 ngày chờ và chỉ xét công ty thực sự có hàng trong phiếu.',
        }));
        const nextAuditLog = [...fineAuditLog, ...correctionLogs];
        setExtraFines(nextFines);
        setFineAuditLog(nextAuditLog);
        void persistAttendanceSnapshotNow({ extraFines: nextFines, fineAuditLog: nextAuditLog });
    }, [isAdmin, isDbLoaded, employees.length, extraFines, fineAuditLog, vatPurchaseById, isVatFineOutsideSchedule, persistAttendanceSnapshotNow]);

    // VAT fines are historical events. Once an overdue row has appeared in
    // payroll, persist it as an ordinary fine; uploading the invoice later
    // must not erase the already-recorded deduction.
    useEffect(() => {
        if (!isAdmin || !isDbLoaded || employees.length === 0 || autoVatOverdueFines.length === 0) return;
        if (extraFines.some(isVatFineOutsideSchedule)) return;
        const existingIds = new Set(extraFines
            .filter(fine => fine.source === 'purchase_vat_overdue' && (!fine.date || !dayjs(fine.date).isBefore(VAT_FINE_POLICY_EFFECTIVE_AT)))
            .map(fine => fine.id)
            .filter(Boolean));
        const deletedIds = new Set(getDeletedFineKeys(fineAuditLog));
        const missing = autoVatOverdueFines.filter(fine => fine.id && !existingIds.has(fine.id) && !deletedIds.has(fine.id));
        if (missing.length === 0) return;

        const now = new Date().toLocaleString('vi-VN');
        const actor = fineAuditActorRef.current;
        const auditEntries: FineAuditLog[] = missing.map(fine => ({
            id: `flog-vat-${fine.id}`,
            action: 'create',
            timestamp: now,
            changedBy: actor.username,
            changedByName: actor.displayName,
            after: fine,
            note: `Tự động ghi nhận phạt trễ HĐ VAT: ${fine.detail}`,
        }));
        const nextFines = [...extraFines, ...missing];
        const nextAuditLog = [...fineAuditLog, ...auditEntries];
        setExtraFines(nextFines);
        setFineAuditLog(nextAuditLog);
        void persistAttendanceSnapshotNow({ extraFines: nextFines, fineAuditLog: nextAuditLog });
    }, [isAdmin, isDbLoaded, employees.length, autoVatOverdueFines, extraFines, fineAuditLog, isVatFineOutsideSchedule, persistAttendanceSnapshotNow]);

    const autoReturnOverdueFines = useMemo(() => {
        return returnOverdueTracking.flatMap((record) => {
            const status = normalizeAttendanceText(record.status || '');
            if (['completed', 'complete', 'hoan thanh'].includes(status)) return [];

            const returnAt = dayjs(record.complaintDate || record.returnDate);
            if (!returnAt.isValid()) return [];
            const fineStage = getReturnFineStage(returnAt);
            if (fineStage === 0) return [];

            const employee = employees.find(emp =>
                normalizeAttendanceText(emp.username) === normalizeAttendanceText(RETURN_OVERDUE_RESPONSIBLE_USERNAME)
            );
            if (!employee) return [];
            const account = systemUsers.find((item: any) => normalizeAttendanceText(item?.username) === normalizeAttendanceText(employee.username));
            const resignationDate = account?.employmentStatus === 'resigned' && account.resignationDate ? dayjs(account.resignationDate) : null;
            const complaintCode = record.complaintCode || record.returnCode || `#${record.id}`;

            return Array.from({ length: fineStage }, (_, index) => {
                const stage = index + 1;
                const penaltyDate = getReturnFineDate(returnAt, stage);
                return {
                    id: getReturnFineId(record.id, returnAt, stage),
                    empId: employee.id,
                    type: 'Trả hàng quá hạn',
                    detail: `Phiếu ${complaintCode}${record.orderNumber ? ` - đơn ${record.orderNumber}` : ''} quá 10 ngày chưa Hoàn thành - phạt lần ${stage}`,
                    amount: getReturnFineAmount(stage),
                    date: penaltyDate.toISOString(),
                    source: 'returns_overdue' as any,
                };
            }).filter(fine => inOverviewRange(fine.date)
                && (!resignationDate || !resignationDate.isValid() || dayjs(fine.date).isBefore(resignationDate, 'day')));
        });
    }, [employees, returnOverdueTracking, overviewDateRange, systemUsers]);

    // Reconcile persisted return fines with the working-day schedule. This
    // removes rows previously created on Sundays/holidays and gives corrected
    // rows a new ID so they can be created on the next chargeable day.
    useEffect(() => {
        if (!isAdmin || !isDbLoaded || employees.length === 0) return;
        const returnById = new Map(returnOverdueTracking.map(record => [Number(record.id), record]));
        const invalidFines = extraFines.filter(fine => {
            if (fine.source !== 'returns_overdue' || !fine.id || !fine.date) return false;
            const idMatch = String(fine.id).match(/^return-overdue-(\d+)-stage-(\d+)/);
            if (!idMatch) return false;
            const record = returnById.get(Number(idMatch[1]));
            const returnAt = dayjs(record?.complaintDate || record?.returnDate);
            const fineAt = dayjs(fine.date);
            if (!returnAt.isValid() || !fineAt.isValid()) return false;
            return !String(fine.id).includes('-day10-')
                || !fineAt.isSame(getReturnFineDate(returnAt, Number(idMatch[2])), 'day');
        });
        const invalidIds = new Set(invalidFines.map(fine => fine.id).filter(Boolean));
        const retainedFines = extraFines.filter(fine => !invalidIds.has(fine.id));
        const existingIds = new Set(retainedFines
            .filter(fine => fine.source === 'returns_overdue')
            .map(fine => fine.id)
            .filter(Boolean));
        const deletedIds = new Set(getDeletedFineKeys(fineAuditLog));
        const missing = autoReturnOverdueFines.filter(fine => fine.id && !existingIds.has(fine.id) && !deletedIds.has(fine.id));
        if (invalidFines.length === 0 && missing.length === 0) return;

        const now = new Date().toLocaleString('vi-VN');
        const actor = fineAuditActorRef.current;
        const correctionEntries: FineAuditLog[] = invalidFines.map((fine, index) => ({
            id: `flog-return-overdue-correction-${fine.id}-${Date.now()}-${index}`,
            action: 'delete',
            timestamp: now,
            changedBy: actor.username,
            changedByName: actor.displayName,
            before: fine,
            note: 'Hệ thống gỡ khoản phạt Trả hàng theo hạn cũ; chính sách mới chỉ phạt sau 10 ngày và không tính Chủ nhật/ngày lễ.',
        }));
        const auditEntries: FineAuditLog[] = missing.map(fine => ({
            id: `flog-return-overdue-${fine.id}`,
            action: 'create',
            timestamp: now,
            changedBy: actor.username,
            changedByName: actor.displayName,
            after: fine,
            note: `Tự động ghi nhận phạt Trả hàng quá hạn: ${fine.detail}`,
        }));
        const nextFines = [...retainedFines, ...missing];
        const nextAuditLog = [...fineAuditLog, ...correctionEntries, ...auditEntries];
        setExtraFines(nextFines);
        setFineAuditLog(nextAuditLog);
        void persistAttendanceSnapshotNow({ extraFines: nextFines, fineAuditLog: nextAuditLog });
    }, [isAdmin, isDbLoaded, employees.length, autoReturnOverdueFines, extraFines, fineAuditLog, returnOverdueTracking, persistAttendanceSnapshotNow]);

    const autoRefundOverdueFines = useMemo(() => {
        return refundOverdueTracking.flatMap((record) => {
            const status = normalizeAttendanceText(record.status || '');
            if (['completed', 'complete', 'hoan thanh', 'received', 'da nhan', 'lost', 'mat hang', 'cancelled', 'canceled'].includes(status)) return [];

            const refundAt = dayjs(record.refundDate);
            if (!refundAt.isValid()) return [];
            const fineStage = getRefundFineStage(refundAt);
            if (fineStage === 0) return [];

            const employee = employees.find(emp =>
                normalizeAttendanceText(emp.username) === normalizeAttendanceText(REFUND_OVERDUE_RESPONSIBLE_USERNAME)
            );
            if (!employee) return [];
            const account = systemUsers.find((item: any) => normalizeAttendanceText(item?.username) === normalizeAttendanceText(employee.username));
            const resignationDate = account?.employmentStatus === 'resigned' && account.resignationDate ? dayjs(account.resignationDate) : null;
            const refundCode = record.refundCode || record.orderNumber || `#${record.id}`;
            const orderSuffix = record.orderNumber && record.orderNumber !== refundCode
                ? ` - đơn ${record.orderNumber}`
                : '';

            return Array.from({ length: fineStage }, (_, index) => {
                const stage = index + 1;
                const penaltyDate = getRefundFineDate(refundAt, stage);
                return {
                    id: getRefundFineId(record.id, refundAt, stage),
                    empId: employee.id,
                    type: 'Hàng hoàn quá hạn',
                    detail: `Phiếu ${refundCode}${orderSuffix} quá 7 ngày chưa nhận hàng - phạt lần ${stage}`,
                    amount: getReturnFineAmount(stage),
                    date: penaltyDate.toISOString(),
                    source: 'refunds_overdue' as any,
                };
            }).filter(fine => inOverviewRange(fine.date)
                && (!resignationDate || !resignationDate.isValid() || dayjs(fine.date).isBefore(resignationDate, 'day')));
        });
    }, [employees, refundOverdueTracking, overviewDateRange, systemUsers]);

    // Persist each chargeable day as a historical deduction. Completing or
    // receiving the parcel stops future stages without erasing prior fines.
    useEffect(() => {
        if (!isAdmin || !isDbLoaded || employees.length === 0 || autoRefundOverdueFines.length === 0) return;
        const existingIds = new Set(extraFines
            .filter(fine => fine.source === 'refunds_overdue')
            .map(fine => fine.id)
            .filter(Boolean));
        const deletedIds = new Set(getDeletedFineKeys(fineAuditLog));
        const missing = autoRefundOverdueFines.filter(fine => fine.id && !existingIds.has(fine.id) && !deletedIds.has(fine.id));
        if (missing.length === 0) return;

        const now = new Date().toLocaleString('vi-VN');
        const actor = fineAuditActorRef.current;
        const auditEntries: FineAuditLog[] = missing.map(fine => ({
            id: `flog-refund-overdue-${fine.id}`,
            action: 'create',
            timestamp: now,
            changedBy: actor.username,
            changedByName: actor.displayName,
            after: fine,
            note: `Tự động ghi nhận phạt Hàng hoàn quá hạn: ${fine.detail}`,
        }));
        const nextFines = [...extraFines, ...missing];
        const nextAuditLog = [...fineAuditLog, ...auditEntries];
        setExtraFines(nextFines);
        setFineAuditLog(nextAuditLog);
        void persistAttendanceSnapshotNow({ extraFines: nextFines, fineAuditLog: nextAuditLog });
    }, [isAdmin, isDbLoaded, employees.length, autoRefundOverdueFines, extraFines, fineAuditLog, persistAttendanceSnapshotNow]);

    const autoDeadlineOverdueFines = useMemo(() => {
        const officialEmployees = employees.filter(emp => emp.type === 'Official');

        return dailyTaskTracking.flatMap((task: any) => {
            if (normalizeAttendanceText(task?.title).includes('tach kien 5d unicare')) return [];
            if (!task || task.type !== 'assignment' || !['pending', 'in_progress'].includes(task.status)) return [];
            if (!task.assignee || !task.dueDate) return [];
            try {
                const attachments = typeof task.attachments === 'string' ? JSON.parse(task.attachments) : (task.attachments || {});
                if (attachments?.evidence?.required) return [];
            } catch {
                // Malformed legacy metadata falls back to the deadline policy.
            }

            const deadline = dayjs(task.dueDate);
            if (!deadline.isValid()) return [];
            if (!deadline.isBefore(dayjs())) return [];
            if (!inOverviewRange(deadline.toISOString())) return [];

            const responsibleEmployees = getAssignmentDeadlineRecipients(task)
                .map(recipient => officialEmployees.find(emp => matchTaskAssigneeToEmployee(recipient, emp)))
                .filter((employee): employee is Employee => Boolean(employee))
                .filter(employee => !systemUsers.some((account: any) =>
                    account?.employmentStatus === 'resigned'
                    && (normalizeAttendanceText(account.username) === normalizeAttendanceText(employee.username)
                        || normalizeAttendanceText(account.fullName) === normalizeAttendanceText(employee.name))
                ));
            if (responsibleEmployees.length === 0) return [];

            const totalFine = getAssignmentDeadlineFineAmount(task);
            const baseFine = Math.floor(totalFine / responsibleEmployees.length);
            const remainder = totalFine % responsibleEmployees.length;
            return responsibleEmployees.map((employee, index) => ({
                empId: employee.id,
                type: 'Trễ deadline công việc',
                detail: `${task.title || 'Công việc bàn giao'} quá deadline (chia ${responsibleEmployees.length} người)`,
                amount: baseFine + (index < remainder ? 1 : 0),
                date: deadline.toISOString(),
                source: 'daily_task_overdue' as any,
            }));
        });
    }, [employees, dailyTaskTracking, overviewDateRange, systemUsers]);

    const autoEvidenceOverdueFines = useMemo(() => {
        const officialEmployees = employees.filter(emp => emp.type === 'Official');
        return evidencePenaltyRecords.flatMap((penalty: any) => {
            if (normalizeAttendanceText(`${penalty?.taskTitle || ''} ${penalty?.detail || ''}`).includes('tach kien 5d unicare')) return [];
            const penaltyAt = dayjs(penalty.penaltyAt);
            if (!penaltyAt.isValid() || !inOverviewRange(penaltyAt.toISOString())) return [];
            // assignee of a fixed task is the username selected from Settings > Administration.
            // Resolve that account first, then map its full name to the attendance employee record.
            const taskUsername = normalizeAttendanceText(penalty.assignee);
            const account = systemUsers.find((item: any) =>
                normalizeAttendanceText(item?.username) === taskUsername
            );
            const employee = officialEmployees.find(emp =>
                // Rejection records store the assignee as either their login
                // or their display name. Resolve both forms before omitting a
                // valid system fine from the Attendance > Phạt sheet.
                matchTaskAssigneeToEmployee(penalty.assignee, emp)
                || (account && matchTaskAssigneeToEmployee(account.fullName, emp))
            );
            if (!employee || isExcusedDailyWorkFine({ ...penalty, empId: employee.id }, { employees, leaveRecords })) return [];
            if (account?.employmentStatus === 'resigned'
                && account.resignationDate
                && !penaltyAt.isBefore(dayjs(account.resignationDate), 'day')) return [];
            return [{
                id: penalty.id,
                empId: employee.id,
                type: penalty.type || 'Không nộp bằng chứng đúng hạn',
                detail: penalty.detail || 'Quá hạn nộp bằng chứng',
                amount: Number(penalty.amount) || 0,
                date: penaltyAt.toISOString(),
                source: (penalty.source || 'daily_task_evidence_overdue') as any,
                dueAt: penalty.dueAt,
                workDate: dailyFineWorkDate(penalty),
                taskType: penalty.taskType,
                taskId: penalty.taskId,
                taskCode: penalty.taskCode,
                taskTitle: penalty.taskTitle,
                cycle: Number(penalty.cycle) || undefined,
                multiplier: Number(penalty.multiplier) || undefined,
                rejectionReason: penalty.rejectionReason,
            }];
        });
    }, [employees, leaveRecords, evidencePenaltyRecords, overviewDateRange, systemUsers]);

    const autoStockCheckMissingFines = useMemo(() => {
        if (!STOCK_CHECK_MISSING_FINE_ENABLED) return [] as FineRecord[];
        const endLimit = dayjs().subtract(1, 'day').endOf('day');
        const rangeStart = overviewDateRange[0].startOf('day');
        const rangeEnd = overviewDateRange[1].isBefore(endLimit)
            ? overviewDateRange[1].endOf('day')
            : endLimit;

        if (!isAdmin || rangeEnd.isBefore(rangeStart, 'day')) return [] as FineRecord[];

        const fines: FineRecord[] = [];
        for (let date = rangeStart; date.isBefore(rangeEnd) || date.isSame(rangeEnd, 'day'); date = date.add(1, 'day')) {
            if (!isPastStockCheckWorkingDay(date)) continue;

            const dateKey = date.format('YYYY-MM-DD');
            const isSaturdayFullCheck = date.day() === 6;
            if (isSaturdayFullCheck) {
                const weekendSession = stockCheckSessions.find((s: any) =>
                    s.date === dateKey && s.type === 'full'
                );
                const completedWeekendCheck = Boolean(
                    weekendSession?.status === 'completed' && weekendSession?.completedAt
                );
                if (completedWeekendCheck) continue;

                // Saturday's full-warehouse count is a shared obligation. If
                // it is missing, split the same fine across every active
                // official employee instead of blaming the rotated assignee.
                employees
                    .filter(emp => emp.type === 'Official')
                    .filter(emp => !isApprovedDayOff({ employees, leaveRecords }, { empId: emp.id }, dateKey))
                    .filter(emp => !systemUsers.some((account: any) =>
                        account?.employmentStatus === 'resigned'
                        && (normalizeAttendanceText(account.username) === normalizeAttendanceText(emp.username)
                            || normalizeAttendanceText(account.fullName) === normalizeAttendanceText(emp.name))
                    ))
                    .forEach(employee => fines.push({
                        empId: employee.id,
                        type: 'Thiếu kiểm hàng toàn bộ cuối tuần',
                        detail: `Không kiểm toàn bộ kho thứ 7 ${date.format('DD/MM/YYYY')}`,
                        amount: getStockCheckFineAmount(dateKey),
                        date: date.hour(20).minute(0).second(0).millisecond(0).toISOString(),
                        source: 'stock_check_missing' as any,
                    }));
                continue;
            }

            // A daily session is exempt when it is submitted, or when every SKU
            // assigned for that day was already balanced in a full-stock check.
            const dailySession = stockCheckSessions.find((s: any) =>
                s.date === dateKey && s.type !== 'full'
            );
            const hasCompletedDailyCheck = Boolean(
                dailySession?.status === 'completed' && dailySession?.completedAt
            );
            const dailyItems = Array.isArray(dailySession?.items) ? dailySession.items : [];
            const fullSessionItems = stockCheckSessions
                .filter((s: any) => s.date === dateKey && s.type === 'full')
                .flatMap((s: any) => Array.isArray(s.items) ? s.items : []);
            const dailyCoveredByFullCheck = dailyItems.length > 0
                && dailyItems.every((dailyItem: any) => fullSessionItems.some((fullItem: any) =>
                    String(fullItem?.sku) === String(dailyItem?.sku) && fullItem?.balanced === true
                ));
            if (hasCompletedDailyCheck || dailyCoveredByFullCheck) continue;

            const session = dailySession;

            let assignee: typeof employees[number] | undefined;
            if (session) {
                // Session tồn tại nhưng chưa hoàn thành → phạt người được giao
                assignee = employees.find(emp => matchTaskAssigneeToEmployee(session.assignedTo, emp));
            } else {
                // Không có session → tính ngược rotation để xác định ai đáng lẽ phải kiểm
                const rotationUsernames = [...new Set(
                    (stockCheckSessions as any[])
                        .filter(s => s.type !== 'full' && s.assignedTo)
                        .map(s => (s.assignedTo as string).toLowerCase())
                )].sort((a, b) => a.localeCompare(b, 'vi'));
                if (!rotationUsernames.length) continue;

                const previousSession = (stockCheckSessions as any[])
                    .filter(s => dayjs(s.date).isBefore(date, 'day') && s.type !== 'full' && s.assignedTo)
                    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

                const expectedUsername = previousSession
                    ? rotationUsernames[(rotationUsernames.indexOf(previousSession.assignedTo.toLowerCase()) + 1) % rotationUsernames.length]
                    : rotationUsernames[0];

                assignee = employees.find(emp => matchTaskAssigneeToEmployee(expectedUsername, emp));
            }
            if (!assignee) continue;
            if (isApprovedDayOff({ employees, leaveRecords }, { empId: assignee.id }, dateKey)) continue;

            fines.push({
                empId: assignee.id,
                type: 'Thiếu kiểm hàng ngày',
                detail: `Không kiểm hàng ngày ${date.format('DD/MM/YYYY')}`,
                amount: getStockCheckFineAmount(dateKey),
                date: date.hour(20).minute(0).second(0).millisecond(0).toISOString(),
                source: 'stock_check_missing' as any,
            });
        }

        return fines;
    }, [employees, leaveRecords, systemUsers, isAdmin, stockCheckSessions, stockBalanceRecords, overviewDateRange]);

    const applyFineOverride = useCallback((fine: FineRecord): FineRecord => {
        const override = fineOverrides[getFineOverrideKey(fine)];
        return override ? { ...fine, ...override, source: fine.source } : fine;
    }, [fineOverrides]);

    const allFines = useMemo(
        () => {
            const deletedFineKeys = getDeletedFineKeys(fineAuditLog);
            const persistedVatIds = new Set(extraFines
                .filter(fine => fine.source === 'purchase_vat_overdue' && (!fine.date || !dayjs(fine.date).isBefore(VAT_FINE_POLICY_EFFECTIVE_AT)))
                .map(fine => fine.id)
                .filter(Boolean));
            const persistedReturnIds = new Set(extraFines
                .filter(fine => fine.source === 'returns_overdue')
                .map(fine => fine.id)
                .filter(Boolean));
            const persistedRefundIds = new Set(extraFines
                .filter(fine => fine.source === 'refunds_overdue')
                .map(fine => fine.id)
                .filter(Boolean));
            const rows = [...finesData, ...extraFines, ...autoVatOverdueFines.filter(fine => !fine.id || !persistedVatIds.has(fine.id)), ...autoReturnOverdueFines.filter(fine => !fine.id || !persistedReturnIds.has(fine.id)), ...autoRefundOverdueFines.filter(fine => !fine.id || !persistedRefundIds.has(fine.id)), ...autoDeadlineOverdueFines, ...autoEvidenceOverdueFines, ...autoStockCheckMissingFines]
                .map(applyFineOverride)
                .filter(f => !isTemporarilyExcludedFine(f))
                .filter(f => !isExcusedDailyWorkFine(f, { employees, leaveRecords }))
                .filter(f => !isVatFineOutsideSchedule(f))
                .filter(f => !getFineRecordKeys(f).some(key => deletedFineKeys.has(key)))
                // Auto VAT fines made before the approved rollout are invalid;
                // preserve their audit data but do not show/deduct them.
                .filter(f => f.source !== 'purchase_vat_overdue' || !f.date || !dayjs(f.date).isBefore(VAT_FINE_POLICY_EFFECTIVE_AT))
                // Hide legacy return deductions immediately while the admin
                // reconciliation removes rows created on Sundays/holidays.
                .filter(f => {
                    if (f.source !== 'returns_overdue' || !f.id || !f.date) return true;
                    const idMatch = String(f.id).match(/^return-overdue-(\d+)-stage-(\d+)/);
                    if (!idMatch) return true;
                    const record = returnOverdueTracking.find(item => Number(item.id) === Number(idMatch[1]));
                    const returnAt = dayjs(record?.complaintDate || record?.returnDate);
                    const fineAt = dayjs(f.date);
                    return !returnAt.isValid()
                        || !fineAt.isValid()
                        || (String(f.id).includes('-day10-')
                            && fineAt.isSame(getReturnFineDate(returnAt, Number(idMatch[2])), 'day'));
                })
                .filter(f => !f.disabled);
            const vatRows = new Map<string, FineRecord>();
            const result: FineRecord[] = [];
            rows.forEach(fine => {
                const detailText = String(fine.detail || '');
                const isVatFine = fine.source === 'purchase_vat_overdue'
                    || String(fine.type || '').toLocaleLowerCase('vi-VN').includes('vat')
                    || detailText.toLocaleLowerCase('vi-VN').includes('hđ vat');
                if (!isVatFine) {
                    result.push(fine);
                    return;
                }
                const codeMatch = detailText.match(/(?:pn[-\s]*)?(\d{6}\s*-\s*\d{3})/i);
                const vatCode = codeMatch?.[1]?.replace(/\s+/g, '') || detailText.trim().toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ');
                const stage = fine.source === 'purchase_vat_overdue'
                    ? Number(String(fine.id || '').match(/-stage-(\d+)$/)?.[1] || 1)
                    : 1;
                const key = `${fine.empId}|vat|${vatCode.toLocaleLowerCase('vi-VN')}|${stage}`;
                const existing = vatRows.get(key);
                // A manually duplicated VAT fine may already exist from the
                // previous implementation. Keep the durable system record.
                if (!existing || (fine.source === 'purchase_vat_overdue' && existing.source !== 'purchase_vat_overdue')) vatRows.set(key, fine);
            });
            result.push(...vatRows.values());
            return result;
        },
        [employees, leaveRecords, extraFines, fineAuditLog, returnOverdueTracking, autoVatOverdueFines, autoReturnOverdueFines, autoRefundOverdueFines, autoDeadlineOverdueFines, autoEvidenceOverdueFines, autoStockCheckMissingFines, applyFineOverride, isVatFineOutsideSchedule]
    );

    // Helper: lọc theo overviewDateRange
    function inOverviewRange(dateStr?: string) {
        if (!dateStr) return true; // record cũ không có date → luôn hiện
        const d = dayjs(dateStr);
        return d.isAfter(overviewDateRange[0].startOf('day').subtract(1, 'ms'))
            && d.isBefore(overviewDateRange[1].endOf('day').add(1, 'ms'));
    }

    function inPackingRange(dateStr?: string) {
        if (!dateStr) return true;
        const d = dayjs(dateStr);
        return d.isAfter(packingDateRange[0].startOf('day').subtract(1, 'ms'))
            && d.isBefore(packingDateRange[1].endOf('day').add(1, 'ms'));
    }

    const employmentEndDates = useMemo(() => Object.fromEntries(
        systemUsers
            .filter((item: any) => item?.employmentStatus === 'resigned' && item?.resignationDate)
            .map((item: any) => [normalizeAttendanceText(item.username), String(item.resignationDate)])
    ), [systemUsers]);
    const hiddenEmployeeKeys = useMemo(() => new Set(
        systemUsers
            .filter((item: any) => item?.archived || item?.employmentStatus === 'resigned')
            .flatMap((item: any) => [
                normalizeAttendanceText(item.username),
                normalizeAttendanceText(item.fullName),
                item.id != null ? `id:${Number(item.id)}` : '',
            ])
            .filter(Boolean)
    ), [systemUsers]);

    // August 2026 policy: keep history intact, but deduct only late-arrival fines.
    const liveOverviewFines = useMemo(() => {
        const waived = (fine: FineRecord) => fineWaivers.filter(isActiveFineWaiver).some(item =>
            (fine.id && item?.fine?.id === fine.id)
            || (fine.attendanceLogId && item?.fine?.attendanceLogId === fine.attendanceLogId)
            || getFineContentKey(item?.fine) === getFineContentKey(fine)
        );
        return allFines
            .filter(f => inOverviewRange(finePeriodDate(f)) && !isAugust2026WaivedFine(f))
            .map(f => waived(f) ? { ...f, amount: 0 } : f);
    }, [allFines, fineWaivers, overviewDateRange]);
    const liveOverviewBonuses = useMemo(() => extraBonuses.filter(b => inOverviewRange(b.date)), [extraBonuses, overviewDateRange]);
    const liveOverviewPackingLogs = useMemo(() => packingOrderLogsData.filter(o => inOverviewRange(o.timestamp)), [packingOrderLogsData, overviewDateRange]);
    const livePackingLogs = useMemo(() => activeTab === 'packaging'
        ? packingOrderLogsData.filter(o => inPackingRange(o.timestamp))
        : [], [activeTab, packingOrderLogsData, packingDateRange]);
    const packingComparisonRange = useMemo(() => getPackingComparisonRange(packingDateRange), [packingDateRange, packingRewardNow]);
    const livePackingTrendLogs = useMemo(() => packingOrderLogsData.filter(order => {
        if (activeTab !== 'packaging') return false;
        const timestamp = dayjs(order.timestamp);
        return timestamp.isAfter(packingComparisonRange[0].startOf('day').subtract(1, 'ms'))
            && timestamp.isBefore(packingComparisonRange[1].endOf('day').add(1, 'ms'));
    }), [activeTab, packingOrderLogsData, packingComparisonRange]);
    const liveWeeklyPackingResults = useMemo(
        () => buildPackingWeeklyResults(packingOrderLogsData, employees, packingRewardNow, employmentEndDates),
        [packingOrderLogsData, employees, packingRewardNow, employmentEndDates]
    );
    const packingWeeklyResults = useMemo(
        () => activeTab === 'packaging' ? buildPackingWeeklyResults(livePackingLogs, employees, packingRewardNow, employmentEndDates) : [],
        [activeTab, livePackingLogs, employees, packingRewardNow, employmentEndDates]
    );
    const liveOverviewWeeklyBonuses = useMemo(() => liveWeeklyPackingResults
        .map(result => packingWeeklyResultToBonus(result, employmentEndDates))
        .filter((bonus): bonus is BonusRecord => Boolean(bonus) && inOverviewRange(bonus.date)),
    [liveWeeklyPackingResults, overviewDateRange, employmentEndDates]);
    const liveOverviewAttendanceBonuses = useMemo(() => attendanceRewardSummaries
        .filter(summary => summary.periodKey === attendanceRewardPeriodKey && summary.monthly.qualified && summary.monthly.rewardAmount > 0)
        .filter(summary => !hiddenEmployeeKeys.has(`id:${Number(summary.employeeId)}`))
        .map(summary => ({
            id: `auto-attendance-month-${summary.employeeId}-${summary.periodKey}`,
            empId: summary.employeeId,
            type: 'Thưởng chuyên cần tháng',
            detail: `Đúng giờ ${summary.monthly.onTimeDays}/${summary.monthly.targetDays} ngày trong tháng ${summary.periodKey}`,
            amount: summary.monthly.rewardAmount,
            date: `${summary.monthly.qualifiedAt || `${summary.periodKey}-01`}T23:59:59+07:00`,
            createdBy: 'system',
            createdByName: 'Hệ thống chấm công',
        } satisfies BonusRecord)),
    [attendanceRewardPeriodKey, attendanceRewardSummaries, hiddenEmployeeKeys]);
    const liveOverviewBonusesWithWeekly = useMemo(() => {
        const manualIds = new Set(liveOverviewBonuses.map(bonus => bonus.id));
        const weekly = liveOverviewWeeklyBonuses.filter(bonus => !manualIds.has(bonus.id));
        const allIds = new Set([...manualIds, ...weekly.map(bonus => bonus.id)]);
        const attendance = liveOverviewAttendanceBonuses.filter(bonus => !allIds.has(bonus.id));
        return [...liveOverviewBonuses, ...weekly, ...attendance];
    }, [liveOverviewAttendanceBonuses, liveOverviewBonuses, liveOverviewWeeklyBonuses]);

    const currentLockedPeriod = selectedLockedPeriod;
    useEffect(() => {
        if (!isDbLoaded || !currentLockedPeriod) return;
        const requestKey = buildLockedPayrollSnapshotKey(currentLockedPeriod.start, currentLockedPeriod.end);
        const lockIdentity = getLockedPeriodIdentity(currentLockedPeriod);
        if (currentLockedPeriod.payrollSnapshot) {
            lockedPayrollSnapshotCache.set(requestKey, {
                lockIdentity,
                snapshot: currentLockedPeriod.payrollSnapshot,
            });
            return;
        }
        const cached = lockedPayrollSnapshotCache.get(requestKey);
        if (cached?.lockIdentity === lockIdentity && cached.snapshot) {
            setLockedPeriods(current => current.map(item => (
                item.start === currentLockedPeriod.start && item.end === currentLockedPeriod.end
                    ? { ...item, payrollSnapshot: cached.snapshot }
                    : item
            )));
            return;
        }
        const api = (window as any).electronAPI;
        if (!api?.attendance?.getLockedPeriodSnapshot) return;
        if (lockedSnapshotRequestsRef.current.has(requestKey)) return;
        lockedSnapshotRequestsRef.current.add(requestKey);
        let cancelled = false;
        setLockedSnapshotError('');
        void api.attendance.getLockedPeriodSnapshot({
            start: currentLockedPeriod.start,
            end: currentLockedPeriod.end,
        }).then((result: any) => {
            if (cancelled) return;
            const period = result?.data as LockedPeriod | undefined;
            if (!result?.success || !period?.payrollSnapshot) {
                throw new Error(result?.error || 'Kỳ đã khóa chưa có snapshot lương an toàn.');
            }
            lockedPayrollSnapshotCache.set(requestKey, {
                lockIdentity,
                snapshot: period.payrollSnapshot,
            });
            setLockedPeriods(current => current.map(item => (
                item.start === currentLockedPeriod.start && item.end === currentLockedPeriod.end
                    ? { ...item, payrollSnapshot: period.payrollSnapshot }
                    : item
            )));
        }).catch((error: any) => {
            if (!cancelled) setLockedSnapshotError(error?.message || String(error));
        }).finally(() => {
            lockedSnapshotRequestsRef.current.delete(requestKey);
        });
        return () => { cancelled = true; };
    }, [currentLockedPeriod, isDbLoaded]);
    const lockedPayrollSnapshot = currentLockedPeriod?.payrollSnapshot;
    const lockedSalesBonusSummary = lockedPayrollSnapshot?.sourceSummary?.salesBonusSummary as SalesBonusSummary | undefined;
    const activeSalesBonusSummary = currentLockedPeriod
        ? (lockedSalesBonusSummary || EMPTY_SALES_BONUS_SUMMARY)
        : salesBonusReadyKey === `${overviewDateRange[0].startOf('day').valueOf()}-${overviewDateRange[1].endOf('day').valueOf()}`
            ? salesBonusSummary
            : EMPTY_SALES_BONUS_SUMMARY;
    const overviewFines = lockedPayrollSnapshot?.fines || liveOverviewFines;
    const overviewBonuses = lockedPayrollSnapshot?.bonuses || liveOverviewBonusesWithWeekly;
    const overviewPackingLogs = lockedPayrollSnapshot?.packingLogs || liveOverviewPackingLogs;
    const packingDashboardData = useMemo(() => {
        if (activeTab !== 'packaging') {
            return { orderLogs: [], tableRows: [], leaderboard: [], totalOrders: 0, totalUnits: 0, totalIncome: 0 };
        }
        const employeeScores = new Map(employees.map(employee => [employee.id, {
            employee,
            orderCount: 0,
            units: 0,
            income: 0,
            trend: 0,
        }]));
        const matchedEmployeesByPacker = new Map<string, Employee[]>();
        const previousOrderCounts = new Map<number, number>();

        livePackingTrendLogs.forEach(order => {
            const packerKey = String(order.packer || '');
            let matchedEmployees = matchedEmployeesByPacker.get(packerKey);
            if (!matchedEmployees) {
                matchedEmployees = employees.filter(employee => matchPacker(order.packer, employee));
                matchedEmployeesByPacker.set(packerKey, matchedEmployees);
            }
            matchedEmployees.forEach(employee => {
            previousOrderCounts.set(employee.id, (previousOrderCounts.get(employee.id) || 0) + Math.max(1, Number(order.orderCount || 1)));
            });
        });

        livePackingLogs.forEach(order => {
            const packing = calcPackingCommission(order.items, packingCommission, order.timestamp);
            const packerKey = String(order.packer || '');
            let matchedEmployees = matchedEmployeesByPacker.get(packerKey);
            if (!matchedEmployees) {
                matchedEmployees = employees.filter(employee => matchPacker(order.packer, employee));
                matchedEmployeesByPacker.set(packerKey, matchedEmployees);
            }
            matchedEmployees.forEach(employee => {
                const score = employeeScores.get(employee.id);
                if (!score) return;
                score.orderCount += Math.max(1, Number(order.orderCount || 1));
                score.units += packing.units;
                // The packing dashboard is an operational production ledger.
                // Recipient settings affect payroll only; never hide or rewrite
                // the recorded order income used for ranking/reconciliation.
                score.income += packing.income;
            });
        });

        employeeScores.forEach(score => {
            score.trend = score.orderCount - (previousOrderCounts.get(score.employee.id) || 0);
        });

        // Hide former employees only from the standings. Keep their orders
        // and contributions in the historical log and company totals.
        const allScores = [...employeeScores.values()];
        const leaderboard = allScores
            .filter(score => (
                !hiddenEmployeeKeys.has(normalizeAttendanceText(score.employee.username))
                && !hiddenEmployeeKeys.has(normalizeAttendanceText(score.employee.name))
                && !hiddenEmployeeKeys.has(`id:${Number((score.employee as any).userId)}`)
            ))
            .map(score => ({ ...score.employee, ...score }))
            .sort((a, b) => b.orderCount - a.orderCount || b.units - a.units || a.id - b.id);

        return {
            orderLogs: livePackingLogs,
            tableRows: livePackingLogs,
            leaderboard,
            totalOrders: livePackingLogs.length,
            totalUnits: allScores.reduce((sum, entry) => sum + entry.units, 0),
            totalIncome: allScores.reduce((sum, entry) => sum + entry.income, 0),
        };
    }, [activeTab, employees, hiddenEmployeeKeys, packingDateRange, livePackingLogs, livePackingTrendLogs, packingCommission]);
    const overviewWareHousePacking = useMemo(() => {
        let totalUnits = 0;
        overviewPackingLogs.forEach(order => {
            totalUnits += calcPacksFromItems(order.items, order.timestamp);
        });
        return { level1Units: totalUnits, level10Units: 0 };
    }, [overviewPackingLogs]);

    // Kỳ hiện tại có bị khóa không?
    const isCurrentPeriodLocked = Boolean(currentLockedPeriod);
    useEffect(() => {
        setSelectedFineKeys([]);
    }, [overviewDateRange[0].format('YYYY-MM-DD'), overviewDateRange[1].format('YYYY-MM-DD'), fineEmployeeFilter, isAdmin, isCurrentPeriodLocked, activeTab]);
    const overviewAttendanceExpectedKey = `${overviewDateRange[0].year()}-${String(overviewDateRange[0].month() + 1).padStart(2, '0')}`;
    const salesBonusExpectedKey = `${overviewDateRange[0].startOf('day').valueOf()}-${overviewDateRange[1].endOf('day').valueOf()}`;
    const overviewAttendanceLogsReady = overviewAttendanceLogsKey === overviewAttendanceExpectedKey;
    const overviewAttendanceReady = isBackgroundSyncComplete && overviewAttendanceLogsReady;
    const packingExpectedKey = `${getPackingLoadStart(overviewDateRange[0]).valueOf()}-${overviewDateRange[1].endOf('day').valueOf()}`;
    const isPackingDataReady = packingReadyKey === packingExpectedKey
        && packingReadyPolicy === packingPolicyKey
        && !packingLoadError
        && packingCatalogReady;
    const isPayrollDataReady = isCoreSnapshotReady && (isCurrentPeriodLocked
        ? Boolean(lockedPayrollSnapshot)
        : (overviewAttendanceReady && areFineSourcesReady && isPackingDataReady && attendanceRewardReadyKey === attendanceRewardPeriodKey && salesBonusReadyKey === salesBonusExpectedKey));
    useEffect(() => {
        if (activeTab !== 'overview') return;
        console.info('[Attendance:ready]', JSON.stringify({
            elapsedMs: Math.round(performance.now() - payrollLoadStartedAt.current),
            ready: isPayrollDataReady,
            core: isCoreSnapshotReady,
            attendance: overviewAttendanceReady,
            fines: areFineSourcesReady,
            catalog: packingCatalogReady,
            packing: isPackingDataReady,
            rewards: attendanceRewardReadyKey === attendanceRewardPeriodKey,
            sales: salesBonusReadyKey === salesBonusExpectedKey,
        }));
    }, [activeTab, isPayrollDataReady, isCoreSnapshotReady, overviewAttendanceReady, areFineSourcesReady, packingCatalogReady, isPackingDataReady, attendanceRewardReadyKey, attendanceRewardPeriodKey, salesBonusReadyKey, salesBonusExpectedKey]);
    const visibleEmployees = useMemo(() => employees.filter((employee: any) => (
        !hiddenEmployeeKeys.has(normalizeAttendanceText(employee.username))
        && !hiddenEmployeeKeys.has(normalizeAttendanceText(employee.name))
        && !hiddenEmployeeKeys.has(`id:${Number(employee.userId)}`)
    )), [employees, hiddenEmployeeKeys]);
    const activeEmployeesForNewRecords = useMemo(() => employees.filter(emp =>
        !employmentEndDates[normalizeAttendanceText(emp.username)]
    ), [employees, employmentEndDates]);

    const payrollData = useMemo(() => {
        if (lockedPayrollSnapshot?.rows) {
            const lockedPeriodKey = overviewDateRange[0].format('YYYY-MM');
            return lockedPayrollSnapshot.rows.map((row: any) => Array.isArray(row.bonusLines)
                ? { ...row, bonusLines: overlayCurrentDecisions(row.bonusLines, payrollOverrides[`${row.id}_${lockedPeriodKey}`]?.bonusDecisions) }
                : row);
        }
        const startedAt = performance.now();
        // Calculate with the sources already available instead of replacing
        // every money cell with a zero placeholder until the slowest source
        // finishes. `calculatePayroll` already gates attendance deductions
        // with `overviewAttendanceReady`; final salary remains gated in the
        // table by `isPayrollDataReady` until all sources are coherent.
        const rows = calculatePayroll(
            overviewFines, leaveRecords, workSchedules, overviewWareHousePacking, employees, overviewBonuses,
            overviewAttendanceLogs, overviewDateRange[0].month() + 1, overviewDateRange[0].year(), overviewPackingLogs, packingCommission, employmentEndDates, payrollOverrides, overviewAttendanceLogsReady, activeSalesBonusSummary.bonusAmount
        );
        console.info('[Attendance:compute] payroll ms:', Math.round(performance.now() - startedAt));
        return rows;
    }, [lockedPayrollSnapshot, isPayrollDataReady, overviewFines, leaveRecords, workSchedules, overviewWareHousePacking, employees, overviewBonuses, overviewAttendanceLogs, overviewDateRange, overviewPackingLogs, packingCommission, employmentEndDates, payrollOverrides, overviewAttendanceLogsReady, activeSalesBonusSummary.bonusAmount]);
    const canUseCachedPayroll = !isPayrollDataReady && Boolean(cachedPayrollData?.length);
    const isPayrollRowVisible = useCallback((row: any) => (
        !hiddenEmployeeKeys.has(normalizeAttendanceText(row.username))
        && !hiddenEmployeeKeys.has(normalizeAttendanceText(row.name))
        && !hiddenEmployeeKeys.has(`id:${Number(row.userId)}`)
        && !hiddenEmployeeKeys.has(`id:${Number(row.id)}`)
    ), [hiddenEmployeeKeys]);
    const displayPayrollData = useMemo(() => {
        const source = canUseCachedPayroll ? cachedPayrollData! : payrollData;
        return source.filter(isPayrollRowVisible);
    }, [isPayrollRowVisible, cachedPayrollData, canUseCachedPayroll, payrollData]);
    useEffect(() => {
        if (activeTab !== 'overview' || !isPayrollDataReady || !payrollData.length) return;
        const rows = isAdmin ? payrollData : payrollData.filter(row => {
            const username = normalizeAttendanceText(user?.username || currentUser || '');
            const name = normalizeAttendanceText(user?.fullName || '');
            return (username && normalizeAttendanceText(row.username) === username)
                || (name && normalizeAttendanceText(row.name) === name);
        });
        if (rows.length) { writePayrollViewCache(payrollViewCacheKey, rows); setCachedPayrollData(rows); setCachedPayrollSavedAt(Date.now()); }
    }, [activeTab, currentUser, isAdmin, isPayrollDataReady, payrollData, payrollViewCacheKey, user?.fullName, user?.username]);

    function buildPayrollDataFromPackingLogs(
        orderLogs: PackingOrderLog[],
        bonusSummary: SalesBonusSummary = activeSalesBonusSummary,
        overrides = payrollOverrides,
    ) {
        const freshOverviewPackingLogs = orderLogs.filter(o => inOverviewRange(o.timestamp));
        const freshTotalUnits = freshOverviewPackingLogs.reduce((sum, order) => sum + calcPacksFromItems(order.items, order.timestamp), 0);
        const freshWeeklyBonuses = buildPackingWeeklyResults(orderLogs, employees, packingRewardNow, employmentEndDates)
            .map(result => packingWeeklyResultToBonus(result, employmentEndDates))
            .filter((bonus): bonus is BonusRecord => Boolean(bonus) && inOverviewRange(bonus.date));
        const manualBonusIds = new Set(liveOverviewBonusesWithWeekly.map(bonus => bonus.id));
        const freshBonuses = [...liveOverviewBonusesWithWeekly, ...freshWeeklyBonuses.filter(bonus => !manualBonusIds.has(bonus.id))];
        return calculatePayroll(
            overviewFines,
            leaveRecords,
            workSchedules,
            { level1Units: freshTotalUnits, level10Units: 0 },
            employees,
            freshBonuses,
            overviewAttendanceLogs,
            overviewDateRange[0].month() + 1,
            overviewDateRange[0].year(),
            freshOverviewPackingLogs,
            packingCommission,
            employmentEndDates,
            overrides,
            overviewAttendanceReady,
            bonusSummary.bonusAmount
        );
    }

    const canViewAllPayroll = isAdmin;
    const matchesCurrentUserPayrollRow = useCallback((row: { username?: string; name?: string }) => {
        const rowUsername = normalizeAttendanceText(row.username || '');
        const loginUsername = normalizeAttendanceText(user?.username || currentUser || '');
        const loginFullName = normalizeAttendanceText(user?.fullName || '');
        const rowName = normalizeAttendanceText(row.name || '');

        if (isAttendanceUiTest && loginUsername === 'preview-staff') {
            return rowUsername === 'toan';
        }

        return Boolean(
            (rowUsername && loginUsername && rowUsername === loginUsername) ||
            (rowName && loginFullName && rowName === loginFullName)
        );
    }, [currentUser, isAttendanceUiTest, user?.fullName, user?.username]);
    const isCurrentUserPayrollRow = useCallback((row: { username?: string; name?: string }) => {
        return canViewAllPayroll || matchesCurrentUserPayrollRow(row);
    }, [canViewAllPayroll, matchesCurrentUserPayrollRow]);
    const privatePayrollData = useMemo(
        () => displayPayrollData.filter(isCurrentUserPayrollRow),
        [displayPayrollData, isCurrentUserPayrollRow]
    );
    // Each payroll column has a different data dependency. Keeping one global
    // readiness flag here made fast, already-known amounts look like zeros
    // while slower reconciliation sources were still loading.
    const hasLockedPayrollSnapshot = !isCurrentPeriodLocked || Boolean(lockedPayrollSnapshot);
    const isBaseSalaryAmountReady = useCallback((row?: { type?: string }) => (
        isCoreSnapshotReady
        && hasLockedPayrollSnapshot
        && (isCurrentPeriodLocked || row?.type !== 'Seasonal' || overviewAttendanceLogsReady)
    ), [hasLockedPayrollSnapshot, isCoreSnapshotReady, isCurrentPeriodLocked, overviewAttendanceLogsReady]);
    const isPackingAmountReady = isCoreSnapshotReady && hasLockedPayrollSnapshot && (isCurrentPeriodLocked || isPackingDataReady);
    const isBonusAmountReady = isCoreSnapshotReady && hasLockedPayrollSnapshot && (
        isCurrentPeriodLocked || (isPackingDataReady
        &&
        attendanceRewardReadyKey === attendanceRewardPeriodKey
        && salesBonusReadyKey === salesBonusExpectedKey)
    );
    const isFineAmountReady = isCoreSnapshotReady && hasLockedPayrollSnapshot && (
        isCurrentPeriodLocked || areFineSourcesReady
    );
    const isLeaveAmountReady = isCoreSnapshotReady && hasLockedPayrollSnapshot && (
        isCurrentPeriodLocked || overviewAttendanceReady
    );
    // Viewing a payslip is read-only and can use the current row snapshot.
    // Do not make the user wait for every background source; finalization and
    // export actions remain gated by isPayrollDataReady below.
    const canOpenPayslip = isCoreSnapshotReady && hasLockedPayrollSnapshot;
    useEffect(() => {
        if (!canOpenPayslip || bulkSendProgress?.running || !payslipModal) return;
        const updated = payrollData.find(row => isSameEmployeeId(row.id, payslipModal.id));
        if (updated && updated !== payslipModal) setPayslipModal(updated);
    }, [canOpenPayslip, bulkSendProgress?.running, payrollData, payslipModal]);
    const allBaseSalaryReady = privatePayrollData.every(row => isBaseSalaryAmountReady(row));
    useEffect(() => {
        if (!import.meta.env.DEV || activeTab !== 'overview') return;
        console.info('[Attendance:amount-ready]', JSON.stringify({
            base: allBaseSalaryReady,
            packing: isPackingAmountReady,
            bonus: isBonusAmountReady,
            fine: isFineAmountReady,
            leave: isLeaveAmountReady,
            total: isPayrollDataReady,
        }));
    }, [activeTab, allBaseSalaryReady, isBonusAmountReady, isFineAmountReady, isLeaveAmountReady, isPackingAmountReady, isPayrollDataReady]);
    // Keep the amount visible while slower auxiliary sources are still being
    // reconciled. The value is explicitly marked as provisional; actions that
    // require a coherent payroll snapshot remain gated by isPayrollDataReady.
    const renderPayrollAmount = (value: number, ready: boolean, className = 'att-money-final') => (
        (ready || canUseCachedPayroll)
            ? <span className={className}>{fmt(value || 0)}</span>
            : <Tooltip title="Số tạm tính; hệ thống vẫn đang đối soát dữ liệu nền">
                <span className={`${className} att-money-pending`}>
                    {fmt(value || 0)} <SyncOutlined spin aria-label="Đang cập nhật" />
                </span>
            </Tooltip>
    );
    const renderPendingValue = (content: string, ready: boolean, className: string) => (
        <Tooltip title={(ready || canUseCachedPayroll) ? undefined : 'Số tạm tính; hệ thống vẫn đang đối soát dữ liệu nền'}>
            <span className={`${className}${ready || canUseCachedPayroll ? '' : ' att-money-pending'}`}>
                {content} {!ready && !canUseCachedPayroll && <SyncOutlined spin aria-label="Đang cập nhật" />}
            </span>
        </Tooltip>
    );
    const formatDeductionAmount = (value: number) => value > 0 ? `- ${fmtCompactMoney(value)}` : fmtCompactMoney(0);
    const renderFineAmount = (value: number, ready: boolean, className = 'att-money-red') => (
        (ready || canUseCachedPayroll)
            ? <span className={className}>{formatDeductionAmount(value)}</span>
            : <Tooltip title="Phạt tạm tính; hệ thống vẫn đang bổ sung các nguồn tự động">
                <span className={`${className} att-money-pending`}>
                    {formatDeductionAmount(value)} <SyncOutlined spin aria-label="Đang cập nhật" />
                </span>
            </Tooltip>
    );
    const renderOverviewTotalAmount = (value: number, ready: boolean) => (
        ready ? (
            <Tooltip title={fmt(value || 0)}>
                <span className="att-overview-total-money__label">{fmt(value || 0)}</span>
            </Tooltip>
        ) : renderPayrollAmount(value, ready)
    );
    const currentEmployeePayroll = useMemo(
        () => displayPayrollData.find(matchesCurrentUserPayrollRow),
        [displayPayrollData, matchesCurrentUserPayrollRow]
    );

    // Totals cho Overview
    const totals = useMemo(() => {
        let tSal = 0, tPack = 0, tBonus = 0;
        payrollData.forEach(item => {
            tSal += item.finalSalary;
            tPack += item.packIncome;
            tBonus += item.totalBonus;
        });
        const fundBalance = fundTransactions.reduce((acc, t) => t.type === 'in' ? acc + t.amount : acc - t.amount, 0);
        return { tSal, tPack, tBonus, fundBalance };
    }, [payrollData]);

    // Tổng quát và Điểm danh đang dùng cùng kỳ, nên chỉ truy vấn log một lần.
    const fetchMonthLogs = (): Promise<void> => {
        const monthStr = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
        // Month-change and tab-entry effects can fire in the same render.
        // Share their read instead of adding duplicate work to the DB queue.
        if (overviewAttendancePendingRequestRef.current?.month === monthStr) {
            return overviewAttendancePendingRequestRef.current.promise;
        }
        const requestId = ++overviewAttendanceRequestRef.current;
        const startedAt = performance.now();
        const load = async () => {
            setOverviewAttendanceLoading(true);
            setOverviewAttendanceLoadError('');
            console.info('[Attendance:logs:start]', JSON.stringify({ period: monthStr }));
            const api = (window as any).electronAPI;
            if (typeof api?.attendance?.getLogs !== 'function') {
                if (!isAttendanceUiTest) {
                    setOverviewAttendanceLogsKey('');
                    setOverviewAttendanceLoading(false);
                    setOverviewAttendanceLoadError('Không kết nối được dịch vụ chấm công. Vui lòng mở lại ứng dụng.');
                    return;
                }
                const previewLogs = isAttendanceUiTest ? [
                    { id: 1, userId: 1, date: `${monthStr}-07`, timestamp: `${monthStr}-07T07:56:00+07:00`, checkType: 'morning_in', confidence: .98 },
                    { id: 2, userId: 1, date: `${monthStr}-07`, timestamp: `${monthStr}-07T13:33:00+07:00`, checkType: 'afternoon_in', confidence: .98 },
                    { id: 3, userId: 1, date: `${monthStr}-08`, timestamp: `${monthStr}-08T08:04:00+07:00`, checkType: 'morning_in', confidence: .97 },
                    { id: 4, userId: 2, date: `${monthStr}-07`, timestamp: `${monthStr}-07T08:03:00+07:00`, checkType: 'morning_in', confidence: .96 },
                    { id: 5, userId: 2, date: `${monthStr}-07`, timestamp: `${monthStr}-07T13:34:00+07:00`, checkType: 'afternoon_in', confidence: .96 },
                    { id: 6, userId: 2, date: `${monthStr}-08`, timestamp: `${monthStr}-08T08:12:00+07:00`, checkType: 'morning_in', confidence: .95 },
                    { id: 7, userId: 2, date: `${monthStr}-08`, timestamp: `${monthStr}-08T13:34:00+07:00`, checkType: 'afternoon_in', confidence: .95 },
                    { id: 8, userId: 3, date: `${monthStr}-09`, timestamp: `${monthStr}-09T08:03:00+07:00`, checkType: 'morning_in', confidence: .94 },
                ] : [];
                setLiveAttendanceLogs(previewLogs);
                setOverviewAttendanceLogs(previewLogs);
                setOverviewAttendanceLogsKey(monthStr);
                setOverviewAttendanceLoading(false);
                return;
            }

            let lastError = '';
            for (let attempt = 0; attempt < 2; attempt += 1) {
                if (requestId !== overviewAttendanceRequestRef.current) return;
                try {
                    // An IPC/database promise can stall without rejecting. Bound
                    // the wait so the error/retry controls remain usable; do not
                    // turn a timeout into an empty successful attendance history.
                    const res = await awaitPackingRequest<any>(
                        api.attendance.getLogs({ month: monthStr }),
                        `Lịch sử điểm danh tháng ${monthStr}`,
                        15000,
                    );
                    if (!res?.success || !Array.isArray(res.data)) {
                        throw new Error(res?.error || 'Dữ liệu điểm danh trả về không hợp lệ.');
                    }
                    const monthStart = dayjs(`${monthStr}-01`).startOf('day');
                    const yesterday = dayjs().subtract(1, 'day').startOf('day');
                    const monthEnd = monthStart.endOf('month').startOf('day');
                    const elapsedEnd = yesterday.isBefore(monthEnd, 'day') ? yesterday : monthEnd;
                    let hasElapsedWorkday = false;
                    for (let cursor = monthStart; !cursor.isAfter(elapsedEnd, 'day'); cursor = cursor.add(1, 'day')) {
                        if (cursor.day() !== 0 && !isPublicHoliday(cursor)) {
                            hasElapsedWorkday = true;
                            break;
                        }
                    }
                    if (res.data.length === 0 && employees.length > 0 && hasElapsedWorkday) {
                        throw new Error(`Không nhận được bản ghi điểm danh tháng ${monthStr}.`);
                    }
                    if (requestId !== overviewAttendanceRequestRef.current) return;
                    setLiveAttendanceLogs(res.data);
                    setOverviewAttendanceLogs(res.data);
                    setOverviewAttendanceLogsKey(monthStr);
                    setOverviewAttendanceLoadError('');
                    setOverviewAttendanceLoading(false);
                    console.info('[Attendance:logs]', JSON.stringify({ period: monthStr, rows: res.data.length, ms: Math.round(performance.now() - startedAt) }));
                    return;
                } catch (err) {
                    if (requestId !== overviewAttendanceRequestRef.current) return;
                    lastError = err instanceof Error ? err.message : String(err);
                    if (lastError.includes('TIMEOUT')) {
                        lastError = 'Máy chủ chấm công phản hồi quá lâu. Dữ liệu chưa tải được, không phải đã bị xóa. Bấm Tải lại để thử lại.';
                    }
                    if (attempt === 0) await new Promise(resolve => window.setTimeout(resolve, 300));
                }
            }

            if (requestId === overviewAttendanceRequestRef.current) {
                // Không đánh dấu "ready" với mảng rỗng khi IPC lỗi: việc đó từng
                // khiến toàn bộ ngày đã qua bị hiểu nhầm là nghỉ không phép.
                setOverviewAttendanceLogsKey('');
                setOverviewAttendanceLoading(false);
                setOverviewAttendanceLoadError(lastError || 'Không tải được dữ liệu điểm danh.');
                console.error('Lỗi tải logs tháng:', lastError);
            }
        };
        const promise = load().finally(() => {
            if (overviewAttendancePendingRequestRef.current?.promise === promise) {
                overviewAttendancePendingRequestRef.current = null;
            }
        });
        overviewAttendancePendingRequestRef.current = { month: monthStr, promise };
        return promise;
    };

    useEffect(() => {
        // The locked overview is rendered from its payroll snapshot. Delay
        // the attendance-log month read until the user actually opens the
        // detailed attendance tab.
        if (!isDbLoaded || (activeTab !== 'overview' && activeTab !== 'attendance')) return;
        if (isSelectedPeriodLocked && activeTab !== 'attendance') return;
        // Opening Phạt/Đóng gói does not need raw attendance history. Reuse
        // this month's committed rows when moving between overview/details.
        if (!overviewAttendanceLogsReady) void fetchMonthLogs();
    }, [activeTab, isSelectedPeriodLocked, selectedYear, selectedMonth, isDbLoaded]);

    // A failed read must be recoverable by reopening Điểm danh, without
    // requiring a month change or a restart of the whole desktop app.
    useEffect(() => {
        if (activeTab === 'attendance' && isDbLoaded && !overviewAttendanceLogsReady && !overviewAttendanceLoading) {
            void fetchMonthLogs();
        }
    }, [activeTab]);

    const daysInMonth = dayjs(`${selectedYear}-${selectedMonth}-01`).daysInMonth();

    const isAttendanceSessionDue = useCallback((
        date: dayjs.Dayjs,
        session: LeaveSession,
        employeeType?: 'Official' | 'Seasonal',
    ) => {
        const today = dayjs();
        if (date.isBefore(today, 'day')) return true;
        if (date.isAfter(today, 'day')) return false;

        // Resolve the schedule using the local Bangkok calendar date, not the
        // machine timezone's UTC conversion.
        const schedule = getAttendanceScheduleAt(config, getBangkokMidnightIso(date), employeeType);
        const start = session === 'morning' ? schedule.morningStart : schedule.afternoonStart;
        const [hour, minute] = start.split(':').map(Number);
        const threshold = hour * 60 + minute + schedule.graceMinutes;
        const nowMinutes = today.hour() * 60 + today.minute();
        return nowMinutes >= threshold;
    }, [config]);

    // Thay thế array mock thành data mix thật sự
    const liveAttendanceMatrix = useMemo(() => {
        if (activeTab !== 'attendance') return [] as Array<Array<any>>;
        const startedAt = performance.now();
        const scheduleBySlot = new Map(workSchedules.map(schedule => [
            `${schedule.empId}|${schedule.date}|${schedule.session}`,
            schedule,
        ]));
        const offScheduleByDate = new Map(workSchedules
            .filter(schedule => schedule.session === 'off')
            .map(schedule => [`${schedule.empId}|${schedule.date}`, schedule]));
        const leaveBySlot = new Map(leaveRecords.map(leave => [
            `${leave.empId}|${leave.date}|${leave.session}`,
            leave,
        ]));
        const logsByEmployee = new Map<number, any[]>();
        liveAttendanceLogs.forEach(log => {
            const matchedEmployee = findEmployeeForAttendanceLog(log, employees);
            if (!matchedEmployee) return;
            const logDate = dayjs(log.date);
            if (logDate.month() + 1 !== selectedMonth || logDate.year() !== selectedYear) return;
            const rows = logsByEmployee.get(matchedEmployee.id) || [];
            rows.push(log);
            logsByEmployee.set(matchedEmployee.id, rows);
        });

        const matrix = visibleEmployees.map(emp => {
            const monthData = Array.from({ length: daysInMonth }).map((_, i) => {
                const currentDay = dayjs(`${selectedYear}-${selectedMonth}-${i + 1}`, 'YYYY-M-D');
                const dateStr = currentDay.format('YYYY-MM-DD');

                return {
                    am: 0 as 0 | 1 | 2,
                    pm: 0 as 0 | 1 | 2,
                    amTime: '',
                    pmTime: '',
                    amOutTime: '',
                    pmOutTime: '',
                    amLeave: leaveBySlot.get(`${emp.id}|${dateStr}|morning`),
                    pmLeave: leaveBySlot.get(`${emp.id}|${dateStr}|afternoon`),
                    amSchedule: scheduleBySlot.get(`${emp.id}|${dateStr}|morning`) || offScheduleByDate.get(`${emp.id}|${dateStr}`),
                    pmSchedule: scheduleBySlot.get(`${emp.id}|${dateStr}|afternoon`) || offScheduleByDate.get(`${emp.id}|${dateStr}`),
                };
            });

            (logsByEmployee.get(emp.id) || []).forEach(log => {
                const dayIdx = dayjs(log.date).date() - 1;
                if (dayIdx < 0 || dayIdx >= daysInMonth) return;
                const logTime = formatAttendanceTime(log.timestamp);
                if (!logTime) return;
                const [logHour, logMinute] = logTime.split(':').map(Number);
                const logMin = logHour * 60 + logMinute;

                if (log.checkType === 'morning_in') {
                    monthData[dayIdx].amTime = logTime;
                    const schedule = getAttendanceScheduleAt(config, log.timestamp, emp.type);
                    const [hour, minute] = schedule.morningStart.split(':').map(Number);
                    monthData[dayIdx].am = logMin > hour * 60 + minute + schedule.graceMinutes ? 2 : 1;
                } else if (log.checkType === 'morning_out') {
                    monthData[dayIdx].amOutTime = logTime;
                    if (monthData[dayIdx].am === 0) monthData[dayIdx].am = 1;
                }

                if (log.checkType === 'afternoon_in') {
                    monthData[dayIdx].pmTime = logTime;
                    const schedule = getAttendanceScheduleAt(config, log.timestamp, emp.type);
                    const [hour, minute] = schedule.afternoonStart.split(':').map(Number);
                    monthData[dayIdx].pm = logMin > hour * 60 + minute + schedule.graceMinutes ? 2 : 1;
                } else if (log.checkType === 'evening_out') {
                    monthData[dayIdx].pmOutTime = logTime;
                    if (monthData[dayIdx].pm === 0) monthData[dayIdx].pm = 1;
                }
            });

            return monthData;
        });
        console.info('[Attendance:compute] matrix ms:', Math.round(performance.now() - startedAt));
        return matrix;
    }, [activeTab, employees, visibleEmployees, liveAttendanceLogs, daysInMonth, selectedMonth, selectedYear, config, workSchedules, leaveRecords]);

    // Employee attendance stats
    const employeeStats = useMemo(() => {
        if (activeTab !== 'attendance') return [];
        return visibleEmployees.map((emp, idx) => {
            let lateCount = 0, absentCount = 0, shiftCount = 0;
            if (liveAttendanceMatrix[idx]) {
                liveAttendanceMatrix[idx].forEach((d, dayIdx) => {
                    const currentDay = dayjs(`${selectedYear}-${selectedMonth}-${dayIdx + 1}`, 'YYYY-M-D');
                    const isSunday = currentDay.day() === 0;
                    const isHoliday = !!isPublicHoliday(currentDay);
                    if (d.am === 2) lateCount++;
                    if (d.pm === 2) lateCount++;
                    if (!isSunday && !isHoliday) {
                        if (d.am === 0 && isAttendanceSessionDue(currentDay, 'morning', emp.type)) absentCount += 0.5;
                        if (d.pm === 0 && isAttendanceSessionDue(currentDay, 'afternoon', emp.type)) absentCount += 0.5;
                    }
                    if (d.am > 0) shiftCount++;
                    if (d.pm > 0) shiftCount++;
                });
            }
            return { ...emp, lateCount, absentCount, shiftCount };
        });
    }, [activeTab, visibleEmployees, liveAttendanceMatrix, selectedMonth, selectedYear, isAttendanceSessionDue]);

    // Fund totals
    const fundTotals = useMemo(() => {
        let income = 0, expense = 0;
        fundTransactions.forEach(t => {
            if (t.type === 'in') income += t.amount;
            else expense += t.amount;
        });
        return { income, expense, balance: income - expense };
    }, []);

    const tempPackingCommission = useMemo(
        () => normalizePackingCommission(tempConfig.packingCommission),
        [tempConfig.packingCommission]
    );
    const assignedPackingCatalog = useMemo(() => packingCatalog.filter(item =>
        Boolean(tempPackingCommission.skuLevels[normalizePackingSku(item.sku)])
    ), [packingCatalog, tempPackingCommission.skuLevels]);
    const unassignedPackingCatalog = useMemo(() => packingCatalog.filter(item =>
        !tempPackingCommission.skuLevels[normalizePackingSku(item.sku)]
    ), [packingCatalog, tempPackingCommission.skuLevels]);
    const filteredPackingCatalog = useMemo(() => {
        const needle = normalizeAttendanceText(packingSkuSearch);
        const source = packingConfigView === 'assigned' ? assignedPackingCatalog : unassignedPackingCatalog;
        if (!needle) return source;
        return source.filter(item =>
            normalizeAttendanceText(item.productName).includes(needle)
        );
    }, [assignedPackingCatalog, packingConfigView, packingSkuSearch, unassignedPackingCatalog]);

    const getPackingCatalogLevel = (item: PackingCatalogItem): string =>
        tempPackingCommission.skuLevels[normalizePackingSku(item.sku)] || 'easy';

    const updateTempPackingRate = (level: string, value: number | null) => {
        setTempConfig(previous => {
            const current = normalizePackingCommission(previous.packingCommission);
            return {
                ...previous,
                packingCommission: {
                    ...current,
                    rates: { ...current.rates, [level]: Math.max(0, Number(value || 0)) },
                },
            };
        });
    };

    const persistPackingCommission = async (rawCommission: PackingCommissionConfig) => {
        if (!isAdmin) {
            message.error('Chỉ Admin được phép thay đổi hoa hồng đóng gói.');
            return false;
        }
        const commission = normalizePackingCommission(rawCommission);
        const api = (window as any).electronAPI;
        if (!api?.attendance?.updatePackingCommission) {
            message.error('Ứng dụng chưa có API lưu hoa hồng an toàn. Vui lòng khởi động lại ứng dụng.');
            return false;
        }
        setPackingConfigSaving(true);
        try {
            const result = await api.attendance.updatePackingCommission({ commission });
            if (!result?.success || !result.data) {
                throw new Error(result?.error || 'Không lưu được cấu hình hoa hồng.');
            }
            const savedCommission = normalizePackingCommission(result.data);
            const nextConfig = { ...config, packingCommission: savedCommission };
            setConfig(nextConfig);
            setTempConfig(nextConfig);
            if (latestSnapshotRef.current) {
                latestSnapshotRef.current = { ...(latestSnapshotRef.current as Record<string, any>), config: nextConfig };
            }
            if (result.notification?.error) {
                message.warning(result.notification.error);
            }
            return true;
        } catch (error) {
            message.error(error instanceof Error ? error.message : 'Không lưu được cấu hình hoa hồng.');
            return false;
        } finally {
            setPackingConfigSaving(false);
        }
    };

    const assignPackingLevel = async (skus: Array<string | number>, level: string) => {
        if (skus.length === 0) {
            message.info('Hãy chọn ít nhất một sản phẩm.');
            return;
        }
        const current = normalizePackingCommission(tempConfig.packingCommission);
        let rates = current.rates;
        let customLevels = current.customLevels || [];
        let levelKey = level;
        let levelLabel = '';
        if (level === PACKING_CUSTOM_RATE_CHOICE) {
            const rate = Number(pendingPackingCustomRate);
            if (pendingPackingCustomRate === null || !Number.isFinite(rate) || rate <= 0) {
                message.info('Nhập số tiền hoa hồng tùy chỉnh (đ/gói).');
                return;
            }
            // Reuse the level already carrying this exact rate instead of
            // creating one duplicate level per product.
            const existing = customLevels.find(item => isPackingCustomRateLevel(item.key) && item.unit === 'gói' && Number(rates[item.key]) === rate);
            if (existing) {
                levelKey = existing.key;
                levelLabel = existing.label;
            } else {
                levelKey = `${PACKING_CUSTOM_RATE_KEY_PREFIX}${Date.now()}`;
                levelLabel = `Tùy chỉnh ${rate.toLocaleString('vi-VN')}đ`;
                customLevels = [...customLevels, { key: levelKey, label: levelLabel, unit: 'gói' }];
                rates = { ...rates, [levelKey]: rate };
            }
        }
        const skuLevels = { ...current.skuLevels };
        skus.forEach(sku => {
            const key = normalizePackingSku(sku);
            if (key) skuLevels[key] = levelKey;
        });
        const saved = await persistPackingCommission({ ...current, rates, customLevels, skuLevels });
        if (!saved) return;
        setSelectedPackingSkus([]);
        setPackingAssignmentOpen(false);
        message.success(`${packingAssignmentMode === 'change' ? 'Đã đổi' : 'Đã gán'} ${skus.length} sản phẩm sang mức ${levelLabel || getPackingLevelOption(current, levelKey).label}.`);
    };

    const openPackingAssignment = (skus: Array<string | number>, mode: 'assign' | 'change') => {
        if (skus.length === 0) {
            message.info('Hãy chọn ít nhất một sản phẩm.');
            return;
        }
        setSelectedPackingSkus(skus);
        setPackingAssignmentMode(mode);
        const currentLevel = mode === 'change' && skus.length === 1
            ? getPackingCatalogLevel(packingCatalog.find(item => normalizePackingSku(item.sku) === normalizePackingSku(skus[0])) || { sku: '', productName: '', memberSkus: [] })
            : 'easy';
        if (isPackingCustomRateLevel(currentLevel)) {
            setPendingPackingLevel(PACKING_CUSTOM_RATE_CHOICE);
            setPendingPackingCustomRate(Number(tempPackingCommission.rates[currentLevel] || 0) || null);
        } else {
            setPendingPackingLevel(currentLevel);
            setPendingPackingCustomRate(null);
        }
        setPackingAssignmentOpen(true);
    };

    const savePackingRates = async () => {
        const saved = await persistPackingCommission(tempPackingCommission);
        if (saved) {
            setPackingRatesExpanded(false);
            message.success('Đã lưu đơn giá hoa hồng mới.');
        }
    };

    const createCustomPackingLevel = async () => {
        const label = customPackingLevelName.trim();
        const unit = customPackingLevelUnit.trim();
        if (!label || !unit || customPackingLevelRate < 0) {
            message.info('Nhập đầy đủ tên mức, đơn vị và đơn giá.');
            return;
        }
        const current = normalizePackingCommission(tempConfig.packingCommission);
        const key = editingCustomPackingLevelKey || `custom-${Date.now()}`;
        const customLevels = editingCustomPackingLevelKey
            ? (current.customLevels || []).map(level => level.key === key ? { ...level, label, unit } : level)
            : [...(current.customLevels || []), { key, label, unit }];
        const saved = await persistPackingCommission({ ...current, rates: { ...current.rates, [key]: customPackingLevelRate }, customLevels });
        if (!saved) return;
        setPendingPackingLevel(key);
        setCustomPackingLevelOpen(false);
        setEditingCustomPackingLevelKey(null);
        setCustomPackingLevelName('');
        setCustomPackingLevelRate(100);
        setCustomPackingLevelUnit('kiện');
        setPackingRatesExpanded(false);
        message.success(`${editingCustomPackingLevelKey ? 'Đã cập nhật' : 'Đã tạo và lưu'} mức “${label}”.`);
    };

    const editCustomPackingLevel = (level: CustomPackingLevel) => {
        setEditingCustomPackingLevelKey(level.key);
        setCustomPackingLevelName(level.label);
        setCustomPackingLevelRate(Number(tempPackingCommission.rates[level.key] || 0));
        setCustomPackingLevelUnit(level.unit);
        setCustomPackingLevelOpen(true);
    };

    const deleteCustomPackingLevel = (level: CustomPackingLevel) => {
        Modal.confirm({
            title: 'Xóa mức hoa hồng riêng?',
            content: `Các sản phẩm đang dùng mức “${level.label}” sẽ trở về mức Dễ. Lịch sử đơn cũ vẫn giữ nguyên mức đã ghi nhận.`,
            okText: 'Xóa mức', cancelText: 'Hủy', okType: 'danger',
            onOk: async () => {
                const current = normalizePackingCommission(tempConfig.packingCommission);
                const skuLevels = Object.fromEntries(Object.entries(current.skuLevels).filter(([, key]) => key !== level.key));
                const rates = { ...current.rates };
                delete rates[level.key];
                const customLevels = (current.customLevels || []).filter(item => item.key !== level.key);
                const saved = await persistPackingCommission({ ...current, rates, skuLevels, customLevels });
                if (saved) message.success(`Đã xóa mức “${level.label}”.`);
            },
        });
    };

    const unassignPackingProducts = async (skus: Array<string | number>) => {
        if (skus.length === 0) return;
        const current = normalizePackingCommission(tempConfig.packingCommission);
        const skuLevels = { ...current.skuLevels };
        skus.forEach(sku => {
            const key = normalizePackingSku(sku);
            const catalogItem = packingCatalog.find(item => normalizePackingSku(item.sku) === key);
            (catalogItem?.memberSkus || [key]).forEach(memberSku => delete skuLevels[normalizePackingSku(memberSku)]);
        });
        const saved = await persistPackingCommission({ ...current, skuLevels });
        if (!saved) return;
        setSelectedPackingSkus([]);
        message.success(`Đã bỏ gán ${skus.length} sản phẩm.`);
    };

const openConfigModal = () => {
        if (activeTab === 'packaging' && !isAdmin) {
            message.error('Chỉ Admin được phép cấu hình hoa hồng đóng gói.');
            return;
        }
        const packingCommission = normalizePackingCommission(config.packingCommission);
        const hasLegacyFixedSeptemberSchedule = JSON.stringify((packingCommission.saleDates || []).slice().sort()) === JSON.stringify(['2026-09-09', '2026-09-15', '2026-09-25']);
        const saleCommission = {
            ...packingCommission,
            saleEffectiveAt: packingCommission.saleEffectiveAt || dayjs().format('YYYY-MM-DD'),
        };
        if (hasLegacyFixedSeptemberSchedule) {
            saleCommission.saleDates = PACKING_SALE_DATES;
            saleCommission.saleMultiplier = PACKING_SALE_MULTIPLIER;
        }
        setTempConfig({
            ...config,
            packingCommission: saleCommission.saleDates?.length
                ? saleCommission
                : { ...saleCommission, saleDates: PACKING_SALE_DATES, saleMultiplier: PACKING_SALE_MULTIPLIER },
        });
        setPackingSaleDatesInput(formatPackingSaleDates(saleCommission.saleDates?.length ? saleCommission.saleDates : PACKING_SALE_DATES));
        setScheduleEffectiveDate(dayjs().startOf('day'));
        setActiveConfigTab(activeTab === 'packaging' ? 'packing' : isCurrentPeriodLocked ? 'income' : 'rules');
        setSelectedPackingSkus([]);
        setPackingConfigView('unassigned');
        setPackingSkuSearch('');
        setPackingAssignmentOpen(false);
        setPendingPackingLevel('easy');
        setPackingRatesExpanded(false);
        setConfigModalOpen(true);
    };

    const isDateInLockedPeriod = (date: dayjs.Dayjs) => lockedPeriods.some(period =>
        !date.isBefore(dayjs(period.start), 'day') && !date.isAfter(dayjs(period.end), 'day'));
    // New bonuses default to today, or to the last day of an older open period being viewed.
    const defaultBonusDate = () => {
        const today = dayjs();
        return today.isAfter(overviewDateRange[1], 'day') ? overviewDateRange[1].startOf('day') : today;
    };
    // Trả / Tạm giữ / Trừ one payroll bonus line. Saved by its own IPC so the
    // whole attendance document is never rewritten for a single decision.
    const [selectedBonusLines, setSelectedBonusLines] = useState<{ empId: number; keys: string[] }>({ empId: 0, keys: [] });
    const submitBonusDecision = async (empId: number, lineKeys: string[], op: 'pay' | 'hold' | 'deduct' | 'release' | 'forfeit',
        extra: { reason?: string; deadline?: string; lineInfo?: Record<string, { amount: number; label?: string }> } = {}, periodKey = overviewDateRange[0].format('YYYY-MM')) => {
        if (!isAdmin) { message.error('Chỉ Admin được xử lý khoản thưởng.'); return false; }
        // Settling a hold (Trả lại / Trừ) stays allowed after the month is locked.
        const settlesHold = op === 'release' || op === 'forfeit';
        if (!settlesHold && checkLocked()) return false;
        const api = window.electronAPI?.attendance;
        if (!api?.updateBonusDecision) { message.error('Vui lòng đóng/mở lại ứng dụng để cập nhật chức năng xử lý thưởng.'); return false; }
        const response = await api.updateBonusDecision({ empId, periodKey, lineKeys, op, ...extra });
        if (!response?.success || !response.data?.payrollOverrides) {
            message.error(response?.error || 'Không lưu được xử lý khoản thưởng.');
            return false;
        }
        const nextOverrides = response.data.payrollOverrides as Record<string, PayrollOverride>;
        attendanceInitialDataCache = null;
        setPayrollOverrides(nextOverrides);
        if (latestSnapshotRef.current) latestSnapshotRef.current = { ...(latestSnapshotRef.current as Record<string, any>), payrollOverrides: nextOverrides };
        const count = lineKeys.length > 1 ? `${lineKeys.length} khoản` : 'khoản thưởng';
        message.success({ pay: `Đã chuyển ${count} về Trả.`, hold: `Đã tạm giữ ${count}.`, deduct: `Đã trừ ${count}.`, release: `Đã trả lại ${count} tạm giữ.`, forfeit: `Đã trừ hẳn ${count} tạm giữ.` }[op]);
        setSelectedBonusLines({ empId: 0, keys: [] });
        return true;
    };
    type BonusPick = { key: string; label: string; amount: number };
    const bonusPickList = (items: BonusPick[]) => items.length > 1 ? (
        <ul style={{ paddingLeft: 18, margin: '0 0 10px', maxHeight: 160, overflowY: 'auto' }}>
            {items.map(item => <li key={item.key}>{item.label}: <b>{fmt(item.amount)}</b></li>)}
        </ul>
    ) : null;
    const bonusPickTitle = (verb: string, items: BonusPick[]) => items.length > 1 ? `${verb} ${items.length} khoản thưởng` : `${verb}: ${items[0]?.label || ''}`;
    const askBonusDecision = (empId: number, items: BonusPick[], op: 'hold' | 'deduct') => {
        if (!items.length) return;
        let reason = '';
        const total = items.reduce((sum, item) => sum + item.amount, 0);
        Modal.confirm({
            title: bonusPickTitle(op === 'hold' ? 'Tạm giữ' : 'Trừ', items),
            icon: <ExclamationCircleOutlined style={{ color: op === 'hold' ? '#fa8c16' : '#ff4d4f' }} />,
            width: 460,
            content: (
                <div style={{ paddingTop: 8 }}>
                    {bonusPickList(items)}
                    <div style={{ marginBottom: 10 }}>{items.length > 1 ? 'Tổng tiền' : 'Số tiền'}: <b>{fmt(total)}</b></div>
                    <div style={{ marginBottom: 4 }}>Lý do{items.length > 1 ? ' (áp dụng cho tất cả)' : ''} <span style={{ color: '#ff4d4f' }}>*</span></div>
                    <Input.TextArea autoFocus rows={2} maxLength={300} placeholder={op === 'hold' ? 'VD: Chưa hoàn thành kiểm kho khu B' : 'VD: Không hoàn thành tốt công việc'}
                        onChange={event => { reason = event.target.value; }} />
                    {op === 'hold' && (
                        <div style={{ marginTop: 10, padding: '8px 10px', background: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 6, fontSize: 13 }}>
                            Hoàn thành trong {HOLD_FULL_DAYS} ngày (đến <b>{dayjs().add(HOLD_FULL_DAYS, 'day').format('DD/MM')}</b>): nhận đủ.<br />
                            Từ ngày {HOLD_FULL_DAYS + 1} đến ngày {HOLD_HALF_DAYS} (đến <b>{dayjs().add(HOLD_HALF_DAYS, 'day').format('DD/MM')}</b>): chỉ nhận 50%.<br />
                            Quá {HOLD_HALF_DAYS} ngày: mất, hệ thống tự trừ.
                        </div>
                    )}
                </div>
            ),
            okText: op === 'hold' ? 'Tạm giữ' : 'Trừ',
            okButtonProps: { danger: op === 'deduct' },
            cancelText: 'Hủy',
            onOk: async () => {
                if (!reason.trim()) { message.error('Cần nhập lý do.'); throw new Error('missing reason'); }
                const ok = await submitBonusDecision(empId, items.map(item => item.key), op, {
                    reason: reason.trim(),
                    ...(op === 'hold' ? { lineInfo: Object.fromEntries(items.map(item => [item.key, { amount: item.amount, label: item.label }])) } : {}),
                });
                if (!ok) throw new Error('save failed');
            },
        });
    };
    const confirmBonusResolution = (empId: number, items: BonusPick[], op: 'release' | 'forfeit' | 'pay', periodKey?: string, afterLock = false) => {
        if (!items.length) return;
        const total = items.reduce((sum, item) => sum + item.amount, 0);
        // Release pays 100% within 10 days of the hold, 50% on days 11-20.
        const decisions = payrollOverrides[`${empId}_${periodKey || overviewDateRange[0].format('YYYY-MM')}`]?.bonusDecisions || {};
        const releasePaid = items.reduce((sum, item) => sum + Math.round(item.amount * holdReleaseRatio(decisions[item.key])), 0);
        const releaseNote = releasePaid < total
            ? ` Đã quá ${HOLD_FULL_DAYS} ngày kể từ khi tạm giữ nên chỉ trả 50%: ${fmt(releasePaid)} (trừ ${fmt(total - releasePaid)}).`
            : '';
        const copy = {
            release: afterLock
                ? { verb: 'Trả lại', text: `Nhân viên đã hoàn thành.${releaseNote} Xác nhận đã/ sẽ chuyển khoản riêng ${fmt(releasePaid)} cho nhân viên? Công nợ tạm giữ này sẽ về 0.`, ok: 'Trả lại' }
                : { verb: 'Trả lại', text: `Nhân viên đã hoàn thành.${releaseNote} Trả lại ${fmt(releasePaid)} vào lương kỳ này?`, ok: 'Trả lại' },
            forfeit: afterLock
                ? { verb: 'Trừ', text: `Không hoàn thành. Trừ hẳn ${fmt(total)}? Công nợ tạm giữ này sẽ về 0.`, ok: 'Trừ' }
                : { verb: 'Trừ hẳn', text: `Không đạt. Trừ hẳn ${fmt(total)} khỏi lương kỳ này?`, ok: 'Trừ hẳn' },
            pay: { verb: 'Bỏ xử lý', text: `Các khoản này sẽ được trả đầy đủ ${fmt(total)}.`, ok: 'Trả đầy đủ' },
        }[op];
        Modal.confirm({
            title: bonusPickTitle(copy.verb, items),
            content: <div>{bonusPickList(items)}{copy.text}</div>,
            okText: copy.ok, okButtonProps: { danger: op === 'forfeit' }, cancelText: 'Hủy',
            onOk: async () => { if (!(await submitBonusDecision(empId, items.map(item => item.key), op, {}, periodKey))) throw new Error('save failed'); },
        });
    };
    // Valid only for the current lock (start|end) and the same final amount.
    const payslipConfirmationState = (row: any): { state: 'none' | 'confirmed' | 'stale'; record?: PayslipConfirmation } => {
        if (!row || !currentLockedPeriod) return { state: 'none' };
        const record = payslipConfirmations[`${row.id}_${overviewDateRange[0].format('YYYY-MM')}`];
        if (!record) return { state: 'none' };
        const sameLock = record.lockedAt === `${currentLockedPeriod.start}|${currentLockedPeriod.end}`;
        const sameAmount = Math.round(Number(record.finalSalary)) === Math.round(Number(row.finalSalary) || 0);
        return { state: sameLock && sameAmount ? 'confirmed' : 'stale', record };
    };
    const confirmOwnPayslip = (row: any, heldAmount: number) => {
        const periodLabel = overviewDateRange[0].format('MM/YYYY');
        Modal.confirm({
            title: 'Xác nhận đúng lương',
            icon: <CheckCircleOutlined style={{ color: '#0ca574' }} />,
            content: (
                <div>
                    <p>Tôi xác nhận số tiền thực nhận tháng {periodLabel} là <b>{fmt(row.finalSalary || 0)}</b> là đúng.</p>
                    {heldAmount > 0 && <p style={{ color: '#ad6800', margin: 0 }}>Đang tạm giữ {fmt(heldAmount)}, xử lý riêng theo hạn hoàn thành.</p>}
                </div>
            ),
            okText: 'Xác nhận',
            cancelText: 'Hủy',
            onOk: async () => {
                const api = window.electronAPI?.attendance;
                if (!api?.confirmPayslip) { message.error('Vui lòng đóng/mở lại ứng dụng để cập nhật chức năng xác nhận lương.'); throw new Error('missing api'); }
                setConfirmingPayslip(true);
                try {
                    const response = await api.confirmPayslip({ periodKey: overviewDateRange[0].format('YYYY-MM'), finalSalary: Number(row.finalSalary) || 0 });
                    if (!response?.success || !response.data?.payslipConfirmations) {
                        message.error(response?.error || 'Không lưu được xác nhận lương.');
                        throw new Error('save failed');
                    }
                    attendanceInitialDataCache = null;
                    setPayslipConfirmations(response.data.payslipConfirmations);
                    message.success('Đã xác nhận đúng lương.');
                } finally {
                    setConfirmingPayslip(false);
                }
            },
        });
    };
    const checkLocked = (): boolean => {
        if (isCurrentPeriodLocked) {
            message.error('Kỳ này đã bị khóa. Cần mở khóa kỳ lương trước khi chỉnh sửa.');
            return true;
        }
        return false;
    };

    // === Thêm/Sửa Thưởng Lẻ handler ===
    const canEditAttendanceDate = useCallback((date: dayjs.Dayjs) => {
        return isAdmin || date.isAfter(dayjs(), 'day');
    }, [isAdmin]);

    const canEditWorkScheduleDate = useCallback((date: dayjs.Dayjs) => {
        if (isAdmin) return true;
        const today = dayjs();
        if (!date.isSame(today.add(1, 'day'), 'day')) return false;
        if (today.hour() >= 19) {
            return false;
        }
        return true;
    }, [isAdmin]);

    const canManageAttendanceEmployee = useCallback((emp: Employee | any) => {
        if (isAdmin || (isManager && emp?.type === 'Seasonal')) return true;
        if (!canSelfScheduleSeasonal || emp?.type !== 'Seasonal') return false;
        const loginUsername = normalizeAttendanceText(user?.username || currentUser || '');
        const loginFullName = normalizeAttendanceText(user?.fullName || '');
        return (loginUsername && normalizeAttendanceText(emp.username) === loginUsername)
            || (loginFullName && normalizeAttendanceText(emp.name) === loginFullName);
    }, [canSelfScheduleSeasonal, currentUser, isAdmin, isManager, user?.fullName, user?.username]);

    const handleAddBonus = useCallback(() => {
        if (!canManageBonuses) {
            message.error('Bạn không có quyền thêm/sửa thưởng.');
            return;
        }
        if (checkLocked()) return;
        bonusForm.validateFields().then(values => {
            const now = new Date().toLocaleString('vi-VN');
            const isOvertimeBonus = values.bonusKind === 'overtime';
            const bonusType = isOvertimeBonus ? 'Thưởng tăng ca' : 'Thưởng lẻ (Admin)';
            const amount = Math.round(Number(values.amount) || 0);
            const pickedDay = dayjs(values.bonusDate);
            if (!pickedDay.isValid()) { message.error('Chọn ngày thưởng.'); return; }
            if (isDateInLockedPeriod(pickedDay)) {
                message.error('Ngày thưởng nằm trong kỳ lương đã khóa. Chọn ngày khác hoặc mở khóa kỳ đó trước.');
                return;
            }
            if (editingBonus?.date && dayjs(editingBonus.date).isValid() && isDateInLockedPeriod(dayjs(editingBonus.date))) {
                message.error('Khoản thưởng này thuộc kỳ lương đã khóa, không thể chuyển sang ngày khác.');
                return;
            }
            // Keep the stored timestamp when the day is unchanged; otherwise store
            // midday local time so no timezone shift moves it to another day.
            const previousDate = editingBonus?.date && dayjs(editingBonus.date).isValid() ? dayjs(editingBonus.date) : null;
            const bonusDate = previousDate && previousDate.isSame(pickedDay, 'day')
                ? editingBonus!.date!
                : pickedDay.isSame(dayjs(), 'day') && !editingBonus
                    ? new Date().toISOString()
                    : pickedDay.hour(12).minute(0).second(0).millisecond(0).toISOString();
            if (dayjs(bonusDate).isBefore(overviewDateRange[0], 'day') || dayjs(bonusDate).isAfter(overviewDateRange[1], 'day')) {
                message.info(`Khoản thưởng này sẽ tính vào lương tháng ${dayjs(bonusDate).format('MM/YYYY')}.`);
            }
            const overtimeFields = isOvertimeBonus ? {
                overtimeHours: Number(values.overtimeHours) || 0,
                overtimeRate: OVERTIME_NEXT_HOUR_RATE,
            } : {
                overtimeHours: undefined,
                overtimeRate: undefined,
            };
            if (editingBonus) {
                const before = { ...editingBonus };
                const updated: BonusRecord = { ...editingBonus, empId: values.empId, type: bonusType, detail: values.detail, amount, date: bonusDate, ...overtimeFields };
                setExtraBonuses(prev => prev.map(b => b.id === editingBonus.id ? updated : b));
                setBonusAuditLog(prev => [...prev, {
                    id: 'log-' + Date.now(),
                    bonusId: editingBonus.id,
                    action: 'edit' as const,
                    timestamp: now,
                    before,
                    after: updated,
                    note: 'Sửa thưởng: ' + (employees.find(e => e.id === values.empId)?.name || '') + ' — ' + fmt(amount),
                    changedBy: fineAuditActor.username,
                    changedByName: fineAuditActor.displayName,
                }]);
                message.success('Đã cập nhật thưởng!');
            } else {
                const newId = 'bonus-' + Date.now();
                const newBonus: BonusRecord = {
                    id: newId,
                    empId: values.empId,
                    type: bonusType,
                    detail: values.detail,
                    amount,
                    date: bonusDate,
                    createdBy: fineAuditActor.username,
                    createdByName: fineAuditActor.displayName,
                    ...overtimeFields,
                };
                setExtraBonuses(prev => [...prev, newBonus]);
                setBonusAuditLog(prev => [...prev, {
                    id: 'log-' + Date.now(),
                    bonusId: newId,
                    action: 'create' as const,
                    timestamp: now,
                    after: newBonus,
                    note: 'Thêm thưởng: ' + (employees.find(e => e.id === values.empId)?.name || '') + ' — ' + fmt(amount),
                    changedBy: fineAuditActor.username,
                    changedByName: fineAuditActor.displayName,
                }]);
                message.success('Đã thêm thưởng!');
            }
            setBonusModalOpen(false);
            setEditingBonus(null);
            bonusForm.resetFields();
        });
    }, [bonusForm, editingBonus, employees, canManageBonuses, fineAuditActor, lockedPeriods, overviewDateRange]);

    const handleDeleteBonus = useCallback((bonus: BonusRecord) => {
        if (!canManageBonuses) {
            message.error('Bạn không có quyền xóa thưởng.');
            return;
        }
        if (checkLocked()) return;
        const now = new Date().toLocaleString('vi-VN');
        setExtraBonuses(prev => prev.filter(b => b.id !== bonus.id));
        setBonusAuditLog(prev => [...prev, {
            id: 'log-' + Date.now(),
            bonusId: bonus.id,
            action: 'delete' as const,
            timestamp: now,
            before: bonus,
            note: 'Xóa thưởng: ' + (employees.find(e => e.id === bonus.empId)?.name || '') + ' — ' + fmt(bonus.amount) + ' — "' + bonus.detail + '"',
            changedBy: fineAuditActor.username,
            changedByName: fineAuditActor.displayName,
        }]);
        message.success('Đã xóa (đã lưu lịch sử)');
    }, [employees, canManageBonuses, fineAuditActor]);

    // === Thêm/Sửa Phạt handler ===
    const handleAddFine = useCallback(async () => {
        if (checkLocked()) return;
        if (fineSubmitLockRef.current) return;

        fineSubmitLockRef.current = true;
        setFineSubmitting(true);
        try {
            const values = await fineForm.validateFields();
            const fineType = Array.isArray(values.type) ? values.type[0] : values.type;
            const nextFine: FineRecord = {
                id: editingFine?.fine?.id || 'fine-manual-' + Date.now(),
                empId: values.empId,
                type: fineType,
                detail: values.detail,
                amount: values.amount,
                date: values.date ? values.date.toISOString() : new Date().toISOString(),
            };
            const duplicateFine = editingFine && extraFines.find(fine => {
                if (editingFine.isManual && editingFine.fine.id && fine.id === editingFine.fine.id) return false;
                return getManualFineFingerprint(fine) === getManualFineFingerprint(nextFine);
            });
            if (duplicateFine) {
                message.warning('Khoản phạt này đã tồn tại. Hệ thống đã chặn ghi nhận trùng lặp.');
                return;
            }

            const now = new Date().toLocaleString('vi-VN');
            let nextExtraFines = extraFines;
            let nextFineOverrides = fineOverrides;
            let nextFineAuditLog = fineAuditLog;

            if (editingFine) {
                let savedFine: FineRecord = nextFine;
                if (editingFine.isManual) {
                    nextExtraFines = extraFines.map((fine, index) => {
                        const sameFine = editingFine.fine.id
                            ? fine.id === editingFine.fine.id
                            : index === editingFine.manualIndex;
                        if (!sameFine) return fine;
                        savedFine = { ...fine, ...nextFine, source: fine.source };
                        return savedFine;
                    });
                } else if (editingFine.overrideKey) {
                    savedFine = {
                        ...editingFine.fine,
                        ...nextFine,
                        source: editingFine.fine.source,
                        disabled: false,
                    };
                    nextFineOverrides = {
                        ...fineOverrides,
                        [editingFine.overrideKey]: savedFine,
                    };
                }

                nextFineAuditLog = [...fineAuditLog, {
                    id: 'flog-' + Date.now(),
                    action: 'edit',
                    timestamp: now,
                    changedBy: fineAuditActor.username,
                    changedByName: fineAuditActor.displayName,
                    before: editingFine.fine,
                    after: savedFine,
                    note: 'Sửa khoản phạt: ' + (employees.find(e => e.id === values.empId)?.name || '') + ' — ' + fmt(values.amount) + ' — "' + values.detail + '"',
                }];
                const updateFine = (window as any).electronAPI?.attendance?.updateFine;
                if (typeof updateFine !== 'function') {
                    message.error('Ứng dụng chưa hỗ trợ cập nhật khoản phạt. Vui lòng cập nhật phiên bản.');
                    return;
                }
                const result = await updateFine({
                    kind: editingFine.isManual ? 'manual' : 'system',
                    fine: savedFine,
                    fineId: editingFine.isManual ? editingFine.fine.id : undefined,
                    overrideKey: editingFine.isManual ? undefined : editingFine.overrideKey,
                    audit: {
                        note: 'Sửa khoản phạt: ' + (employees.find(e => e.id === values.empId)?.name || '') + ' — ' + fmt(values.amount) + ' — "' + values.detail + '"',
                    },
                });
                if (!result?.success || !result.data) {
                    message.error(result?.error || 'Chưa lưu được khoản phạt vào DB. Vui lòng thử lại.');
                    return;
                }

                setExtraFines((result.data.extraFines || []).map((item: FineRecord, index: number) => ensureFineId(item, index)));
                setFineOverrides(result.data.fineOverrides || {});
                setFineAuditLog(result.data.fineAuditLog || []);
                setEditingFine(null);
                message.success('Đã cập nhật khoản phạt.');
            } else {
                const createFine = (window as any).electronAPI?.attendance?.createFine;
                if (typeof createFine !== 'function') {
                    message.error('Ứng dụng chưa hỗ trợ thêm khoản phạt. Vui lòng cập nhật phiên bản.');
                    return;
                }
                // Chọn nhiều nhân viên: mỗi người một khoản phạt riêng, gửi lần lượt
                // để không tranh khóa dòng dữ liệu chấm công.
                const empIds: number[] = Array.from(new Set<number>(
                    (Array.isArray(values.empId) ? values.empId : [values.empId])
                        .map((id: any) => Number(id))
                        .filter((id: number) => Number.isInteger(id) && id > 0)
                ));
                if (empIds.length === 0) {
                    message.error('Vui lòng chọn nhân viên');
                    return;
                }
                const batchStamp = Date.now();
                let knownFines: FineRecord[] = extraFines;
                let latestData: any = null;
                const succeededIds: number[] = [];
                const failed: { empId: number; name: string; reason: string }[] = [];
                for (let i = 0; i < empIds.length; i += 1) {
                    const empId = empIds[i];
                    const empName = employees.find(e => e.id === empId)?.name || `#${empId}`;
                    const fineForEmp: FineRecord = { ...nextFine, id: `fine-manual-${batchStamp}-${i}`, empId };
                    if (knownFines.some(fine => getManualFineFingerprint(fine) === getManualFineFingerprint(fineForEmp))) {
                        failed.push({ empId, name: empName, reason: 'khoản phạt đã tồn tại' });
                        continue;
                    }
                    let result: any;
                    try {
                        result = await createFine({
                            fine: fineForEmp,
                            audit: {
                                note: 'Thêm phạt: ' + empName + ' — ' + fmt(values.amount) + ' — "' + values.detail + '"',
                            },
                        });
                    } catch (createError: any) {
                        failed.push({ empId, name: empName, reason: createError?.message || 'lỗi không xác định' });
                        continue;
                    }
                    if (!result?.success || !result.data) {
                        failed.push({ empId, name: empName, reason: result?.error || 'chưa lưu được vào DB' });
                        continue;
                    }
                    latestData = result.data;
                    knownFines = (result.data.extraFines || []) as FineRecord[];
                    succeededIds.push(empId);
                }

                if (latestData) {
                    setExtraFines((latestData.extraFines || []).map((item: FineRecord, index: number) => ensureFineId(item, index)));
                    setFineOverrides(latestData.fineOverrides || {});
                    setFineAuditLog(latestData.fineAuditLog || []);
                }

                const succeededNames = succeededIds.map(id => employees.find(e => e.id === id)?.name || `#${id}`);
                if (failed.length > 0) {
                    const failedText = failed.map(f => `${f.name} (${f.reason})`).join('; ');
                    if (succeededIds.length > 0) {
                        message.warning(`Đã phạt ${succeededIds.length}/${empIds.length} người. Chưa phạt được: ${failedText}`, 8);
                    } else {
                        message.error(`Chưa phạt được: ${failedText}`, 8);
                    }
                    // Giữ form mở, chỉ còn lại những người chưa phạt được để thử lại không bị trùng.
                    fineForm.setFieldsValue({ empId: failed.map(f => f.empId) });
                    return;
                }
                message.success(`Đã thêm phạt ${fmt(values.amount)} cho ${succeededNames.join(', ')} (Đã lưu lịch sử)`);
            }

            setFineModalOpen(false);
            setFineTypeDropdownOpen(false);
            fineForm.resetFields();
        } catch (error: any) {
            if (!error?.errorFields) {
                console.error('Lỗi ghi nhận khoản phạt:', error);
                message.error('Không thể ghi nhận khoản phạt. Vui lòng thử lại.');
            }
        } finally {
            fineSubmitLockRef.current = false;
            setFineSubmitting(false);
        }
    }, [fineForm, employees, fineAuditActor, editingFine, extraFines, fineOverrides, fineAuditLog]);

    // === Xóa Phạt Thủ Công handler ===
    const handleDeleteFine = useCallback((fineIndex: number, fineId?: string) => {
        if (checkLocked()) return;
        const fine = fineId ? extraFines.find(item => item.id === fineId) : extraFines[fineIndex];
        if (!fine) {
            message.error('Không tìm thấy khoản phạt cần xóa. Vui lòng tải lại bảng công.');
            return;
        }
        const employeeName = employees.find(e => e.id === fine.empId)?.name || 'Nhân viên';
        const fineDetail = String(fine.detail || '').trim();
        const compactDetail = fineDetail.length > 140 ? `${fineDetail.slice(0, 137)}…` : fineDetail;
        Modal.confirm({
            className: 'attendance-fine-delete-confirm',
            title: 'Xác nhận xóa khoản phạt',
            width: 520,
            centered: true,
            maskClosable: false,
            icon: <ExclamationCircleOutlined style={{ color: '#ff4d4f' }} />,
            content: (
                <div>
                    <p>Bạn có chắc muốn xóa khoản phạt này?</p>
                    <div style={{ padding: '8px 12px', background: '#fff1f0', borderRadius: 8, border: '1px solid #ffccc7' }}>
                        <Text strong>{employeeName}</Text>
                        <div style={{ maxHeight: 96, overflowY: 'auto', overflowWrap: 'anywhere' }}><Text type="secondary">{fine.type}: {compactDetail} — {fmt(fine.amount)}</Text></div>
                    </div>
                </div>
            ),
            okText: 'Xóa phạt',
            cancelText: 'Hủy',
            okType: 'danger' as const,
            autoFocusButton: 'ok',
            okButtonProps: { size: 'large', style: { minWidth: 112, minHeight: 40, fontWeight: 700 } },
            cancelButtonProps: { size: 'large', style: { minWidth: 80, minHeight: 40 } },
            onOk: async () => {
                const api = (window as any).electronAPI;
                if (!api?.attendance?.deleteFine) {
                    const error = 'Ứng dụng chưa có API xóa phạt an toàn. Vui lòng khởi động lại ứng dụng.';
                    message.error(error);
                    throw new Error(error);
                }
                const result = await api.attendance.deleteFine({
                    kind: 'manual',
                    fine,
                    fineId: fine.id,
                    audit: { note: 'Xóa khoản phạt: ' + employeeName + ' — ' + fmt(fine.amount) + ' — "' + fine.detail + '"' },
                });
                if (!result?.success || !result.data) {
                    const error = result?.error || 'Không xóa được khoản phạt khỏi database.';
                    message.error(error);
                    throw new Error(error);
                }
                if (Array.isArray(result.data.extraFines)) {
                    setExtraFines((result.data.extraFines || []).map((item: FineRecord, index: number) => ensureFineId(item, index)));
                    setFineOverrides(result.data.fineOverrides || {});
                    setFineAuditLog(result.data.fineAuditLog || []);
                    if (latestSnapshotRef.current) latestSnapshotRef.current = { ...(latestSnapshotRef.current as Record<string, any>), ...result.data };
                } else {
                    const deletedId = String(result.data.fineId || fine.id || '');
                    const audit = result.data.audit;
                    setExtraFines((current) => current.filter((item) => String(item?.id || '') !== deletedId));
                    setFineAuditLog((current) => audit?.id && !current.some((entry) => String(entry?.id || '') === String(audit.id)) ? [...current, audit] : current);
                    if (latestSnapshotRef.current) {
                        const snapshot = latestSnapshotRef.current as Record<string, any>;
                        latestSnapshotRef.current = {
                            ...snapshot,
                            extraFines: (snapshot.extraFines || []).filter((item: FineRecord) => String(item?.id || '') !== deletedId),
                            fineAuditLog: audit?.id && !(snapshot.fineAuditLog || []).some((entry: any) => String(entry?.id || '') === String(audit.id))
                                ? [...(snapshot.fineAuditLog || []), audit]
                                : (snapshot.fineAuditLog || []),
                        };
                    }
                }
                message.success('Đã xóa khoản phạt (Đã lưu lịch sử)!');
            },
        });
    }, [extraFines, fineAuditLog, employees, fineAuditActor, persistAttendanceSnapshotNow]);

    const handleEditFineRecord = useCallback((record: any) => {
        if (!isAdmin || checkLocked()) return;
        const fineDate = record.date && dayjs(record.date).isValid() ? dayjs(record.date) : dayjs();
        setEditingFine({
            isManual: !!record.isManual,
            manualIndex: record.manualIndex ?? -1,
            overrideKey: record.overrideKey,
            fine: record,
        });
        fineForm.setFieldsValue({
            date: fineDate,
            empId: record.empId,
            type: record.type ? [record.type] : undefined,
            amount: record.amount,
            detail: record.detail,
        });
        setFineModalOpen(true);
    }, [fineForm, isAdmin]);

    const handleDeleteFineRecord = useCallback((record: any) => {
        if (!isAdmin || checkLocked()) return;
        if (record.isManual) {
            handleDeleteFine(record.manualIndex, record.id);
            return;
        }

        if (!record.overrideKey) return;
        const employeeName = employees.find(e => e.id === record.empId)?.name || 'Nhân viên';
        const fineDetail = String(record.detail || '').trim();
        const compactDetail = fineDetail.length > 140 ? `${fineDetail.slice(0, 137)}…` : fineDetail;
        Modal.confirm({
            className: 'attendance-fine-delete-confirm',
            title: 'Xác nhận xóa khoản phạt hệ thống',
            width: 520,
            centered: true,
            maskClosable: false,
            icon: <ExclamationCircleOutlined style={{ color: '#ff4d4f' }} />,
            content: (
                <div>
                    <p>Khoản phạt này được tạo tự động. Khi xóa, hệ thống sẽ ẩn khoản này khỏi Bảng công và lương tháng.</p>
                    <div style={{ padding: '8px 12px', background: '#fff1f0', borderRadius: 8, border: '1px solid #ffccc7' }}>
                        <Text strong>{employeeName}</Text>
                        <div style={{ maxHeight: 96, overflowY: 'auto', overflowWrap: 'anywhere' }}><Text type="secondary">{record.type}: {compactDetail} — {fmt(record.amount)}</Text></div>
                    </div>
                </div>
            ),
            okText: 'Xóa phạt',
            cancelText: 'Hủy',
            okType: 'danger' as const,
            autoFocusButton: 'ok',
            okButtonProps: { size: 'large', style: { minWidth: 112, minHeight: 40, fontWeight: 700 } },
            cancelButtonProps: { size: 'large', style: { minWidth: 80, minHeight: 40 } },
            onOk: async () => {
                const disabledFine: FineRecord = {
                    empId: record.empId,
                    type: record.type,
                    detail: record.detail,
                    amount: record.amount,
                    date: record.date,
                    source: record.source,
                    disabled: true,
                };

                const api = (window as any).electronAPI;
                if (!api?.attendance?.deleteFine) {
                    const error = 'Ứng dụng chưa có API xóa phạt an toàn. Vui lòng khởi động lại ứng dụng.';
                    message.error(error);
                    throw new Error(error);
                }
                const result = await api.attendance.deleteFine({
                    kind: 'system',
                    fine: disabledFine,
                    overrideKey: record.overrideKey,
                    audit: { note: 'Xóa khoản phạt hệ thống: ' + employeeName + ' — ' + fmt(record.amount) + ' — "' + record.detail + '"' },
                });
                if (!result?.success || !result.data) {
                    const error = result?.error || 'Không xóa được khoản phạt khỏi database.';
                    message.error(error);
                    throw new Error(error);
                }
                if (Array.isArray(result.data.extraFines)) {
                    setExtraFines((result.data.extraFines || []).map((item: FineRecord, index: number) => ensureFineId(item, index)));
                    setFineOverrides(result.data.fineOverrides || {});
                    setFineAuditLog(result.data.fineAuditLog || []);
                    if (latestSnapshotRef.current) latestSnapshotRef.current = { ...(latestSnapshotRef.current as Record<string, any>), ...result.data };
                } else {
                    const overrideKey = String(result.data.overrideKey || record.overrideKey || '');
                    const savedDisabledFine = result.data.disabledFine || disabledFine;
                    const audit = result.data.audit;
                    setFineOverrides((current) => overrideKey ? { ...current, [overrideKey]: savedDisabledFine } : current);
                    setFineAuditLog((current) => audit?.id && !current.some((entry) => String(entry?.id || '') === String(audit.id)) ? [...current, audit] : current);
                    if (latestSnapshotRef.current) {
                        const snapshot = latestSnapshotRef.current as Record<string, any>;
                        latestSnapshotRef.current = {
                            ...snapshot,
                            fineOverrides: overrideKey ? { ...(snapshot.fineOverrides || {}), [overrideKey]: savedDisabledFine } : (snapshot.fineOverrides || {}),
                            fineAuditLog: audit?.id && !(snapshot.fineAuditLog || []).some((entry: any) => String(entry?.id || '') === String(audit.id))
                                ? [...(snapshot.fineAuditLog || []), audit]
                                : (snapshot.fineAuditLog || []),
                        };
                    }
                }
                message.success('Đã xóa khoản phạt hệ thống khỏi Bảng công.');
            },
        });
    }, [employees, fineAuditActor, fineAuditLog, fineOverrides, handleDeleteFine, isAdmin, persistAttendanceSnapshotNow]);

    const handleBulkDeleteFines = (rows: any[]) => {
        if (!isAdmin || checkLocked() || bulkFineDeleteBusyRef.current || bulkFineDeleteConfirmRef.current) return;
        if (!rows.length || rows.length > 200) {
            message.warning('Chọn từ 1 đến 200 khoản phạt mỗi lần xóa.');
            return;
        }
        const items = rows.map(fineBulkDeleteItem);
        const from = overviewDateRange[0].format('YYYY-MM-DD');
        const to = overviewDateRange[1].format('YYYY-MM-DD');
        const amount = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
        bulkFineDeleteConfirmRef.current = true;
        Modal.confirm({
            className: 'attendance-fine-delete-confirm',
            title: `Xác nhận xóa ${items.length} khoản phạt`,
            width: 560, centered: true, maskClosable: false,
            okText: `Xóa ${items.length} khoản`, cancelText: 'Hủy', okType: 'danger',
            content: <div>
                <p>Tổng tiền các khoản đã chọn: <Text strong type="danger">{fmt(amount)}</Text>.</p>
                <p>Chỉ xóa các khoản bên dưới, không xóa đơn hàng hay dữ liệu công ty. Mỗi khoản vẫn được lưu lịch sử xóa.</p>
                <div style={{ maxHeight: 240, overflowY: 'auto', overflowWrap: 'anywhere' }}>
                    {rows.map(row => <div key={fineBulkSelectionKey(row)} style={{ padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                        <Text strong>{row.empName || `Nhân viên #${row.empId}`}</Text> · {row.type} · {fmt(row.amount)}
                        <div><Text type="secondary">{row.detail}</Text></div>
                    </div>)}
                </div>
            </div>,
            afterClose: () => { bulkFineDeleteConfirmRef.current = false; },
            onOk: async () => {
                if (bulkFineDeleteBusyRef.current) return;
                bulkFineDeleteBusyRef.current = true;
                setBulkFineDeleting(true);
                try {
                    const api = window.electronAPI?.attendance;
                    if (!api?.bulkDeleteFines) throw new Error('Vui lòng đóng/mở lại ứng dụng để cập nhật chức năng xóa nhiều khoản phạt.');
                    const response = await api.bulkDeleteFines({ from, to, items });
                    if (!response.success || !Array.isArray(response.data?.deleted) || response.data.deleted.length !== items.length) {
                        throw new Error(response.error || 'Chưa xác nhận được kết quả xóa. Hãy tải lại danh sách trước khi thử lại.');
                    }
                    const deleted = response.data.deleted;
                    setExtraFines(current => applyBulkFineDeletions({ extraFines: current }, deleted).extraFines);
                    setFineOverrides(current => applyBulkFineDeletions({ fineOverrides: current }, deleted).fineOverrides);
                    setFineAuditLog(current => applyBulkFineDeletions({ fineAuditLog: current }, deleted).fineAuditLog);
                    if (latestSnapshotRef.current) latestSnapshotRef.current = applyBulkFineDeletions(latestSnapshotRef.current as Record<string, any>, deleted);
                    attendanceInitialDataCache = null;
                    setSelectedFineKeys([]);
                    message.success(`Đã xóa ${deleted.length} khoản phạt và lưu lịch sử.`);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : 'Không xóa được các khoản phạt.');
                    throw error;
                } finally {
                    bulkFineDeleteBusyRef.current = false;
                    setBulkFineDeleting(false);
                }
            },
        });
    };

    // === Thêm/Sửa Giao dịch Quỹ handler ===
    const handleAddFundTx = useCallback(() => {
        if (checkLocked()) return;
        const activeType = editingFundTx ? editingFundTx.type : fundModalType;
        if (!activeType && !editingFundTx) return;
        if (editingFundTx) {
            if (!canEditFundTx(editingFundTx)) {
                message.warning('Giao dịch này đã quá 1 giờ hoặc không thuộc quyền sửa của bạn. Chỉ admin được phép sửa.');
                return;
            }
        } else if (!canCreateFundTx) {
            message.warning('Bạn không có quyền thêm giao dịch quỹ.');
            return;
        }
        fundForm.validateFields().then(values => {
            const now = new Date();
            const ts = now.toLocaleString('vi-VN');

            if (editingFundTx) {
                // === EDIT MODE ===
                const oldTx = editingFundTx;
                const updatedTx: FundTransaction = {
                    ...oldTx,
                    note: values.note,
                    amount: values.amount,
                    person: values.person,
                    updatedAt: now.toISOString(),
                    updatedBy: user?.username || currentUser || 'System',
                };
                // Ghi audit log
                const changes: string[] = [];
                if (oldTx.note !== values.note) changes.push(`Nội dung: "${oldTx.note}" → "${values.note}"`);
                if (oldTx.amount !== values.amount) changes.push(`Số tiền: ${fmt(oldTx.amount)} → ${fmt(values.amount)}`);
                if (oldTx.person !== values.person) changes.push(`Người TH: "${oldTx.person}" → "${values.person}"`);

                setFundAuditLog(prev => [{
                    timestamp: ts,
                    action: 'edit',
                    txId: oldTx.id,
                    detail: changes.length > 0 ? changes.join(' | ') : 'Không đổi',
                    oldData: { note: oldTx.note, amount: oldTx.amount, person: oldTx.person },
                    newData: { note: values.note, amount: values.amount, person: values.person },
                }, ...prev]);

                // Cập nhật data
                setExtraFundTx(prev => prev.map(t => t.id === oldTx.id ? updatedTx : t));
                setEditingFundTx(null);
                message.success('Đã cập nhật giao dịch + ghi lịch sử!');
            } else {
                // === CREATE MODE ===
                const newId = `f${Date.now()}`;
                const newTx: FundTransaction = {
                    id: newId,
                    date: now.toLocaleDateString('vi-VN'),
                    createdAt: now.toISOString(),
                    createdBy: user?.username || currentUser || 'System',
                    note: values.note,
                    type: activeType!,
                    amount: values.amount,
                    person: values.person,
                };
                setExtraFundTx(prev => [...prev, newTx]);
                setFundAuditLog(prev => [{
                    timestamp: ts,
                    action: 'create',
                    txId: newId,
                    detail: `${activeType === 'in' ? 'Thu' : 'Chi'} ${fmt(values.amount)} — ${values.note}`,
                }, ...prev]);
                setFundModalType(null);
                message.success(`Đã ${activeType === 'in' ? 'thu' : 'chi'} ${fmt(values.amount)} thành công!`);
            }
            fundForm.resetFields();
        });
    }, [canCreateFundTx, canEditFundTx, currentUser, editingFundTx, fundForm, fundModalType, user?.username]);

    // === Xóa Giao dịch Quỹ (có audit) ===
    const handleDeleteFundTx = useCallback((tx: FundTransaction) => {
        if (checkLocked()) return;
        if (!canEditFundTx(tx)) {
            message.warning('Giao dịch này đã quá 1 giờ hoặc không thuộc quyền xóa của bạn. Chỉ admin được phép xóa.');
            return;
        }
        Modal.confirm({
            title: 'Xác nhận xóa giao dịch',
            content: (
                <div>
                    <p>Bạn có chắc muốn xóa giao dịch này?</p>
                    <div style={{ padding: '8px 12px', background: '#fff1f0', borderRadius: 8, border: '1px solid #ffccc7' }}>
                        <Text strong>{tx.note}</Text>
                        <div><Text type="secondary">{tx.type === 'in' ? 'Thu' : 'Chi'}: {fmt(tx.amount)} — {tx.person} ({tx.date})</Text></div>
                    </div>
                    <p style={{ marginTop: 12, color: '#8c8c8c', fontSize: 12, fontStyle: 'italic' }}>
                        ⚠️ Hành động này sẽ được ghi vào Lịch sử thay đổi.
                    </p>
                </div>
            ),
            okText: 'Xóa vĩnh viễn',
            cancelText: 'Hủy',
            okType: 'danger' as const,
            onOk: () => {
                const ts = new Date().toLocaleString('vi-VN');
                setFundAuditLog(prev => [{
                    timestamp: ts,
                    action: 'delete',
                    txId: tx.id,
                    detail: `Đã xóa: ${tx.type === 'in' ? 'Thu' : 'Chi'} ${fmt(tx.amount)} — "${tx.note}" (${tx.person}, ${tx.date})`,
                    oldData: { note: tx.note, amount: tx.amount, person: tx.person, type: tx.type },
                }, ...prev]);
                setExtraFundTx(prev => prev.filter(t => t.id !== tx.id));
                message.success('Xóa thành công + đã ghi lịch sử!');
            },
        });
    }, [canEditFundTx]);

    // === Mở modal sửa ===
    const handleEditFundTx = useCallback((tx: FundTransaction) => {
        if (checkLocked()) return;
        if (!canEditFundTx(tx)) {
            message.warning('Giao dịch này đã quá 1 giờ hoặc không thuộc quyền sửa của bạn. Chỉ admin được phép sửa.');
            return;
        }
        setEditingFundTx(tx);
        fundForm.setFieldsValue({ note: tx.note, amount: tx.amount, person: tx.person });
        setFundModalType(tx.type); // mở modal đúng loại
    }, [canEditFundTx, fundForm]);




    const saveConfig = () => {
        if (activeConfigTab !== 'packing' && checkLocked()) return;
        if (activeConfigTab === 'packing' && !isAdmin) {
            message.error('Chỉ Admin được phép thay đổi hoa hồng đóng gói.');
            return;
        }
        const nextPackingCommission = normalizePackingCommission(tempConfig.packingCommission);
        const effectiveAt = getBangkokMidnightIso(scheduleEffectiveDate);
        const previousSchedule = {
            morningStart: config.morningStart,
            afternoonStart: config.afternoonStart,
            graceMinutes: config.graceMinutes,
        };
        const existingScheduleHistory = Array.isArray(config.scheduleHistory) ? config.scheduleHistory : [];
        const scheduleHistory = [...existingScheduleHistory];
        // Legacy installations have no baseline. Add one before changing the
        // schedule so old logs can still resolve the previous working hours.
        if (scheduleHistory.length === 0) {
            scheduleHistory.push({
                effectiveAt: '1970-01-01T00:00:00.000Z',
                ...previousSchedule,
                updatedBy: fineAuditActor.username,
            });
        }
        const scheduleChanged = previousSchedule.morningStart !== tempConfig.morningStart
            || previousSchedule.afternoonStart !== tempConfig.afternoonStart
            || Number(previousSchedule.graceMinutes || 0) !== Number(tempConfig.graceMinutes || 0);
        const scheduleWithoutSameDate = scheduleChanged
            ? scheduleHistory.filter(version => version.effectiveAt !== effectiveAt)
            : [...scheduleHistory];
        if (scheduleChanged) {
            scheduleWithoutSameDate.push({
                effectiveAt,
                morningStart: tempConfig.morningStart,
                afternoonStart: tempConfig.afternoonStart,
                graceMinutes: tempConfig.graceMinutes,
                employeeTypes: ['Official'],
                updatedBy: fineAuditActor.username,
            });
        }
        scheduleWithoutSameDate.sort((left, right) => Date.parse(left.effectiveAt) - Date.parse(right.effectiveAt));
        const versionHistory = activeConfigTab === 'packing'
            ? [
                ...(nextPackingCommission.history || []),
                {
                    effectiveAt,
                    rates: { ...nextPackingCommission.rates },
                    skuLevels: { ...nextPackingCommission.skuLevels },
                    customLevels: [...(nextPackingCommission.customLevels || [])],
                    saleDates: [...(nextPackingCommission.saleDates || [])],
                    saleMultiplier: nextPackingCommission.saleMultiplier || 1,
                    saleEffectiveAt: nextPackingCommission.saleEffectiveAt,
                    updatedBy: fineAuditActor.username,
                },
            ]
            : nextPackingCommission.history;
        const nextConfig: PenaltyConfig = {
            ...tempConfig,
            scheduleHistory: activeConfigTab === 'rules'
                ? scheduleWithoutSameDate.slice(-100)
                : (config.scheduleHistory || []),
            packingCommission: activeConfigTab === 'packing'
                ? {
                    ...nextPackingCommission,
                    history: versionHistory,
                    updatedAt: effectiveAt,
                    updatedBy: fineAuditActor.username,
                }
                : nextPackingCommission,
        };
        setConfig(nextConfig);
        setTempConfig(nextConfig);
        setConfigModalOpen(false);
        message.success(activeConfigTab === 'packing'
            ? 'Đã lưu cấu hình hoa hồng đóng gói!'
            : `Đã lưu cấu hình, áp dụng từ 00:00 ngày ${scheduleEffectiveDate.format('DD/MM/YYYY')}.`);
    };

    const lockPayroll = () => {
        if (!isAdmin) {
            message.error('Chỉ Admin được phép chốt bảng lương.');
            return;
        }
        if (!isPayrollDataReady) {
            message.info(packingLoadError || 'Đang tổng hợp đầy đủ dữ liệu chấm công, đóng gói và các khoản phạt. Vui lòng chờ trước khi chốt kỳ.');
            return;
        }
        if (isCurrentPeriodLocked) {
            message.warning('Kỳ này đã được chốt rồi!');
            return;
        }
        const pendingHolds = payrollData.flatMap((row: any) => (Array.isArray(row.bonusLines) ? row.bonusLines as DecidedBonusLine[] : [])
            .filter(line => line.status === 'hold')
            .map(line => ({ name: row.name as string, line })));
        const startStr = overviewDateRange[0].format('DD/MM/YYYY');
        const endStr = overviewDateRange[1].format('DD/MM/YYYY');
        // Holds no longer block the lock: employees are paid E now and each
        // open hold becomes a công nợ tạm giữ settled later (Trả lại / Trừ).
        const heldTotal = pendingHolds.reduce((sum, item) => sum + item.line.amount, 0);
        const heldByEmployee = [...pendingHolds.reduce((groups, { name, line }) => {
            const group = groups.get(name) || { name, total: 0, count: 0, due: '' };
            group.total += line.amount;
            group.count += 1;
            if (!group.due) group.due = holdDueText(line.decision);
            return groups.set(name, group);
        }, new Map<string, { name: string; total: number; count: number; due: string }>()).values()];
        Modal.confirm({
            title: 'Xác nhận chốt bảng lương',
            width: pendingHolds.length ? 540 : undefined,
            content: (
                <div>
                    <p>Xác nhận chốt và khóa bảng lương kỳ <strong>{startStr} — {endStr}</strong>?</p>
                    {pendingHolds.length > 0 && (
                        <div style={{ margin: '0 0 12px', padding: '10px 12px', border: '1px solid #ffe58f', background: '#fffbe6', borderRadius: 8 }}>
                            <div style={{ marginBottom: 6 }}>Còn <b>{pendingHolds.length} khoản tạm giữ · {fmt(heldTotal)}</b>:</div>
                            <ul style={{ paddingLeft: 18, margin: '0 0 6px' }}>
                                {heldByEmployee.map(group => <li key={group.name}>{group.name}: <b>{fmt(group.total)}</b> ({group.count} khoản{group.due ? ` · ${group.due}` : ''})</li>)}
                            </ul>
                            <div style={{ fontSize: 13, color: '#6b5100' }}>Nhân viên được thanh toán ngay phần thực lĩnh. Khoản tạm giữ chuyển thành <b>công nợ tạm giữ</b>, xử lý sau bằng Trả lại (chuyển khoản riêng) hoặc Trừ.</div>
                        </div>
                    )}
                    <p style={{ color: '#ff4d4f', fontSize: 13 }}>Sau khi chốt, dữ liệu kỳ này sẽ bị khóa. Admin cần mở khóa trước khi chỉnh sửa.</p>
                </div>
            ),
            okText: pendingHolds.length ? 'Chốt & ghi nợ tạm giữ' : 'Chốt & Khóa',
            cancelText: 'Hủy',
            okType: 'primary',
            onOk: async () => {
                try {
                    const api = (window as any).electronAPI;
                    if (!api?.attendance?.updatePayrollLock || !api.attendance.getPayrollIncomeSettings) {
                        throw new Error('Ứng dụng chưa có API khóa bảng lương an toàn. Vui lòng khởi động lại app.');
                    }
                    const lockSince = getPackingLoadStart(overviewDateRange[0]).startOf('day').valueOf();
                    const lockUntil = overviewDateRange[1].endOf('day').valueOf();
                    const lockPackingKey = `${lockSince}-${lockUntil}`;
                    // The overview already loaded a detail snapshot in most
                    // sessions.  Reuse it for the frozen payroll snapshot;
                    // only cold-cache sessions need another Supabase read.
                    const cachedDetailPacking = packingOrderCacheRef.current.get(lockPackingKey);
                    const periodKey = overviewDateRange[0].format('YYYY-MM');
                    const [freshPackingLogs, freshSalesBonusSummary, incomeResult] = await Promise.all([
                        cachedDetailPacking
                            ? Promise.resolve(cachedDetailPacking)
                            : loadPackingOrders(getPackingLoadStart(overviewDateRange[0]).toISOString(), { strict: true, range: overviewDateRange }),
                        loadSalesBonusSummary(overviewDateRange, { force: true }),
                        api.attendance.getPayrollIncomeSettings({ periodKey }),
                    ]);
                    if (!incomeResult?.success || incomeResult.data?.periodKey !== periodKey || incomeResult.data.locked) {
                        throw new Error(incomeResult?.error || 'Không xác nhận được cài đặt doanh số của kỳ lương.');
                    }
                    const incomeSettings: PayrollIncomeSettings = incomeResult.data;
                    const freshOverrides = applyPayrollIncomeSettings(payrollOverrides, incomeSettings);
                    const freshOverviewPackingLogs = freshPackingLogs.filter(o => inOverviewRange(o.timestamp));
                    const snapshottedPackingLogs = freshOverviewPackingLogs.map(order => snapshotPackingOrder(order, packingCommission));
                    const freshPayrollRows = buildPayrollDataFromPackingLogs(freshPackingLogs, freshSalesBonusSummary, freshOverrides);
                    const freshWeeklyBonuses = buildPackingWeeklyResults(freshPackingLogs, employees, packingRewardNow, employmentEndDates)
                        .map(result => packingWeeklyResultToBonus(result, employmentEndDates))
                        .filter((bonus): bonus is BonusRecord => Boolean(bonus) && inOverviewRange(bonus.date));
                    const manualBonusIds = new Set(liveOverviewBonusesWithWeekly.map(bonus => bonus.id));
                    const snapshottedBonuses = [...liveOverviewBonusesWithWeekly, ...freshWeeklyBonuses.filter(bonus => !manualBonusIds.has(bonus.id))];
                    const capturedAt = new Date().toISOString();
                    const newLock: LockedPeriod = {
                        id: 'lock-' + Date.now(),
                        start: overviewDateRange[0].startOf('day').toISOString(),
                        end: overviewDateRange[1].endOf('day').toISOString(),
                        lockedAt: capturedAt,
                        lockedBy: currentUser,
                        payrollSnapshot: {
                            version: 1,
                            capturedAt,
                            capturedBy: currentUser,
                            rows: freshPayrollRows,
                            packingLogs: snapshottedPackingLogs,
                            fines: liveOverviewFines,
                            bonuses: snapshottedBonuses,
                            sourceSummary: {
                                packingOrderCount: snapshottedPackingLogs.length,
                                packingTotalUnits: snapshottedPackingLogs.reduce((sum, order) => sum + calcPacksFromItems(order.items, order.timestamp), 0),
                                salesBonusSummary: freshSalesBonusSummary,
                            },
                        },
                    };
                    const result = await api.attendance.updatePayrollLock({
                        action: 'lock', lock: newLock, expectedIncomeRecipientsRevision: incomeSettings.revision,
                    });
                    if (!result?.success || !Array.isArray(result.data?.lockedPeriods)) {
                        throw new Error(result?.error || 'Không thể lưu snapshot kỳ lương. Kỳ chưa được khóa.');
                    }
                    const nextLockedPeriods = result.data.lockedPeriods as LockedPeriod[];
                    const persistedLock = nextLockedPeriods.find(item =>
                        item.start === newLock.start && item.end === newLock.end
                    );
                    // The backend stores the frozen statement separately from
                    // lock metadata. Reuse the just-captured snapshot locally
                    // so the newly locked overview needs no second download.
                    if (persistedLock && newLock.payrollSnapshot) {
                        lockedPayrollSnapshotCache.set(
                            buildLockedPayrollSnapshotKey(persistedLock.start, persistedLock.end),
                            { lockIdentity: getLockedPeriodIdentity(persistedLock), snapshot: newLock.payrollSnapshot },
                        );
                    }
                    setLockedPeriods(nextLockedPeriods);
                    setPayrollOverrides(previous => applyPayrollIncomeSettings(previous, incomeSettings));
                    if (latestSnapshotRef.current) {
                        latestSnapshotRef.current = { ...(latestSnapshotRef.current as Record<string, any>), lockedPeriods: nextLockedPeriods };
                    }
                    message.success(`Đã chốt bảng lương kỳ ${startStr} — ${endStr}!`);
                } catch (error: any) {
                    message.error(error?.message || 'Không thể chốt bảng lương. Dữ liệu chưa bị thay đổi.');
                }
            },
        });
    };

    const unlockPayroll = () => {
        Modal.confirm({
            title: 'Mở khóa kỳ lương',
            content: `Mở khóa kỳ ${overviewDateRange[0].format('DD/MM/YYYY')} — ${overviewDateRange[1].format('DD/MM/YYYY')}? Nhân viên sẽ có thể chỉnh sửa lại.`,
            okText: 'Mở khóa',
            cancelText: 'Hủy',
            okType: 'primary',
            onOk: async () => {
                try {
                    const api = (window as any).electronAPI;
                    if (!api?.attendance?.updatePayrollLock) {
                        throw new Error('Ứng dụng chưa có API mở khóa bảng lương an toàn. Vui lòng khởi động lại app.');
                    }
                    const result = await api.attendance.updatePayrollLock({
                        action: 'unlock',
                        start: currentLockedPeriod?.start,
                        end: currentLockedPeriod?.end,
                    });
                    if (!result?.success || !Array.isArray(result.data?.lockedPeriods)) {
                        throw new Error(result?.error || 'Không thể mở khóa kỳ lương.');
                    }
                    const nextLockedPeriods = result.data.lockedPeriods as LockedPeriod[];
                    if (currentLockedPeriod) {
                        lockedPayrollSnapshotCache.delete(
                            buildLockedPayrollSnapshotKey(currentLockedPeriod.start, currentLockedPeriod.end),
                        );
                    }
                    setLockedPeriods(nextLockedPeriods);
                    if (latestSnapshotRef.current) {
                        latestSnapshotRef.current = { ...(latestSnapshotRef.current as Record<string, any>), lockedPeriods: nextLockedPeriods };
                    }
                    message.success('Đã mở khóa kỳ lương!');
                } catch (error: any) {
                    message.error(error?.message || 'Không thể mở khóa kỳ lương. Dữ liệu chưa bị thay đổi.');
                }
            },
        });
    };

    // ============================================
    // TAB 1: TỔNG QUÁT
    // ============================================
    const renderOverview = () => {
        if (!isCurrentPeriodLocked && overviewAttendanceLoadError) {
            return (
                <Alert
                    type="error"
                    showIcon
                    message="Chưa tải được dữ liệu điểm danh"
                    description="Hệ thống đã tạm dừng tính khấu trừ nghỉ để tránh hiển thị sai lương."
                    action={<Button size="small" onClick={() => void fetchMonthLogs()}>Thử lại</Button>}
                />
            );
        }

        // Nhân viên chỉ xem bảng lương cá nhân theo layout riêng; quản trị vẫn
        // dùng bảng tổng hợp nhiều nhân viên bên dưới.
        if (!isAdmin) {
            const employee = currentEmployeePayroll || privatePayrollData[0];
            if (!employee) {
                return (
                    <div className="att-staff-overview-state">
                        <UserOutlined />
                        <strong>Chưa tìm thấy hồ sơ lương cá nhân</strong>
                        <span>Vui lòng liên hệ quản trị viên để liên kết tài khoản với hồ sơ nhân viên.</span>
                    </div>
                );
            }

            const employeeFines = overviewFines
                .filter(fine => fine.empId === employee.id)
                .sort((a, b) => dayjs(a.date || 0).valueOf() - dayjs(b.date || 0).valueOf());
            const employeeBonuses = overviewBonuses
                .filter(bonus => bonus.empId === employee.id)
                .sort((a, b) => dayjs(a.date || 0).valueOf() - dayjs(b.date || 0).valueOf());
            const attendanceReward = attendanceRewardSummaries.find(summary => summary.employeeId === employee.id);
            const attendanceWaiverTarget = attendanceReward?.waiver.streakDays || attendanceRewardConfig?.waiverStreakDays || 7;
            const attendanceMonthlyTarget = attendanceReward?.monthly.targetDays || 24;
            const attendanceWaiverMarkerPercent = Math.min(70, (attendanceWaiverTarget / Math.max(1, attendanceMonthlyTarget)) * 100);
            const attendanceStreak = attendanceReward?.currentStreak || 0;
            const attendanceOnTimeDays = attendanceReward?.monthly.onTimeDays || 0;
            const attendanceRoadmapPercent = attendanceStreak < attendanceWaiverTarget
                ? (attendanceStreak / Math.max(1, attendanceWaiverTarget)) * attendanceWaiverMarkerPercent
                : attendanceWaiverMarkerPercent + (
                    Math.max(0, attendanceOnTimeDays - attendanceWaiverTarget)
                    / Math.max(1, attendanceMonthlyTarget - attendanceWaiverTarget)
                ) * (100 - attendanceWaiverMarkerPercent);
            const waiverUpgradeTarget = attendanceReward?.waiver?.upgradeStreakDays || attendanceRewardConfig?.waiverUpgradeStreakDays || 15;
            const waiverUpgradeMinutes = attendanceReward?.waiver?.upgradeLateMaxMinutes || attendanceRewardConfig?.waiverUpgradeLateMaxMinutes || 20;
            const attendanceRewardNotice = attendanceReward?.waiver?.revoked
                ? {
                    tone: 'is-used',
                    eyebrow: 'QUYỀN LỢI TRONG KỲ',
                    title: 'Lượt miễn phạt đã bị thu hồi',
                    detail: 'Quản lý đã thu hồi lượt miễn của kỳ này; khoản phạt được tính lại.',
                    minutes: attendanceReward.waiver.lateMaxMinutes,
                }
                : attendanceReward?.waiver?.used
                ? {
                    tone: 'is-used',
                    eyebrow: 'QUYỀN LỢI TRONG KỲ',
                    title: 'Lượt miễn phạt đã sử dụng',
                    detail: 'Không phát sinh thêm lượt mới trong cùng kỳ.',
                    minutes: attendanceReward.waiver.lateMaxMinutes,
                }
                : attendanceReward?.waiver?.upgraded
                    ? {
                        tone: 'is-premium',
                        eyebrow: 'ĐẶC QUYỀN ĐÃ NÂNG CẤP',
                        title: '1 lượt đi muộn miễn phạt',
                        detail: 'Nếu sử dụng, chuỗi đúng giờ sẽ bắt đầu lại.',
                        minutes: waiverUpgradeMinutes,
                    }
                    : attendanceReward?.waiver?.eligible
                        ? {
                            tone: 'is-earned',
                            eyebrow: 'QUYỀN LỢI ĐÃ MỞ KHÓA',
                            title: '1 lượt đi muộn miễn phạt',
                            detail: `Còn ${Math.max(1, waiverUpgradeTarget - attendanceStreak)} ngày đúng giờ để nâng lên ${waiverUpgradeMinutes} phút.`,
                            minutes: attendanceReward.waiver.lateMaxMinutes,
                        }
                        : {
                            tone: 'is-progress',
                            eyebrow: 'MỤC TIÊU TIẾP THEO',
                            title: `Còn ${Math.max(1, attendanceWaiverTarget - attendanceStreak)} ngày đúng giờ`,
                            detail: `Mở khóa 1 lượt miễn phạt tối đa ${attendanceRewardConfig?.waiverLateMaxMinutes || 15} phút.`,
                            minutes: null,
                        };
            const periodLabel = overviewDateRange[0].isSame(overviewDateRange[1], 'month')
                ? `Tháng ${overviewDateRange[0].format('MM/YYYY')}`
                : `${overviewDateRange[0].format('DD/MM/YYYY')} — ${overviewDateRange[1].format('DD/MM/YYYY')}`;
            const detailPopover = (hint: string, items: Array<{ label: string; amount: number }>, total: number, positive: boolean) => (
                <div className="att-staff-breakdown-popover">
                    <div className="att-staff-popover-hint">{hint}</div>
                    <div className="att-staff-popover-items">
                        {items.length > 0 ? items.map((item, index) => (
                            <div className="att-staff-popover-item" key={`${item.label}-${index}`}>
                                <span>{item.label}</span>
                                <strong className={positive ? 'is-positive' : 'is-negative'}>{positive ? '+' : '-'} {fmt(Math.abs(item.amount))}</strong>
                            </div>
                        )) : <span>Không có phát sinh trong kỳ.</span>}
                    </div>
                    <div className="att-staff-popover-total">
                        <span>Tổng</span>
                        <strong className={positive ? 'is-positive' : 'is-negative'}>{positive ? '+' : '-'} {fmt(Math.abs(total))}</strong>
                    </div>
                    <div className="att-staff-popover-action"><EyeOutlined /> Xem phiếu lương chi tiết bên dưới</div>
                </div>
            );
            // Staff view: A + B − C − D − E = F, with leave days (D) kept apart
            // from fines (C). The amounts are the payslip summary's.
            const staffSummary = buildPayslipSummary(employee);
            const staffLeave = Math.max(0, Number(employee.leaveDeduction) || 0);
            const staffPenaltyTotal = staffSummary.deductionTotal - staffLeave;
            const fineLabel = (fine: FineRecord) => `${(isCurrentPeriodLocked ? fine.date : finePeriodDate(fine)) ? dayjs(isCurrentPeriodLocked ? fine.date : finePeriodDate(fine)).format('DD/MM') : 'Không ngày'} · ${fine.type || 'Phạt'}${fine.detail ? ` · ${isCurrentPeriodLocked ? fine.detail : fineDisplayDetail(fine)}` : ''}`;
            const rows: Array<{ letter: string; label: string; note: string; value: number; positive: boolean; hold?: boolean; ready: boolean; items: Array<{ label: string; amount: number }> }> = [
                {
                    letter: 'A',
                    label: 'Lương cơ bản',
                    note: employee.type === 'Seasonal' ? `${employee.shifts || 0} ca đã ghi nhận` : 'Theo mức lương tháng',
                    value: staffSummary.base,
                    positive: true,
                    ready: isBaseSalaryAmountReady(employee),
                    items: [{ label: 'Lương cơ bản', amount: staffSummary.base }],
                },
                {
                    letter: 'B',
                    label: 'Thưởng',
                    note: staffSummary.bonusItems.length
                        ? staffSummary.bonusItems.map(item => item.count > 1 ? `${item.label} (${item.count} lần)` : item.label).join(' · ')
                        : 'Không có thưởng trong kỳ',
                    value: staffSummary.bonusTotal,
                    positive: true,
                    ready: isPackingAmountReady && isBonusAmountReady,
                    items: staffSummary.bonusItems.map(item => ({ label: item.count > 1 ? `${item.label} (${item.count} lần)` : item.label, amount: item.amount })),
                },
                {
                    letter: 'C',
                    label: 'Phạt / khấu trừ',
                    note: [
                        employeeFines.length > 0 ? `${employeeFines.length} khoản phạt` : '',
                        staffSummary.deductedItems.length > 0 ? `${staffSummary.deductedItems.length} khoản thưởng bị trừ` : '',
                    ].filter(Boolean).join(' · ') || 'Không có khấu trừ',
                    value: staffPenaltyTotal,
                    positive: false,
                    ready: isFineAmountReady,
                    items: [
                        ...employeeFines.map(fine => ({ label: fineLabel(fine), amount: fine.amount || 0 })),
                        ...staffSummary.otherDeductions.filter(item => item.label !== 'Khấu trừ nghỉ').map(item => ({ label: item.label, amount: item.amount })),
                        ...staffSummary.deductedItems.map(item => ({ label: `Thưởng bị trừ: ${item.label}${item.note ? ` · ${item.note}` : ''}`, amount: item.amount })),
                    ],
                },
                {
                    letter: 'D',
                    label: 'Nghỉ',
                    note: staffLeave > 0 ? `Nghỉ ${employee.absentDays || 0} ngày · trừ lương những ngày nghỉ` : 'Không nghỉ ngày nào',
                    value: staffLeave,
                    positive: false,
                    ready: isLeaveAmountReady,
                    items: staffLeave > 0 ? [{ label: `Nghỉ ${employee.absentDays || 0} ngày (tính theo ca)`, amount: staffLeave }] : [],
                },
                {
                    letter: 'E',
                    label: 'Tạm giữ',
                    note: (() => {
                        const open = staffSummary.heldItems.filter(item => item.state === 'open' || item.state === 'overdue');
                        const released = staffSummary.heldItems.filter(item => item.state === 'released');
                        const deducted = staffSummary.heldItems.filter(item => item.state === 'deducted');
                        if (!staffSummary.heldItems.length) return 'Không có khoản tạm giữ';
                        return [
                            open.length ? `Công ty đang tạm giữ ${fmt(open.reduce((sum, item) => sum + item.amount, 0))}${(() => {
                                // Stage of the oldest open hold: 100% / 50% / lost.
                                const oldest = ((employee.bonusLines || []) as DecidedBonusLine[])
                                    .filter(line => line.status === 'hold' && line.decision && !line.decision.resolution)
                                    .map(line => line.decision!)
                                    .sort((x, y) => String(x.decidedAt || '').localeCompare(String(y.decidedAt || '')))[0];
                                return oldest ? ` · ${holdDueText(oldest)}` : ' — hoàn thành để được nhận';
                            })()}` : '',
                            released.length ? `Đã trả lại riêng ${fmt(released.reduce((sum, item) => sum + item.amount, 0))}` : '',
                            deducted.length ? `Đã trừ ${fmt(deducted.reduce((sum, item) => sum + item.amount, 0))}` : '',
                        ].filter(Boolean).join(' · ');
                    })(),
                    value: staffSummary.held,
                    positive: false,
                    hold: true,
                    ready: isBonusAmountReady,
                    items: staffSummary.heldItems.map(item => ({ label: `${item.label}${item.note ? ` · ${item.note}` : ''}`, amount: item.amount })),
                },
            ];
            return (
                <>
                <div className="att-staff-overview">
                    <div className="att-staff-editorial">
                        <aside className="att-staff-sidebar">
                            <div className="att-staff-period">
                                <span>Kỳ lương</span>
                                <strong>{periodLabel}</strong>
                            </div>

                            <div className="att-staff-person">
                                <span>Nhân viên</span>
                                <strong>{employee.name}</strong>
                                <small>@{employee.username || 'chưa liên kết'} · {employee.type === 'Seasonal' ? 'Thời vụ' : 'Chính thức'}</small>
                            </div>

                            <div className="att-staff-status">
                                <span>Trạng thái kỳ lương</span>
                                <strong className={isCurrentPeriodLocked ? 'is-locked' : 'is-open'}>{isCurrentPeriodLocked ? 'Đã chốt' : 'Đang tổng hợp'}</strong>
                            </div>

                            <div className="att-staff-stat-list">
                                <div><strong>{employee.packTotalUnits || 0}</strong><span>gói</span></div>
                                <div><strong>{employee.packOrderCount || 0}</strong><span>đơn</span></div>
                                <div className={employeeFines.length > 0 ? 'has-warning' : ''}><strong>{employeeFines.length}</strong><span>khoản phạt</span></div>
                            </div>

                            <div className={`att-reward-progress ${attendanceReward?.badgeUnlocked ? 'is-unlocked' : ''}`}>
                                <div className="att-reward-compact-roadmap" aria-label="Các mốc thưởng chuyên cần">
                                    <div className="att-reward-compact-roadmap__track">
                                        <i style={{ width: `${Math.min(100, Math.max(0, attendanceRoadmapPercent))}%` }} />
                                        <span className={`is-waiver ${attendanceReward?.waiver?.eligible ? 'is-achieved' : ''}`} style={{ left: `${attendanceWaiverMarkerPercent}%` }}><ClockCircleOutlined /></span>
                                        <span className={`is-reward ${attendanceReward?.monthly.qualified ? 'is-achieved' : ''}`}><TrophyOutlined /></span>
                                    </div>
                                    <div className="att-reward-compact-roadmap__labels">
                                        <span><strong>{attendanceWaiverTarget} ngày</strong><small>Miễn 1 phạt nhẹ</small></span>
                                        <span><strong>{attendanceMonthlyTarget}/{attendanceReward?.monthly.scheduledDays || 26}</strong><small>Thưởng {fmt(attendanceRewardConfig?.monthlyRewardAmount || 200000)}</small></span>
                                    </div>
                                </div>
                                <small>{attendanceReward?.monthly.eligibleEmployee === false
                                    ? 'Không áp dụng thưởng tháng cho nhân viên thời vụ'
                                    : `${attendanceReward?.monthly.onTimeDays || 0}/${attendanceReward?.monthly.targetDays || 24} ngày đúng giờ · ${attendanceReward?.monthly.qualified ? `Đủ điều kiện +${fmt(attendanceReward.monthly.rewardAmount)}` : `Mục tiêu +${fmt(attendanceRewardConfig?.monthlyRewardAmount || 200000)}`}`}</small>
                            </div>

                            <div className={`att-staff-attendance-notice ${attendanceRewardNotice.tone}`} role="status">
                                <span className="att-staff-attendance-notice__medal" aria-hidden="true"><CrownOutlined /></span>
                                <span className="att-staff-attendance-notice__copy">
                                    <small>{attendanceRewardNotice.eyebrow}</small>
                                    <strong>{attendanceRewardNotice.title}</strong>
                                    <span>{attendanceRewardNotice.detail}</span>
                                </span>
                                {attendanceRewardNotice.minutes && <span className="att-staff-attendance-notice__limit">
                                    <strong>{attendanceRewardNotice.minutes}</strong>
                                    <small>PHÚT</small>
                                </span>}
                            </div>

                            <span className="att-staff-updated">Dữ liệu theo kỳ đang chọn</span>
                        </aside>

                        <main className="att-staff-main">
                            <div className="att-staff-net-pay">
                                <div className="att-staff-net-pay__amount">
                                    <span>Thực nhận</span>
                                    <strong>{renderPayrollAmount(employee.finalSalary || 0, isPayrollDataReady)}</strong>
                                </div>
                                <div className={`att-staff-achievement-chip ${attendanceReward?.badgeUnlocked ? 'is-unlocked is-image' : 'is-locked'}`} aria-label={attendanceReward?.badgeUnlocked ? `Huy hiệu đúng giờ đã đạt với ${attendanceReward.currentStreak} ngày liên tiếp` : 'Tiến độ mở huy hiệu đúng giờ'}>
                                    {attendanceReward?.badgeUnlocked ? (
                                        <>
                                            <img className="att-staff-achievement-chip__asset" src={attendanceBadgeMinimalSeal} alt="" aria-hidden="true" />
                                            <span className="att-staff-achievement-chip__copy att-staff-achievement-chip__copy--image">
                                                <strong>Đúng giờ</strong>
                                                <small>{attendanceReward.currentStreak} ngày liên tiếp</small>
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span className="att-staff-achievement-chip__icon" aria-hidden="true"><Medal weight="fill" /></span>
                                            <span className="att-staff-achievement-chip__copy">
                                                <strong>Đúng giờ</strong>
                                                <small>{`${attendanceReward?.currentStreak || 0}/${attendanceReward?.badgeStreakDays || 3} ngày`}</small>
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>

                            <div className="att-staff-breakdown">
                                {rows.map(row => (
                                    <button
                                        key={row.label}
                                        type="button"
                                        className={`att-staff-breakdown-row ${row.positive ? 'is-positive' : 'is-negative'}${row.hold ? ' is-hold' : ''}`}
                                        onClick={() => setStaffBreakdownDetail(row)}
                                        aria-label={`Xem chi tiết ${row.label}`}
                                    >
                                        <div className="att-staff-row-copy">
                                            <strong>{row.letter}. {row.label}</strong>
                                            <span>{row.note}</span>
                                        </div>
                                        <Tooltip title={row.ready ? undefined : 'Số tạm tính; hệ thống vẫn đang bổ sung dữ liệu nền'}>
                                            <div className={`att-staff-row-value${row.ready ? '' : ' att-money-pending'}`}>
                                                {row.positive ? '+' : '−'} {fmt(Math.abs(row.value))}
                                                {!row.ready && <SyncOutlined spin aria-label="Đang cập nhật" />}
                                                <EyeOutlined className="att-staff-row-value-icon" />
                                            </div>
                                        </Tooltip>
                                    </button>
                                ))}
                            </div>

                            <div className="att-staff-footer">
                                <div className="att-staff-summary" aria-label="Tổng kết thực nhận">
                                    {[
                                        { letter: 'A', label: 'Lương cơ bản', value: fmt(staffSummary.base), tone: '' },
                                        { letter: 'B', label: 'Thưởng', value: `+ ${fmt(staffSummary.bonusTotal)}`, tone: 'is-positive' },
                                        { letter: 'C', label: 'Phạt / khấu trừ', value: `− ${fmt(staffPenaltyTotal)}`, tone: 'is-negative' },
                                        { letter: 'D', label: 'Nghỉ', value: `− ${fmt(staffLeave)}`, tone: 'is-negative' },
                                        { letter: 'E', label: 'Tạm giữ', value: `− ${fmt(staffSummary.held)}`, tone: 'is-hold' },
                                    ].map(line => (
                                        <div key={line.letter} className={`att-staff-summary-row ${line.tone}`}>
                                            <b>{line.letter}</b><span>{line.label}</span><strong>{line.value}</strong>
                                        </div>
                                    ))}
                                    <div className="att-staff-summary-row is-total">
                                        <b>F</b><span>Thực nhận = A + B − C − D − E</span><strong>{fmt(employee.finalSalary || 0)}</strong>
                                    </div>
                                </div>
                                <div className="att-staff-footer-actions">
                                    <Button type="primary" icon={<FileTextOutlined />} disabled={!canOpenPayslip} onClick={() => { setPayslipEditMode(false); setPayslipPdfDetailOpen(true); setPayslipModal(employee); }}>Xem phiếu lương</Button>
                                    {(() => {
                                        if (!isCurrentPeriodLocked) return <span className="att-staff-confirm-note">Chờ quản lý chốt lương để xác nhận</span>;
                                        const confirmation = payslipConfirmationState(employee);
                                        if (confirmation.state === 'confirmed') return <Tag color="success" icon={<CheckCircleOutlined />} className="att-staff-confirm-tag">Đã xác nhận {dayjs(confirmation.record!.confirmedAt).format('DD/MM HH:mm')}</Tag>;
                                        const isOwnRow = matchesCurrentUserPayrollRow(employee);
                                        return <Tooltip title={isOwnRow ? undefined : 'Chỉ chính nhân viên này mới xác nhận được phiếu lương của mình.'}>
                                            <Button className="att-staff-confirm-btn" icon={<CheckCircleOutlined />} loading={confirmingPayslip} disabled={!isOwnRow || !isPayrollDataReady}
                                                onClick={() => confirmOwnPayslip(employee, staffSummary.heldItems.filter(item => item.state === 'open' || item.state === 'overdue').reduce((sum, item) => sum + item.amount, 0))}>
                                                {confirmation.state === 'stale' ? 'Xác nhận lại lương' : 'Xác nhận đúng lương'}
                                            </Button>
                                        </Tooltip>;
                                    })()}
                                </div>
                            </div>
                        </main>
                    </div>
                </div>
                <Modal
                    open={Boolean(staffBreakdownDetail)}
                    title={staffBreakdownDetail ? `Chi tiết ${staffBreakdownDetail.label.toLowerCase()}` : 'Chi tiết'}
                    footer={null}
                    width={760}
                    className="att-staff-detail-modal"
                    centered
                    destroyOnHidden
                    onCancel={() => setStaffBreakdownDetail(null)}
                >
                    {staffBreakdownDetail && detailPopover(
                        staffBreakdownDetail.note,
                        staffBreakdownDetail.items,
                        staffBreakdownDetail.value,
                        staffBreakdownDetail.positive,
                    )}
                </Modal>
                </>
            );
        }

        const totalBaseSalary = privatePayrollData.reduce((sum, item) => sum + (item.salaryBase || 0), 0);
        const totalPackIncome = privatePayrollData.reduce((sum, item) => sum + (item.packIncome || 0), 0);
        const totalBonus = privatePayrollData.reduce((sum, item) => sum + (item.totalBonus || 0), 0);
        const totalFines = privatePayrollData.reduce((sum, item) => sum + (item.myFines || 0), 0);
        const totalLeaveDeduction = privatePayrollData.reduce((sum, item) => sum + (item.leaveDeduction || 0), 0);
        const totalFinalSalary = privatePayrollData.reduce((sum, item) => sum + (item.finalSalary || 0), 0);
        return (
        <div className="att-table-card att-overview-table-card">
            <Table
                className="att-overview-table"
                dataSource={privatePayrollData.map(d => ({ ...d, key: d.id }))}
                pagination={false}
                size="middle"
                tableLayout="fixed"
                rowClassName={() => 'att-overview-row'}
                summary={() => (
                    <Table.Summary fixed>
                        <Table.Summary.Row className="att-overview-total-row">
                            <Table.Summary.Cell index={0} colSpan={2} className="att-overview-total-label-cell">
                                <span className="att-overview-total-label">
                                    Tổng cộng
                                </span>
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={2} align="right" className="att-overview-total-cell">
                                {renderPendingValue(fmt(totalBaseSalary), allBaseSalaryReady, 'att-overview-total-value-base')}
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={3} align="right" className="att-overview-total-cell">
                                {renderPendingValue(`+ ${fmt(totalPackIncome)}`, isPackingAmountReady, 'att-overview-total-value-pack')}
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={4} align="right" className="att-overview-total-cell">
                                {renderPendingValue(`+ ${fmt(totalBonus)}`, isBonusAmountReady, 'att-overview-total-value-bonus')}
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={5} align="right" className="att-overview-total-cell">
                                <span className="att-overview-total-value-fine">
                                    {renderFineAmount(totalFines, isFineAmountReady, 'att-overview-total-value-fine')}
                                </span>
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={6} align="right" className="att-overview-total-cell-final">
                                {renderPendingValue(formatDeductionAmount(totalLeaveDeduction), isLeaveAmountReady, 'att-overview-total-value-fine')}
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={7} colSpan={2} align="right" className="att-overview-total-cell-final">
                                <span className="att-overview-total-money">
                                    {renderOverviewTotalAmount(totalFinalSalary, isPayrollDataReady)}
                                </span>
                            </Table.Summary.Cell>
                        </Table.Summary.Row>
                    </Table.Summary>
                )}
                columns={[
                    {
                        title: 'Nhân viên', dataIndex: 'name', key: 'name', width: '16%', className: 'att-overview-cell att-overview-cell--employee',
                        render: (name: string) => <div className="att-overview-employee"><span className="att-emp-name">{name}</span></div>,
                    },
                    {
                        title: 'Loại', dataIndex: 'type', key: 'type', width: '8%', align: 'center' as const, className: 'att-overview-cell att-overview-cell--type',
                        render: (t: string) => (
                            <>
                                <span className={`att-overview-full-only ${t === 'Official' ? 'att-tag-green' : 'att-tag-orange'}`}>
                                    {t === 'Official' ? 'CT' : 'TV'}
                                </span>
                                <Tooltip title={t === 'Official' ? 'Nhân viên chính thức' : 'Nhân viên thời vụ'}>
                                    <span className={`att-overview-compact-only att-overview-type-icon ${t === 'Official' ? 'is-official' : 'is-seasonal'}`} aria-label={t === 'Official' ? 'Chính thức' : 'Thời vụ'}>
                                        {t === 'Official' ? <SafetyCertificateOutlined /> : <ClockCircleOutlined />}
                                    </span>
                                </Tooltip>
                            </>
                        ),
                    },
                    {
                        title: 'Lương cơ bản', dataIndex: 'salaryBase', key: 'base', align: 'right' as const, width: '11%', className: 'att-overview-cell att-overview-cell--base',
                        render: (v: number, r: any) => renderPendingValue(fmt(v), isBaseSalaryAmountReady(r), 'att-money-gray'),
                    },
                    {
                        title: 'Thưởng đóng gói', dataIndex: 'packIncome', key: 'pack', align: 'right' as const, width: '12%', className: 'att-overview-cell att-overview-cell--pack',
                        render: (v: number, r: any) => <Tooltip title={`${r.packTotalUnits || 0} gói · tính theo mức Dễ / Trung bình / Cao`}><span>{renderPendingValue(`+ ${fmt(v)}`, isPackingAmountReady, 'att-money-emerald')}</span></Tooltip>,
                    },
                    {
                        title: 'Thưởng', dataIndex: 'totalBonus', key: 'bonus', align: 'right' as const, width: '9%', className: 'att-overview-cell att-overview-cell--bonus',
                        render: (v: number, r: any) => {
                            const value = renderPendingValue(`+ ${fmt(v)}`, isBonusAmountReady, 'att-money-emerald');
                            if (!isBonusAmountReady) return value;
                            const groups = summarizeBonusItems(accruedBonusItems(overviewBonuses, Number(r.id), r.employmentEndDate));
                            return (
                                <Tooltip title={
                                    <div className="att-bonus-tip">
                                        {groups.map(group => <div key={group.type}><span>{group.type}{group.count > 1 ? ` (${group.count} lần)` : ''}</span><b>+{fmt(group.amount)}</b></div>)}
                                        {(() => {
                                            const lines: DecidedBonusLine[] = Array.isArray(r.bonusLines) ? r.bonusLines : [];
                                            const sales = lines.find(line => line.key === SALES_LINE_KEY)?.amount ?? r.salesBonus;
                                            const others = lines.filter(line => line.key !== PACKING_LINE_KEY);
                                            const held = others.filter(line => line.status === 'hold').reduce((sum, line) => sum + line.amount, 0);
                                            const deducted = others.filter(line => line.status === 'deduct').reduce((sum, line) => sum + line.amount, 0);
                                            return <>
                                                {sales > 0 && <div><span>Thưởng doanh số {(activeSalesBonusSummary.rate * 100).toLocaleString('vi-VN')}%</span><b>+{fmt(sales)}</b></div>}
                                                {!groups.length && !(sales > 0) && <div><span>Không có khoản thưởng trong kỳ</span></div>}
                                                {held > 0 && <div><span>Tạm giữ</span><b>-{fmt(held)}</b></div>}
                                                {deducted > 0 && <div><span>Bị trừ</span><b>-{fmt(deducted)}</b></div>}
                                            </>;
                                        })()}
                                        <div className="att-bonus-tip-total"><span>Tổng</span><b>+{fmt(v)}</b></div>
                                        <small>Bấm để xem từng khoản</small>
                                    </div>
                                }>
                                    <button type="button" className="att-bonus-cell" aria-label={`Xem chi tiết thưởng của ${r.name}`} onClick={() => setBonusDetailRow(r)}>{value}</button>
                                </Tooltip>
                            );
                        },
                    },
                    {
                        title: 'Phạt', dataIndex: 'myFines', key: 'fine', align: 'right' as const, width: '9%', className: 'att-overview-cell att-overview-cell--fine',
                        render: (v: number) => renderFineAmount(v, isFineAmountReady),
                    },
                    {
                        title: 'Nghỉ', dataIndex: 'leaveDeduction', key: 'leaveDeduction', align: 'right' as const, width: '8%', className: 'att-overview-cell att-overview-cell--leave',
                        render: (v: number, r: any) => (
                            <Tooltip title={r.absentDays > 0 ? `${r.absentDays} ngày/ca nghỉ đã tính` : 'Không có khoản trừ nghỉ'}>
                                {renderPendingValue(formatDeductionAmount(v), isLeaveAmountReady, 'att-money-red')}
                            </Tooltip>
                        ),
                    },
                    {
                        title: 'Tổng lương', dataIndex: 'finalSalary', key: 'final', align: 'right' as const, width: '12%', className: 'att-overview-cell att-overview-cell--final',
                        render: (v: number) => renderPayrollAmount(v, isPayrollDataReady),
                    },
                    ...(isCurrentPeriodLocked ? [{
                        title: `Xác nhận (${payrollData.filter((row: any) => payslipConfirmationState(row).state === 'confirmed').length}/${payrollData.length})`,
                        key: 'confirm', align: 'center' as const, width: '12%', className: 'att-overview-cell',
                        render: (_: any, record: any) => {
                            const confirmation = payslipConfirmationState(record);
                            if (confirmation.state === 'confirmed') return <Tag color="success" style={{ marginInlineEnd: 0 }}>Đã xác nhận {dayjs(confirmation.record!.confirmedAt).format('DD/MM HH:mm')}</Tag>;
                            if (confirmation.state === 'stale') return <Tooltip title="Phiếu lương đã thay đổi sau lần xác nhận trước."><Tag color="warning" style={{ marginInlineEnd: 0 }}>Cần xác nhận lại</Tag></Tooltip>;
                            return <Tag style={{ marginInlineEnd: 0 }}>Chưa xác nhận</Tag>;
                        },
                    }] : []),
                    {
                        title: 'Chi tiết', key: 'detail', align: 'center' as const, width: '15%', className: 'att-overview-cell att-overview-cell--action',
                        render: (_: any, record: any) => (
                            <Space size={4} wrap style={{ justifyContent: 'center' }}>
                                <Button size="small" disabled={!canOpenPayslip} icon={<EyeOutlined />} onClick={() => { setPayslipEditMode(false); setPayslipPdfDetailOpen(true); setPayslipModal(record); }}>
                                    Xem chi tiết
                                </Button>
                                {isAdmin && (
                                    <Tooltip title={isCurrentPeriodLocked ? 'Kỳ đã khóa, không sửa được.' : !isPayrollDataReady ? 'Đang tổng hợp dữ liệu lương, vui lòng chờ.' : 'Trả / Tạm giữ / Trừ các khoản thưởng của phiếu này'}>
                                        <Button size="small" disabled={!canOpenPayslip || isCurrentPeriodLocked || !isPayrollDataReady} icon={<EditOutlined />}
                                            onClick={() => { setPayslipEditMode(true); setPayslipPdfDetailOpen(true); setPayslipModal(record); }}>
                                            Sửa phiếu lương
                                        </Button>
                                    </Tooltip>
                                )}
                            </Space>
                        ),
                    },
                ]}
            />
            <div className="att-overview-responsive-total" aria-label="Tổng bảng lương">
                <div className="att-overview-responsive-total__heading">
                    <span className="att-overview-total-label">Tổng cộng</span>
                    <span>{privatePayrollData.length} nhân viên</span>
                </div>
                <div className="att-overview-responsive-total__grid">
                    <div><span>Lương cơ bản</span><strong>{renderPendingValue(fmt(totalBaseSalary), allBaseSalaryReady, 'att-overview-total-value-base')}</strong></div>
                    <div><span>Thưởng đóng gói</span><strong>{renderPendingValue(`+ ${fmt(totalPackIncome)}`, isPackingAmountReady, 'att-overview-total-value-pack')}</strong></div>
                    <div><span>Thưởng</span><strong>{renderPendingValue(`+ ${fmt(totalBonus)}`, isBonusAmountReady, 'att-overview-total-value-bonus')}</strong></div>
                    <div><span>Phạt</span><strong className="att-overview-total-value-fine">{renderFineAmount(totalFines, isFineAmountReady, 'att-overview-total-value-fine')}</strong></div>
                    <div><span>Nghỉ</span><strong>{renderPendingValue(formatDeductionAmount(totalLeaveDeduction), isLeaveAmountReady, 'att-overview-total-value-fine')}</strong></div>
                    <div className="att-overview-responsive-total__final"><span>Tổng lương</span><strong>{renderPayrollAmount(totalFinalSalary, isPayrollDataReady)}</strong></div>
                </div>
            </div>
        </div>
        );
    };

    // ============================================
    // TAB 2: ĐÓNG GÓI (TEAM)
    // ============================================
    const renderPackaging = () => {
        const unitPrice = 20;
        const { orderLogs, tableRows, leaderboard, totalOrders, totalUnits, totalIncome } = packingDashboardData;
        // Compatibility aliases for the unreachable legacy layout kept below.
        const filteredTotalSP = totalUnits;
        const filteredPackValue = totalIncome;
        const uniquePackers = 0;

        const platformColor: Record<string, string> = {
            Shopee: '#ee4d2d', TikTok: '#000000', POS: '#1890ff', Web: '#722ed1', 'Khác': '#8c8c8c',
        };
        const platformIcon: Record<string, React.ReactNode> = {
            Shopee: <ShoppingCartOutlined />, TikTok: <VideoCameraOutlined />, POS: <DollarOutlined />, Web: <GlobalOutlined />, 'Khác': <FileTextOutlined />,
        };

        const leader = leaderboard[0];
        const runnerUp = leaderboard[1];
        const rankingMascots = [packingFoxMascot, packingPandaMascot, packingTigerMascot];
        const today = dayjs().startOf('day');
        const weekStart = today.subtract((today.day() + 6) % 7, 'day');
        const weekEnd = weekStart.add(6, 'day');
        const currentWeeklyResult = liveWeeklyPackingResults.find(result => result.weekKey === weekStart.format('YYYY-MM-DD'));
        const weeklyLeader = currentWeeklyResult?.leader;
        const selectedRangeIsThisWeek = packingDateRange[0].isSame(weekStart, 'day')
            && packingDateRange[1].isSame(weekEnd, 'day');
        const selectedRangeIsFullMonth = packingDateRange[0].isSame(packingDateRange[0].startOf('month'), 'day')
            && packingDateRange[1].isSame(packingDateRange[0].endOf('month'), 'day');
        const selectedRangeLabel = selectedRangeIsThisWeek
            ? `tuần ${weekStart.format('DD/MM')}–${weekEnd.format('DD/MM/YYYY')}`
            : selectedRangeIsFullMonth
                ? `tháng ${packingDateRange[0].format('MM/YYYY')}`
                : packingDateRange[0].isSame(packingDateRange[1], 'day')
                    ? `ngày ${packingDateRange[0].format('DD/MM/YYYY')}`
                    : `${packingDateRange[0].format('DD/MM')}–${packingDateRange[1].format('DD/MM/YYYY')}`;
        const completedWeeklyAwards = packingWeeklyResults.filter(result =>
            result.completed
            && result.leader
            && result.units > 0
            && !result.weekEnd.isBefore(packingDateRange[0], 'day')
            && !result.weekEnd.isAfter(packingDateRange[1], 'day')
        );
        // Keep the previous winner visible even when the active filter is this week.
        const latestCompletedWeeklyAward = liveWeeklyPackingResults
            .filter(result => result.completed && result.leader && result.units > 0 && result.weekEnd.isBefore(weekStart, 'day'))
            .slice(-1)[0];
        const weeklyAwardsByEmployee = completedWeeklyAwards.reduce((awards, result) => {
            const employeeId = result.leader!.id;
            const employeeAwards = awards.get(employeeId) || [];
            employeeAwards.push(result);
            awards.set(employeeId, employeeAwards);
            return awards;
        }, new Map<number, PackingWeeklyResult[]>());
        const reloadPacking = () => loadPackingOrders(undefined, { range: packingDateRange, includeComparison: true, force: true });
        const renderOdometer = (value: number) => String(value || 0).padStart(3, '0').split('').map((digit, index) => (
            <span className="packing-odometer-digit" key={`${digit}-${index}`}>{digit}</span>
        ));

        return (
            <div className="packing-league">
                <section className="packing-duel" aria-label="Bảng đua số đơn đóng gói">
                    <header className="packing-duel__header">
                        <div className="packing-duel__title"><TrophyOutlined /><h3>Số đơn hàng</h3></div>
                        <button type="button" className="packing-duel__live" onClick={reloadPacking}><span /> Cập nhật realtime</button>
                    </header>

                    <div className="packing-duel__lanes">
                        {[leader, runnerUp].map((entry, index) => {
                            const maxOrders = Math.max(leader?.orderCount || 1, runnerUp?.orderCount || 1);
                            const progress = entry ? Math.max(22, Math.round(entry.orderCount / maxOrders * 91)) : 22;
                            return (
                                <article key={entry?.id || `empty-${index}`} className={`packing-duel__lane packing-duel__lane--${index === 0 ? 'leader' : 'runner'}`}>
                                    <div className="packing-duel__avatar"><img src={index === 0 ? packingRaceLeaderFox : packingRaceRunnerPanda} alt={`Linh vật Top ${index + 1}`} /></div>
                                    <div className="packing-duel__identity">
                                        <div className="packing-duel__person-row">
                                            <strong>{entry?.name || 'Chưa có dữ liệu'}</strong>
                                            <span className="packing-duel__status">{index === 0 ? <CrownOutlined /> : <ThunderboltOutlined />}{index === 0 ? 'ĐANG DẪN ĐẦU' : 'ĐANG BÁM ĐUỔI'}</span>
                                        </div>
                                        <small>@{entry?.username || '—'}</small>
                                        <div className="packing-duel__track">
                                            <span className="packing-duel__track-fill" style={{ width: `${progress}%` }}>
                                                <span className="packing-duel__chevrons">{[0, 1, 2, 3, 4].map(value => <RightOutlined key={value} />)}</span>
                                                <i />
                                            </span>
                                            <FlagOutlined className="packing-duel__flag" />
                                        </div>
                                    </div>
                                    <div className="packing-duel__score">
                                        <div><span className="packing-duel__digits" key={`${entry?.id || index}-${entry?.orderCount || 0}`}>{renderOdometer(entry?.orderCount || 0)}</span><b>đơn</b></div>
                                        <small>+1 vừa cập nhật</small>
                                    </div>
                                </article>
                            );
                        })}
                        <div className="packing-duel__gap">
                            <LeftOutlined /><div><strong>{Math.max(0, (leader?.orderCount || 0) - (runnerUp?.orderCount || 0))} đơn</strong><span>Khoảng cách {Math.max(0, (leader?.orderCount || 0) - (runnerUp?.orderCount || 0))} đơn</span></div><RightOutlined />
                        </div>
                    </div>

                    <div className="packing-duel__footer">
                        <article className="packing-duel__income">
                            <div className="packing-duel__money-icon"><DollarOutlined /></div>
                            <div className="packing-duel__income-main"><span>Tổng thu nhập sản lượng</span><strong>{fmt(totalIncome)}</strong></div>
                            <div className="packing-duel__income-meta"><span><InboxOutlined /> {totalUnits.toLocaleString('vi-VN')} SP đã ghi nhận</span><i /><span><TagsOutlined /> Đơn giá mặc định: <b>{unitPrice}đ/SP</b></span></div>
                        </article>

                        <article className="packing-duel__reward">
                            <div className="packing-duel__reward-current">
                                <CalendarOutlined className="packing-duel__calendar" />
                                <div>
                                    <h4>Thưởng tuần <strong>{fmt(PACKING_WEEKLY_REWARD_AMOUNT)}</strong></h4>
                                    <span className="packing-duel__date">{weekStart.format('DD/MM')} – {weekEnd.format('DD/MM')}</span>
                                    <p><InboxOutlined /> {currentWeeklyResult?.orderCount.toLocaleString('vi-VN') || 0} đơn · {currentWeeklyResult?.units.toLocaleString('vi-VN') || 0} SP</p>
                                    <p><SyncOutlined /> Tự động reset Thứ Hai</p>
                                    <b className="packing-duel__leading"><TrophyOutlined /> {weeklyLeader ? `Đang dẫn đầu: ${weeklyLeader.name}` : 'Đang chờ dữ liệu'}</b>
                                </div>
                            </div>
                            {latestCompletedWeeklyAward?.leader ? (
                                <div className="packing-duel__previous">
                                    <img className="packing-duel__previous-title" src={packingRaceWinnerHeader} alt="Vô địch tuần trước" />
                                    <strong>{latestCompletedWeeklyAward.leader.name} · {latestCompletedWeeklyAward.orderCount.toLocaleString('vi-VN')} đơn · +{fmt(PACKING_WEEKLY_REWARD_AMOUNT)}</strong>
                                    <div><span>{latestCompletedWeeklyAward.weekStart.format('DD/MM')} – {latestCompletedWeeklyAward.weekEnd.format('DD/MM')}</span><b><CheckCircleOutlined /> Đã nhận thưởng</b></div>
                                </div>
                            ) : <div className="packing-duel__previous packing-duel__previous--empty"><TrophyOutlined /><span>Chưa có kết quả tuần trước</span></div>}
                        </article>
                    </div>
                </section>

                <div className="packing-league-layout">
                    <div className="packing-league-main">
                        <section className="packing-panel">
                            <div className="packing-panel-title">
                                <div><BarChartOutlined /> Bảng xếp hạng hiệu suất · {selectedRangeLabel}</div>
                                <Button size="small" icon={<SyncOutlined />} onClick={reloadPacking}>Tải lại</Button>
                            </div>
                            <div className="packing-ranking-scroll">
                                <table className="packing-ranking-table">
                                    <thead><tr><th>Hạng</th><th>Nhân viên</th><th>Đơn</th><th>Sản phẩm</th><th>Thu nhập</th><th>Tỷ trọng</th><th>Xu hướng<br /><small>so với kỳ trước</small></th></tr></thead>
                                    <tbody>
                                        {leaderboard.map((entry, index) => {
                                            const share = totalOrders > 0 ? Math.round(entry.orderCount / totalOrders * 100) : 0;
                                            const weeklyAwards = weeklyAwardsByEmployee.get(entry.id) || [];
                                            return <tr key={entry.id} className={`packing-rank-row packing-rank-${index + 1}`}>
                                                <td><span className={`packing-rank-number rank-${index + 1}`}>{index < 3 && <CrownOutlined />}{index + 1}</span></td>
                                                <td><div className="packing-person"><span className={`packing-avatar ${index === 0 ? 'leader' : ''}`}>{rankingMascots[index] ? <img src={rankingMascots[index]} alt="" /> : <UserOutlined />}</span><div><strong>{entry.name}</strong><small>@{entry.username || '—'}</small><em className={entry.type === 'Official' ? 'official' : 'seasonal'}>{entry.type === 'Official' ? 'Chính thức' : 'Thời vụ'}</em>{weeklyAwards.length > 0 && (
                                                    <Tooltip title={<div>{weeklyAwards.map(award => <div key={award.weekKey}>Tuần {award.weekStart.format('DD/MM')}–{award.weekEnd.format('DD/MM/YYYY')}: {award.orderCount.toLocaleString('vi-VN')} đơn · {award.units.toLocaleString('vi-VN')} SP · +{fmt(PACKING_WEEKLY_REWARD_AMOUNT)}</div>)}</div>}>
                                                        <span className="packing-week-award-badge"><TrophyOutlined /><span>{weeklyAwards.length === 1 ? `Thắng tuần ${weeklyAwards[0].weekStart.format('DD/MM')}–${weeklyAwards[0].weekEnd.format('DD/MM')}` : `Thắng ${weeklyAwards.length} tuần`}</span><b>+{fmt(PACKING_WEEKLY_REWARD_AMOUNT * weeklyAwards.length)}</b></span>
                                                    </Tooltip>
                                                )}</div></div></td>
                                                <td><strong className="packing-blue-number">{entry.orderCount}</strong><small> đơn</small></td>
                                                <td><strong>{entry.units.toLocaleString('vi-VN')}</strong><small> SP</small></td>
                                                <td><strong className="packing-income">{fmt(entry.income)}</strong></td>
                                                <td><strong>{share}%</strong><div className="packing-meter"><i style={{ width: `${share}%` }} /></div></td>
                                                <td><span className={entry.trend >= 0 ? 'packing-up' : 'packing-down'}>{entry.trend >= 0 ? <ArrowUpOutlined /> : <ArrowDownOutlined />} {entry.trend >= 0 ? '+' : '−'}{Math.abs(entry.trend)} đơn</span></td>
                                            </tr>;
                                        })}
                                    </tbody>
                                    <tfoot><tr><td colSpan={2}>TỔNG ĐỘI</td><td>{orderLogs.length} đơn</td><td>{totalUnits.toLocaleString('vi-VN')} SP</td><td>{fmt(totalIncome)}</td><td>100%</td><td></td></tr></tfoot>
                                </table>
                            </div>
                        </section>

                        <section className="packing-panel">
                            <div className="packing-panel-title"><div><FileTextOutlined /> Nhật ký đóng gói theo đơn hàng</div><Tag color="blue">{orderLogs.length} đơn</Tag></div>
                            <Table
                                className="packing-log-table"
                                dataSource={tableRows}
                                rowKey="id"
                                pagination={orderLogs.length > 8 ? { pageSize: 8, size: 'small' } : false}
                                size="small"
                                tableLayout="fixed"
                                expandable={{
                                    expandedRowRender: (record: PackingOrderLog) => <div className="packing-order-detail">{record.items.map((item, index) => {
                                        const effectiveCommission = getPackingCommissionAt(packingCommission, record.timestamp);
                                        const level = getPackingLevel(item, effectiveCommission);
                                        const levelMeta = getPackingLevelOption(effectiveCommission, level);
                                        const units = calcPackingUnitsFromItem(item);
                                        const rate = Number.isFinite(item.packingUnitPrice) ? Number(item.packingUnitPrice) : effectiveCommission.rates[level];
                                        const income = Number.isFinite(item.packingIncome) ? Number(item.packingIncome) : units * rate;
                                        const unit = item.packingUnit || levelMeta.unit;
                                        return <div key={`${record.id}-${index}`}><code>{item.sku}</code><span>{item.productName}{item.variant ? ` - ${item.variant}` : ''}</span><Tag color={levelMeta.color}>{levelMeta.label}</Tag><b>{units} {unit} × {rate}đ = {fmt(income)}</b></div>;
                                    })}</div>,
                                    expandedRowKeys: expandedPackingKeys,
                                    onExpandedRowsChange: keys => setExpandedPackingKeys(keys as string[]),
                                    showExpandColumn: false,
                                }}
                                onRow={(record: PackingOrderLog) => ({
                                    onDoubleClick: () => setExpandedPackingKeys(previous => previous.includes(record.id)
                                        ? previous.filter(key => key !== record.id)
                                        : [...previous, record.id]),
                                })}
                                columns={[
                                    { title: 'Thời gian', dataIndex: 'timestamp', width: 115, render: (value: string) => dayjs(value).isValid() ? dayjs(value).format('DD/MM HH:mm') : '—' },
                                    { title: 'Mã đơn', dataIndex: 'orderNumber', width: 150, render: (value: string) => <span className="packing-order-code">{value}</span> },
                                    { title: 'Sàn', dataIndex: 'platform', width: 95, render: (value: string) => <span className="packing-platform" style={{ color: platformColor[value] || platformColor.Khác }}>{platformIcon[value] || platformIcon.Khác} <b>{value}</b></span> },
                                    { title: 'Người đóng', dataIndex: 'packer', width: 150 },
                                    { title: 'Sản phẩm', render: (_: any, record: PackingOrderLog) => {
                                        const firstItem = record.items[0];
                                        const productName = firstItem
                                            ? `${firstItem.productName}${firstItem.variant ? ` - ${firstItem.variant}` : ''}`
                                            : 'Không có thông tin';
                                        const extraItems = Math.max(0, record.items.length - 1);
                                        return <div className="packing-product-summary"><Tooltip title={record.items.map(item => `${item.productName}${item.variant ? ` - ${item.variant}` : ''}`).join('\n')}><span>{productName}</span></Tooltip><small>{calcPacksFromItems(record.items, record.timestamp).toLocaleString('vi-VN')} SP{extraItems > 0 ? ` · +${extraItems} sản phẩm` : ''}</small></div>;
                                    } },
                                    { title: 'Hoa hồng', width: 115, align: 'right' as const, render: (_: any, record: PackingOrderLog) => <div style={{ textAlign: 'right' }}><strong className="packing-order-income">+{fmt(calcPackingCommission(record.items, packingCommission, record.timestamp).income)}</strong></div> },
                                ]}
                            />
                        </section>
                    </div>

                </div>
            </div>
        );

        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                {/* Toolbar */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>{packingDateRange[0].format('DD/MM/YYYY')} — {packingDateRange[1].format('DD/MM/YYYY')}</Text>
                    <Button size="small" icon={<SyncOutlined />} onClick={() => loadPackingOrders(undefined, { range: packingDateRange, includeComparison: true })}>Tải lại</Button>
                </div>

                {/* Stats + Chart Header */}
                {(() => {
                    const CHART_COLORS = ['#00ab56', '#1890ff', '#fa8c16', '#722ed1', '#10b981', '#f5222d', '#13c2c2'];
                    const chartData = [...payrollData]
                        .filter((d: any) => (d.packOrderCount || 0) > 0)
                        .sort((a: any, b: any) => (b.packOrderCount || 0) - (a.packOrderCount || 0)
                            || (b.packTotalUnits || 0) - (a.packTotalUnits || 0)
                            || a.id - b.id)
                        .map((d: any) => ({
                            name: d.name,
                            value: d.packOrderCount || 0,
                            units: d.packTotalUnits || 0,
                            income: d.packIncome || 0,
                        }));
                    const chartTotalOrders = chartData.reduce((sum: number, entry: any) => sum + entry.value, 0);
                    return (
                        <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                            {/* Title bar */}
                            <div style={{ padding: '10px 20px', background: '#f6ffed', borderBottom: '1px solid #d9f7be', display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 13, fontWeight: 700, color: '#389e0d', textTransform: 'uppercase', letterSpacing: 0.5 }}>📦 Lương đóng gói</span>
                                <span style={{ fontSize: 12, color: '#8c8c8c' }}>{overviewDateRange[0].format('DD/MM')} — {overviewDateRange[1].format('DD/MM/YYYY')}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1px 420px' }}>
                                {/* Left: Stats */}
                                <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                                    {/* Quỹ thưởng - số to */}
                                    <div>
                                        <div style={{ fontSize: 11, fontWeight: 700, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>Tổng quỹ thưởng</div>
                                        <div style={{ fontSize: 36, fontWeight: 900, color: '#00ab56', lineHeight: 1 }}>{fmt(filteredPackValue)}</div>
                                        <div style={{ fontSize: 12, color: '#52c41a', marginTop: 3 }}>{filteredTotalSP.toLocaleString()} SP × {unitPrice.toLocaleString()}đ/SP</div>
                                    </div>
                                    <Divider style={{ margin: '0' }} />
                                    {/* 4 stats nhỏ */}
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px' }}>
                                        <div>
                                            <div style={{ fontSize: 10, fontWeight: 700, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: 0.4 }}>Tổng đơn</div>
                                            <div style={{ fontSize: 22, fontWeight: 900, color: '#10b981' }}>{totalOrders.toLocaleString()}<span style={{ fontSize: 12, fontWeight: 500, color: '#aaa', marginLeft: 4 }}>đơn</span></div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 10, fontWeight: 700, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: 0.4 }}>Tổng sản phẩm</div>
                                            <div style={{ fontSize: 22, fontWeight: 900, color: '#1890ff' }}>{filteredTotalSP.toLocaleString()}<span style={{ fontSize: 12, fontWeight: 500, color: '#aaa', marginLeft: 4 }}>SP</span></div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 10, fontWeight: 700, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: 0.4 }}>Đơn giá</div>
                                            <div style={{ fontSize: 22, fontWeight: 900, color: '#722ed1' }}>{unitPrice.toLocaleString()}<span style={{ fontSize: 12, fontWeight: 500, color: '#aaa', marginLeft: 4 }}>đ/SP</span></div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 10, fontWeight: 700, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: 0.4 }}>Nhân sự</div>
                                            <div style={{ fontSize: 22, fontWeight: 900, color: '#fa8c16' }}>{uniquePackers}<span style={{ fontSize: 12, fontWeight: 500, color: '#aaa', marginLeft: 4 }}>người</span></div>
                                        </div>
                                    </div>
                                </div>
                                {/* Divider */}
                                <div style={{ background: '#f0f0f0' }} />
                                {/* Right: Donut Chart */}
                                <div style={{ padding: '16px 16px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: 0.5 }}>Phân bổ đóng gói</div>
                                    <AttendancePackingChart
                                        chartData={chartData}
                                        chartTotalOrders={chartTotalOrders}
                                        formatCurrency={fmt}
                                        colors={CHART_COLORS}
                                    />
                                </div>
                            </div>
                        </div>
                    );
                })()}

                {/* Distribution Table */}
                <Card
                    bodyStyle={{ padding: 0 }}
                    style={{ borderTop: '3px solid #00ab56' }}
                    title={<Space><TeamOutlined style={{ color: '#00ab56' }} /><Text strong>Bảng xếp hạng đóng gói</Text></Space>}
                >
                    <Table
                        dataSource={[...payrollData]
                            .sort((a, b) => (b.packOrderCount || 0) - (a.packOrderCount || 0)
                                || (b.packTotalUnits || 0) - (a.packTotalUnits || 0)
                                || a.id - b.id)
                            .map((d, index) => ({ ...d, key: d.id, _rank: index + 1 }))}
                        pagination={false}
                        size="middle"
                        rowClassName={(record: any) => record._rank <= 3 && record.packOrderCount > 0 ? `rank-${record._rank}-row` : ''}
                        columns={[
                            {
                                title: 'Hạng', dataIndex: '_rank', key: 'rank', width: 90, align: 'center' as const,
                                render: (r: number, record: any) => {
                                    if (record.packOrderCount === 0) return <div style={{ color: '#bfbfbf', fontWeight: 'bold' }}>-</div>;
                                    if (r === 1) return <Tag color="gold" style={{ margin: 0, fontWeight: 900, fontSize: 13, border: 'none', background: 'linear-gradient(135deg, #fadb14, #d48806)', color: 'white', padding: '2px 8px', borderRadius: 4, boxShadow: '0 2px 5px rgba(250, 173, 20, 0.4)' }}>TOP 1 🥇</Tag>;
                                    if (r === 2) return <Tag color="default" style={{ margin: 0, fontWeight: 900, fontSize: 13, border: 'none', background: 'linear-gradient(135deg, #e2e8f0, #94a3b8)', color: '#0f172a', padding: '2px 8px', borderRadius: 4, boxShadow: '0 2px 5px rgba(148, 163, 184, 0.4)' }}>TOP 2 🥈</Tag>;
                                    if (r === 3) return <Tag color="orange" style={{ margin: 0, fontWeight: 900, fontSize: 13, border: 'none', background: 'linear-gradient(135deg, #ffbb96, #d4380d)', color: 'white', padding: '2px 8px', borderRadius: 4, boxShadow: '0 2px 5px rgba(250, 84, 28, 0.4)' }}>TOP 3 🥉</Tag>;
                                    return <Tag style={{ margin: 0, fontWeight: 700, fontSize: 12, border: '1px solid #d9d9d9', color: '#8c8c8c', background: '#fafafa', borderRadius: 4 }}>TOP {r}</Tag>;
                                }
                            },
                            {
                                title: 'Nhân viên', dataIndex: 'name', key: 'name', render: (n: string, r: any) => (
                                    <div>
                                        <Text strong style={{ color: r._rank <= 3 && r.packOrderCount > 0 ? '#000' : '#595959', fontSize: r._rank <= 3 && r.packOrderCount > 0 ? 15 : 14 }}>{n}</Text>
                                        <div><Tag color={r._rank <= 3 && r.packOrderCount > 0 ? "blue" : "default"} style={{ fontSize: 10, fontFamily: 'monospace', fontWeight: 600, border: 'none', background: r._rank <= 3 && r.packOrderCount > 0 ? '#e6f7ff' : '#f5f5f5' }}>@{r.username || '—'}</Tag></div>
                                    </div>
                                )
                            },
                            { title: 'Loại HĐ', dataIndex: 'type', key: 'type', width: 120, render: (t: string) => <Tag color={t === 'Official' ? 'green' : 'orange'} style={{ border: 'none' }}>{t === 'Official' ? 'Chính thức' : 'Thời vụ'}</Tag> },
                            {
                                title: <Text strong style={{ color: '#1890ff' }}>Đơn đóng gói</Text>,
                                dataIndex: 'packOrderCount', key: 'packCount', width: 160, align: 'center' as const,
                                render: (count: number, r: any) => (
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                                        <span style={{ fontSize: r._rank <= 3 && count > 0 ? 24 : 18, fontWeight: 900, color: count > 0 ? '#1890ff' : '#d9d9d9' }}>{count || 0}</span>
                                        <span style={{ fontSize: 10, fontWeight: 700, color: count > 0 ? '#91caff' : '#d9d9d9', textTransform: 'uppercase' }}>đơn</span>
                                    </div>
                                ),
                            },
                            {
                                title: <Text strong style={{ color: '#722ed1' }}>Tỷ lệ %</Text>,
                                key: 'percentage',
                                width: 110,
                                align: 'center' as const,
                                render: (_: any, r: any) => {
                                    const totalPackCount = payrollData.reduce((s, d) => s + (d.packOrderCount || 0), 0);
                                    const pct = totalPackCount > 0 ? ((r.packOrderCount || 0) / totalPackCount * 100).toFixed(1) : '0.0';
                                    return (
                                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                                            <span style={{
                                                fontSize: r._rank <= 3 && r.packOrderCount > 0 ? 17 : 14,
                                                fontWeight: 900,
                                                color: r.packOrderCount > 0 ? '#722ed1' : '#d9d9d9'
                                            }}>
                                                {pct}%
                                            </span>
                                            {r.packOrderCount > 0 && (
                                                <div style={{
                                                    width: 48,
                                                    height: 4,
                                                    background: '#f3f4f6',
                                                    borderRadius: 2,
                                                    overflow: 'hidden'
                                                }}>
                                                    <div style={{
                                                        width: `${pct}%`,
                                                        height: '100%',
                                                        background: 'linear-gradient(to right, #b7eb8f, #722ed1)',
                                                        borderRadius: 2
                                                    }} />
                                                </div>
                                            )}
                                        </div>
                                    );
                                }
                            },
                            { title: <Text strong style={{ color: '#00ab56', fontStyle: 'italic' }}>Thu nhập cá nhân</Text>, dataIndex: 'packIncome', key: 'income', align: 'right' as const, render: (v: number, r: any) => <Text strong style={{ color: v > 0 ? '#00ab56' : '#d9d9d9', fontStyle: 'italic', fontSize: r._rank <= 3 && r.packOrderCount > 0 ? 18 : 16 }}>{fmt(v || 0)}</Text> },
                        ]}
                        summary={() => {
                            const totalPackCount = payrollData.reduce((s, d) => s + (d.packOrderCount || 0), 0);
                            const totalIncome = payrollData.reduce((s, d) => s + (d.packIncome || 0), 0);
                            return (
                                <Table.Summary.Row style={{ background: '#f0fdf4' }}>
                                    <Table.Summary.Cell index={0} colSpan={3}><Text strong style={{ color: '#15803d', fontSize: 12, paddingLeft: 16 }}>TỔNG CỘNG</Text></Table.Summary.Cell>
                                    <Table.Summary.Cell index={3} align="center"><Text strong style={{ color: '#1890ff', fontSize: 18 }}>{totalPackCount} đơn</Text></Table.Summary.Cell>
                                    <Table.Summary.Cell index={4} align="center"><Text strong style={{ color: '#722ed1', fontSize: 16 }}>100.0%</Text></Table.Summary.Cell>
                                    <Table.Summary.Cell index={5} align="right"><Text strong style={{ color: '#00ab56', fontSize: 18 }}>{fmt(totalIncome)}</Text></Table.Summary.Cell>
                                </Table.Summary.Row>
                            );
                        }}
                    />
                </Card>

                {/* Chi tiết đơn hàng - Expandable Table */}
                <Card
                    title={
                        <Space>
                            <FileTextOutlined style={{ color: '#1890ff' }} />
                            <Text strong>Nhật ký đóng gói theo đơn hàng</Text>
                            <Tag color="blue" style={{ fontSize: 10, fontWeight: 600 }}>{totalOrders} đơn</Tag>
                        </Space>
                    }
                    bodyStyle={{ padding: 0 }}
                    style={{ borderTop: '3px solid #1890ff' }}
                >
                    <Table
                        dataSource={orderLogs.map(o => ({ ...o, key: o.id }))}
                        pagination={orderLogs.length > 8 ? { pageSize: 8, size: 'small' } : false}
                        size="small"
                        scroll={{ x: 900 }}
                        expandable={{
                            expandedRowRender: (record: PackingOrderLog) => (
                                <div style={{ padding: '8px 16px', background: '#f8fafc' }}>
                                    {/* Banner đơn hàng */}
                                    <div style={{
                                        display: 'flex', gap: 24, fontSize: 12, color: '#64748b', marginBottom: 8,
                                        padding: '8px 12px', background: '#fff', borderRadius: 6, border: '1px solid #e2e8f0',
                                    }}>
                                        <span><strong>Đơn:</strong> <span style={{ fontFamily: 'monospace', color: '#2563eb', fontWeight: 700 }}>{record.orderNumber}</span></span>
                                        <span><strong>Sàn:</strong> <span style={{ color: platformColor[record.platform] }}>{platformIcon[record.platform]} {record.platform}</span></span>
                                        <span><strong>Khách:</strong> {record.customerName}</span>
                                        <span><strong>Người đóng:</strong> <span style={{ color: '#1890ff' }}>👤 {record.packer}</span></span>
                                        <span><strong>Tổng:</strong> <b style={{ color: '#00ab56' }}>{record.totalSKU} SKU</b></span>
                                    </div>
                                    {/* Items table */}
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                        <thead>
                                            <tr style={{ background: '#e2e8f0' }}>
                                                <th style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 700, fontSize: 11, color: '#475569' }}>SKU</th>
                                                <th style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 700, fontSize: 11, color: '#475569' }}>Sản phẩm</th>
                                                <th style={{ padding: '6px 10px', textAlign: 'center', fontWeight: 700, fontSize: 11, color: '#475569' }}>Phân loại</th>
                                                <th style={{ padding: '6px 10px', textAlign: 'center', fontWeight: 700, fontSize: 11, color: '#475569' }}>SL đóng</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {record.items.map((item, i) => (
                                                <tr key={i} style={{ borderBottom: '1px solid #e2e8f0', background: i % 2 === 0 ? '#fff' : '#f8fafc' }}>
                                                    <td style={{ padding: '5px 10px', fontFamily: 'monospace', color: '#2563eb', fontWeight: 600 }}>
                                                        📌 {item.sku}
                                                    </td>
                                                    <td style={{ padding: '5px 10px', fontWeight: 500, color: '#374151' }}>{item.productName}</td>
                                                    <td style={{ padding: '5px 10px', textAlign: 'center' }}>
                                                        {item.variant ? <Tag color="cyan" style={{ fontSize: 10 }}>{item.variant}</Tag> : '—'}
                                                    </td>
                                                    <td style={{ padding: '5px 10px', textAlign: 'center', fontWeight: 800, color: '#0f172a', fontSize: 14 }}>{item.quantity}</td>
                                                </tr>
                                            ))}
                                            <tr style={{ background: '#f0fdf4', fontWeight: 700, borderTop: '2px solid #86efac' }}>
                                                <td colSpan={3} style={{ padding: '6px 10px', textAlign: 'right', fontSize: 11, color: '#15803d' }}>TỔNG ĐƠN:</td>
                                                <td style={{ padding: '6px 10px', textAlign: 'center', fontSize: 14, color: '#15803d' }}>{record.totalSKU} SKU</td>
                                            </tr>
                                        </tbody>
                                    </table>
                                    {record.note && (
                                        <div style={{ marginTop: 8, padding: '6px 10px', background: record.status === 'issue' ? '#fff1f0' : '#fffbe6', borderRadius: 4, border: `1px solid ${record.status === 'issue' ? '#ffccc7' : '#ffe58f'}`, fontSize: 11, color: record.status === 'issue' ? '#cf1322' : '#d48806' }}>
                                            {record.status === 'issue' ? '⚠️' : '📝'} {record.note}
                                        </div>
                                    )}
                                </div>
                            ),
                            expandIcon: () => null,
                            showExpandColumn: false,
                            expandedRowKeys: expandedPackingKeys,
                            onExpandedRowsChange: (keys) => setExpandedPackingKeys(keys as string[]),
                        }}
                        onRow={(record) => ({
                            onClick: () => {
                                const key = record.id;
                                setExpandedPackingKeys(prev =>
                                    prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
                                );
                            },
                            style: { cursor: 'pointer' },
                        })}
                        columns={[
                            {
                                title: 'Thời gian', dataIndex: 'timestamp', key: 'ts', width: 140,
                                render: (ts: string) => {
                                    const dt = dayjs(ts);
                                    if (!ts || !dt.isValid()) return <Text type="secondary">—</Text>;
                                    return (
                                        <div>
                                            <Text type="secondary" style={{ fontSize: 11, fontWeight: 600 }}>{dt.format('DD/MM')}</Text>
                                            <div style={{ fontSize: 10, color: '#bfbfbf' }}>{dt.format('HH:mm')}</div>
                                        </div>
                                    );
                                },
                            },
                            {
                                title: 'Mã đơn hàng', dataIndex: 'orderNumber', key: 'order', width: 160,
                                render: (o: string) => <Text strong style={{ fontFamily: 'monospace', color: '#1890ff', fontSize: 12 }}>{o}</Text>,
                            },
                            {
                                title: 'Sàn', dataIndex: 'platform', key: 'platform', width: 100, align: 'center' as const,
                                render: (p: string) => (
                                    <Tag style={{ fontWeight: 700, fontSize: 10, color: platformColor[p], borderColor: platformColor[p], background: 'transparent' }}>
                                        {platformIcon[p]} {p}
                                    </Tag>
                                ),
                            },
                            {
                                title: 'Khách hàng', dataIndex: 'customerName', key: 'cust', width: 140,
                                render: (c: string) => <Text style={{ fontSize: 12 }}>{c}</Text>,
                            },
                            {
                                title: 'Người đóng', dataIndex: 'packer', key: 'packer', width: 150,
                                render: (p: string) => (
                                    <Space size={4}>
                                        <UserOutlined style={{ fontSize: 11, color: '#1890ff' }} />
                                        <Text strong style={{ fontSize: 12 }}>{p}</Text>
                                    </Space>
                                ),
                            },
                            {
                                title: 'GHI NHẬN LƯƠNG', key: 'sku', width: 160, align: 'right' as const,
                                render: (_: any, r: PackingOrderLog) => {
                                    const packing = calcPackingCommission(r.items, packingCommission, r.timestamp);
                                    return (
                                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                                            <Tag color="blue" style={{ margin: 0, fontWeight: 700, fontSize: 10 }}>{packing.units} SP × {unitPrice}đ</Tag>
                                            <Text style={{ fontSize: 11, fontWeight: 800, color: '#00ab56', marginTop: 2 }}>+{packing.income.toLocaleString('vi-VN')} đ</Text>
                                        </div>
                                    );
                                },
                            },
                            {
                                title: 'TT', dataIndex: 'status', key: 'status', width: 60, align: 'center' as const,
                                render: (s: string) => (
                                    s === 'completed'
                                        ? <Tooltip title="Hoàn thành"><CheckCircleOutlined style={{ color: '#52c41a', fontSize: 16 }} /></Tooltip>
                                        : <Tooltip title="Đóng sai / Thiếu"><WarningOutlined style={{ color: '#ff4d4f', fontSize: 16 }} /></Tooltip>
                                ),
                            },
                        ]}
                    />
                </Card>

            </div>
        );
    };

    // ============================================
    // TAB 3: THƯỞNG
    // ============================================
    const renderSalesBonus = () => {
        const employee = currentEmployeePayroll
            || (isAdmin ? payrollData.find(item => item.type === 'Official') : undefined)
            || employees.find(item => matchesCurrentUserPayrollRow(item))
            || employees[0];
        const isOfficial = employee?.type === 'Official';
        const salesDisabled = payrollOverrides[`${employee?.id}_${overviewDateRange[0].format('YYYY-MM')}`]?.incomeRecipients?.sales === false;
        const isEligible = Boolean(isOfficial
            && !salesDisabled
            && (!employmentEndDates[normalizeAttendanceText(employee?.username)]
                || dayjs(employmentEndDates[normalizeAttendanceText(employee?.username)]).isAfter(overviewDateRange[0].endOf('month'), 'day')));
        const employeeBonus = isEligible
            ? Number(isCurrentPeriodLocked ? (employee?.salesBonus || 0) : activeSalesBonusSummary.bonusAmount)
            : 0;
        const rateLabel = `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(activeSalesBonusSummary.rate * 100)}%`;
        const mascot = employee && normalizeAttendanceText(employee.username).includes('toan')
            ? packingRaceRunnerPanda
            : packingRaceLeaderFox;

        return (
            <>
            <section className="att-sales-bonus">
                {salesBonusError && !lockedSalesBonusSummary && (
                    <Alert
                        type="error"
                        showIcon
                        message="Chưa tải được dữ liệu thưởng doanh số"
                        description={salesBonusError}
                        action={<Button size="small" onClick={() => void loadSalesBonusSummary(overviewDateRange, { force: true }).catch(() => undefined)}>Thử lại</Button>}
                    />
                )}

                <Spin spinning={salesBonusLoading && !lockedSalesBonusSummary} tip="Đang đối soát doanh thu...">
                    <div className="att-sales-bonus__formula-card">
                        <div
                            className="att-sales-bonus__employee"
                            title={`${employee?.name || 'Chưa xác định nhân viên'} · ${isOfficial ? 'Nhân viên chính thức' : 'Nhân viên thời vụ'}`}
                        >
                            <div className="att-sales-bonus__avatar"><img src={mascot} alt={`Ảnh đại diện ${employee?.name || 'nhân viên'}`} /></div>
                            <div className="att-sales-bonus__employee-copy">
                                <h3>{employee?.name || 'Chưa xác định nhân viên'}</h3>
                                <p>@{employee?.username || '—'}</p>
                                <span className={isOfficial ? 'is-official' : 'is-seasonal'}><CrownOutlined /> {isOfficial ? 'Nhân viên chính thức' : 'Nhân viên thời vụ'}</span>
                                <div className={`att-sales-bonus__eligibility ${isEligible ? '' : 'is-ineligible'}`}>
                                    <InfoCircleOutlined />
                                    <span><strong>{salesDisabled ? 'Đã tắt thưởng tháng này' : isEligible ? 'Đủ điều kiện nhận thưởng' : 'Không thuộc đối tượng áp dụng'}</strong></span>
                                </div>
                            </div>
                        </div>

                        <div className="att-sales-bonus__equation">
                            <div className="att-sales-bonus__metric is-revenue">
                                <span><BarChartOutlined /> Doanh thu đủ điều kiện</span>
                                <strong>{fmt(activeSalesBonusSummary.eligibleRevenue)}</strong>
                            </div>
                            <b className="att-sales-bonus__operator">×</b>
                            <div className="att-sales-bonus__metric is-rate">
                                <span><PercentageOutlined /> Tỷ lệ thưởng</span>
                                <strong>{rateLabel}</strong>
                            </div>
                            <b className="att-sales-bonus__operator">=</b>
                            <div className="att-sales-bonus__metric is-result">
                                <span><GiftOutlined /> Thưởng phải trả {isCurrentPeriodLocked ? '' : '(tạm tính)'}</span>
                                <strong>{fmt(employeeBonus)}</strong>
                                <small><ClockCircleOutlined /> {isCurrentPeriodLocked ? 'Đã chốt cùng bảng lương' : 'Tạm tính đến khi chốt lương'}</small>
                            </div>
                        </div>
                    </div>

                    <div className="att-sales-bonus__reconcile">
                        <div className="att-sales-bonus__reconcile-head">
                            <div className="att-sales-bonus__reconcile-title">
                                <UnorderedListOutlined />
                                <span>Chi tiết doanh thu đủ điều kiện</span>
                                <UpOutlined className="att-sales-bonus__details-caret" />
                            </div>
                            <Button
                                type="primary"
                                icon={<AuditOutlined />}
                                loading={salesBonusLoading}
                                disabled={isCurrentPeriodLocked}
                                onClick={() => void loadSalesBonusSummary(overviewDateRange, { force: true })
                                    .then(() => message.success('Đã đối soát lại doanh thu.'))
                                    .catch((error: any) => message.error(error?.message || 'Đối soát thất bại.'))}
                            >
                                {isCurrentPeriodLocked ? 'Dữ liệu đã chốt' : 'Đối soát doanh thu'}
                            </Button>
                        </div>

                        <div className="att-sales-bonus__details">
                            <div className="att-sales-bonus__detail-row">
                                <i className="is-up"><ArrowUpOutlined /></i>
                                <span><strong>Doanh thu đơn hàng hợp lệ</strong><small>Tổng doanh thu từ các đơn hàng hoàn thành (không bao gồm đơn hủy)</small></span>
                                <b>{fmt(activeSalesBonusSummary.grossRevenue)}</b>
                            </div>
                            <div className="att-sales-bonus__detail-row">
                                <i className="is-down"><MinusCircleOutlined /></i>
                                <span><strong>Hoàn / hủy / điều chỉnh</strong><small>{activeSalesBonusSummary.refundCount + activeSalesBonusSummary.returnCount} đơn hoàn, hủy hoặc điều chỉnh giảm doanh thu</small></span>
                                <b className="is-negative">- {fmt(activeSalesBonusSummary.refundRevenue + activeSalesBonusSummary.returnRevenue)}</b>
                            </div>
                            <div className="att-sales-bonus__detail-row is-total">
                                <i className="is-equal">=</i>
                                <span><strong>Doanh thu đủ điều kiện</strong><small>Doanh thu dùng để tính thưởng</small></span>
                                <b>{fmt(activeSalesBonusSummary.eligibleRevenue)}</b>
                            </div>
                        </div>
                    </div>
                </Spin>
            </section>
            </>
        );
    };

    const renderAdditionalBonuses = () => {
        const creatorLabel = (bonus: BonusRecord) => {
            const createLog = [...bonusAuditLog].reverse().find(log => log.bonusId === bonus.id && log.action === 'create');
            const creatorUsername = bonus.createdBy || createLog?.changedBy || '';
            const creatorAccount = systemUsers.find((account: any) =>
                normalizeAttendanceText(account?.username || '') === normalizeAttendanceText(creatorUsername)
            );
            const creatorName = bonus.createdByName
                || createLog?.changedByName
                || creatorAccount?.fullName
                || creatorUsername
                || 'Admin';
            const isCreatorAdmin = creatorAccount?.role === 'admin'
                || normalizeAttendanceText(creatorUsername) === 'admin'
                || (!creatorUsername && !bonus.createdByName && !createLog?.changedByName);
            return isCreatorAdmin && !/\(admin\)$/i.test(creatorName) && normalizeAttendanceText(creatorName) !== 'admin'
                ? `${creatorName} (Admin)`
                : creatorName;
        };

        if (bonusView === 'personal' || !canManageBonuses) {
            const currentEmployee = currentEmployeePayroll;
            const allPersonalBonuses = currentEmployee
                ? overviewBonuses
                    .filter(bonus => bonus.empId === currentEmployee.id)
                    .sort((a, b) => dayjs(b.date || 0).valueOf() - dayjs(a.date || 0).valueOf())
                : [];
            const normalizedSearch = normalizeAttendanceText(bonusSearch);
            const personalBonuses = normalizedSearch
                ? allPersonalBonuses.filter(bonus => normalizeAttendanceText([
                    bonus.type,
                    bonus.detail,
                    creatorLabel(bonus),
                    bonus.amount,
                    bonus.date ? dayjs(bonus.date).format('DD/MM/YYYY') : '',
                ].join(' ')).includes(normalizedSearch))
                : allPersonalBonuses;
            const personalTotal = allPersonalBonuses.reduce((sum, bonus) => sum + bonus.amount, 0);
            const latestBonusDate = allPersonalBonuses.find(bonus => bonus.date && dayjs(bonus.date).isValid())?.date;

            return (
                <div className="att-personal-bonus">
                    <div className="att-personal-bonus-head">
                        <div>
                            <Title level={3} style={{ margin: 0 }}>Thưởng của tôi</Title>
                            <Text type="secondary">Các khoản thưởng được ghi nhận cho bạn</Text>
                        </div>
                        <div className="att-personal-bonus-actions">
                            <Input
                                allowClear
                                prefix={<SearchOutlined />}
                                placeholder="Tìm nội dung"
                                value={bonusSearch}
                                onChange={event => setBonusSearch(event.target.value)}
                            />
                            {canManageBonuses && (
                                <Button icon={<SettingOutlined />} onClick={() => setBonusView('manage')}>
                                    Quản lý thưởng
                                </Button>
                            )}
                        </div>
                    </div>

                    <div className="att-personal-bonus-summary">
                        <div className="att-personal-bonus-stat att-personal-bonus-stat--total">
                            <span className="att-personal-bonus-stat-icon"><WalletOutlined /></span>
                            <div>
                                <span>Tổng thưởng trong kỳ</span>
                                <strong>{fmt(personalTotal)} đ</strong>
                            </div>
                        </div>
                        <div className="att-personal-bonus-stat">
                            <GiftOutlined />
                            <strong>{allPersonalBonuses.length}</strong>
                            <span>khoản thưởng</span>
                        </div>
                        <div className="att-personal-bonus-stat">
                            <ClockCircleOutlined />
                            <div>
                                <span>Cập nhật gần nhất</span>
                                <strong>{latestBonusDate ? dayjs(latestBonusDate).format('DD/MM/YYYY') : '—'}</strong>
                            </div>
                        </div>
                    </div>

                    <Table
                        className="att-personal-bonus-table"
                        rowKey="id"
                        dataSource={personalBonuses}
                        pagination={personalBonuses.length > 10 ? { pageSize: 10, size: 'small' } : false}
                        scroll={{ x: 860 }}
                        locale={{
                            emptyText: currentEmployee
                                ? (normalizedSearch ? 'Không tìm thấy khoản thưởng phù hợp' : 'Chưa có khoản thưởng nào trong kỳ này')
                                : 'Tài khoản này chưa được liên kết với hồ sơ nhân viên',
                        }}
                        columns={[
                            {
                                title: 'Ngày',
                                dataIndex: 'date',
                                width: 140,
                                render: (date?: string) => date && dayjs(date).isValid() ? dayjs(date).format('DD/MM/YYYY') : '—',
                            },
                            {
                                title: 'Nguồn thưởng',
                                dataIndex: 'type',
                                width: 220,
                                render: (type: string) => <Tag className="att-personal-bonus-source">{type?.replace(/\s*\(Admin\)$/i, '') || 'Thưởng'}</Tag>,
                            },
                            {
                                title: 'Nội dung',
                                dataIndex: 'detail',
                                render: (detail: string) => detail || '—',
                            },
                            {
                                title: 'Người tạo',
                                key: 'creator',
                                width: 210,
                                render: (_: unknown, bonus: BonusRecord) => creatorLabel(bonus),
                            },
                            {
                                title: 'Số tiền',
                                dataIndex: 'amount',
                                width: 170,
                                align: 'right' as const,
                                render: (amount: number) => <Text strong style={{ color: '#00ab56' }}>+{fmt(amount)} đ</Text>,
                            },
                        ]}
                        summary={() => personalBonuses.length > 0 ? (
                            <Table.Summary.Row>
                                <Table.Summary.Cell index={0} colSpan={4}><Text strong>Tổng cộng</Text></Table.Summary.Cell>
                                <Table.Summary.Cell index={4} align="right">
                                    <Text strong style={{ color: '#00ab56' }}>+{fmt(personalTotal)} đ</Text>
                                </Table.Summary.Cell>
                            </Table.Summary.Row>
                        ) : null}
                    />

                    <div className="att-personal-bonus-note">
                        <span><LockOutlined /></span>
                        Bạn chỉ có thể xem các khoản thưởng của mình
                    </div>
                </div>
            );
        }

        const auditColorMap: Record<string, string> = { create: 'green', edit: 'blue', delete: 'red' };
        const auditLabelMap: Record<string, string> = { create: 'Thêm', edit: 'Sửa', delete: 'Xóa' };

        const visibleBonusAuditLog = canViewAllPayroll
            ? bonusAuditLog
            : bonusAuditLog.filter(log => {
                const empId = log.after?.empId ?? log.before?.empId;
                return empId !== undefined && privatePayrollData.some(emp => emp.id === empId);
            });

        const normalizedManageSearch = normalizeAttendanceText(bonusSearch);
        const allManagedBonuses = [...overviewBonuses]
            .sort((a, b) => dayjs(b.date || 0).valueOf() - dayjs(a.date || 0).valueOf())
            .map(bonus => ({
                ...bonus,
                key: bonus.id,
                employeeName: employees.find(employee => employee.id === bonus.empId)?.name || 'Nhân viên không còn hoạt động',
                isAutomatic: String(bonus.id).startsWith('auto-packing-week-') || bonus.createdBy === 'system',
            }));
        const managedBonuses = normalizedManageSearch
            ? allManagedBonuses.filter(bonus => normalizeAttendanceText([
                bonus.employeeName,
                bonus.type,
                bonus.detail,
                creatorLabel(bonus),
                bonus.amount,
                bonus.date ? dayjs(bonus.date).format('DD/MM/YYYY') : '',
            ].join(' ')).includes(normalizedManageSearch))
            : allManagedBonuses;
        const managedBonusTotal = allManagedBonuses.reduce((sum, bonus) => sum + bonus.amount, 0);
        const filteredManagedBonusTotal = managedBonuses.reduce((sum, bonus) => sum + bonus.amount, 0);
        const rewardedEmployeeCount = new Set(allManagedBonuses.map(bonus => bonus.empId)).size;
        const latestManagedBonusDate = allManagedBonuses.find(bonus => bonus.date && dayjs(bonus.date).isValid())?.date;

        const openBonusEditor = (bonus: BonusRecord) => {
            setEditingBonus(bonus);
            bonusForm.setFieldsValue({
                empId: bonus.empId,
                bonusKind: bonus.type === 'Thưởng tăng ca' ? 'overtime' : 'manual',
                amount: bonus.amount,
                overtimeHours: bonus.overtimeHours,
                detail: bonus.detail,
                bonusDate: bonus.date && dayjs(bonus.date).isValid() ? dayjs(bonus.date) : defaultBonusDate(),
            });
            setBonusModalOpen(true);
        };

        return (
            <div className="att-personal-bonus att-bonus-manage">
                <div className="att-personal-bonus-head">
                    <div>
                        <Title level={3} style={{ margin: 0 }}>Quản lý thưởng</Title>
                        <Text type="secondary">Theo dõi, phân bổ và điều chỉnh thưởng cho nhân viên</Text>
                    </div>
                    <div className="att-personal-bonus-actions">
                        <Input
                            allowClear
                            prefix={<SearchOutlined />}
                            placeholder="Tìm nhân viên, nội dung"
                            value={bonusSearch}
                            onChange={event => setBonusSearch(event.target.value)}
                        />
                        {currentEmployeePayroll && <Button onClick={() => setBonusView('personal')}>Thưởng của tôi</Button>}
                        {canManageBonuses && !isCurrentPeriodLocked && (
                            <Button className="att-bonus-primary" type="primary" icon={<PlusOutlined />} onClick={() => {
                                setEditingBonus(null);
                                bonusForm.resetFields();
                                bonusForm.setFieldsValue({ bonusKind: 'manual', bonusDate: defaultBonusDate() });
                                setBonusModalOpen(true);
                            }}>Thêm thưởng</Button>
                        )}
                    </div>
                </div>

                <div className="att-personal-bonus-summary">
                    <div className="att-personal-bonus-stat att-personal-bonus-stat--total">
                        <span className="att-personal-bonus-stat-icon"><WalletOutlined /></span>
                        <div>
                            <span>Tổng thưởng trong kỳ</span>
                            <strong>{fmt(managedBonusTotal)} đ</strong>
                        </div>
                    </div>
                    <div className="att-personal-bonus-stat">
                        <TeamOutlined />
                        <strong>{rewardedEmployeeCount}</strong>
                        <span>nhân viên được thưởng</span>
                    </div>
                    <div className="att-personal-bonus-stat">
                        <ClockCircleOutlined />
                        <div>
                            <span>Cập nhật gần nhất</span>
                            <strong>{latestManagedBonusDate ? dayjs(latestManagedBonusDate).format('DD/MM/YYYY') : '—'}</strong>
                        </div>
                    </div>
                </div>

                <Table
                    className="att-personal-bonus-table att-bonus-manage-table"
                    rowKey="id"
                    dataSource={managedBonuses}
                    pagination={managedBonuses.length > 10 ? { pageSize: 10, size: 'small' } : false}
                    tableLayout="fixed"
                    locale={{ emptyText: normalizedManageSearch ? 'Không tìm thấy khoản thưởng phù hợp' : 'Chưa có khoản thưởng nào trong kỳ này' }}
                    columns={[
                        {
                            title: 'Ngày', dataIndex: 'date', width: 105,
                            render: (date?: string) => date && dayjs(date).isValid() ? dayjs(date).format('DD/MM/YYYY') : '—',
                        },
                        { title: 'Nhân viên', dataIndex: 'employeeName', width: 145, ellipsis: true, render: (name: string) => <Tooltip title={name}><Text strong>{name}</Text></Tooltip> },
                        {
                            title: 'Nguồn thưởng', dataIndex: 'type', width: 155,
                            render: (type: string, bonus: any) => <Tag className={`att-personal-bonus-source ${bonus.isAutomatic ? 'automatic' : ''}`}>{type?.replace(/\s*\(Admin\)$/i, '') || 'Thưởng'}</Tag>,
                        },
                        { title: 'Nội dung', dataIndex: 'detail', render: (detail: string) => <Tooltip title={detail || '—'}><span className="att-bonus-detail-text">{detail || '—'}</span></Tooltip> },
                        { title: 'Người tạo', width: 105, ellipsis: true, render: (_: unknown, bonus: BonusRecord) => <Tooltip title={creatorLabel(bonus)}>{creatorLabel(bonus)}</Tooltip> },
                        {
                            title: 'Số tiền', dataIndex: 'amount', width: 125, align: 'right' as const,
                            render: (amount: number) => <Text strong style={{ color: '#00ab56' }}>+{fmt(amount)} đ</Text>,
                        },
                        {
                            title: '', key: 'actions', width: 82, align: 'center' as const,
                            render: (_: unknown, bonus: any) => {
                                if (bonus.isAutomatic) return <Tooltip title="Khoản thưởng tự động theo kết quả tuần"><LockOutlined className="att-bonus-auto-lock" /></Tooltip>;
                                if (!canManageBonuses || isCurrentPeriodLocked) return null;
                                return (
                                    <Space size={6}>
                                        <Tooltip title="Sửa"><Button size="small" icon={<EditOutlined />} onClick={() => openBonusEditor(bonus)} /></Tooltip>
                                        <Tooltip title="Xóa"><Button size="small" danger icon={<DeleteOutlined />} onClick={() => Modal.confirm({
                                            title: 'Xóa khoản thưởng?',
                                            content: 'Thao tác sẽ được ghi vào lịch sử dù đã xóa.',
                                            okText: 'Xóa', okType: 'danger', cancelText: 'Hủy',
                                            onOk: () => handleDeleteBonus(bonus),
                                        })} /></Tooltip>
                                    </Space>
                                );
                            },
                        },
                    ]}
                    summary={() => managedBonuses.length > 0 ? (
                        <Table.Summary.Row>
                            <Table.Summary.Cell index={0} colSpan={5}><Text strong>{normalizedManageSearch ? 'Tổng kết quả tìm kiếm' : 'Tổng cộng'}</Text></Table.Summary.Cell>
                            <Table.Summary.Cell index={5} align="right"><Text strong style={{ color: '#00ab56' }}>+{fmt(filteredManagedBonusTotal)} đ</Text></Table.Summary.Cell>
                            <Table.Summary.Cell index={6} />
                        </Table.Summary.Row>
                    ) : null}
                />

                {visibleBonusAuditLog.length > 0 && (
                    <section className="att-bonus-audit">
                        <div className="att-bonus-audit-head">
                            <div><HistoryOutlined /><Text strong>Lịch sử chỉnh sửa thưởng</Text></div>
                            <Tag>{visibleBonusAuditLog.length} thao tác</Tag>
                        </div>
                        <Table
                            className="att-personal-bonus-table att-bonus-audit-table"
                            dataSource={[...visibleBonusAuditLog].reverse().map(l => ({ ...l, key: l.id }))}
                            pagination={visibleBonusAuditLog.length > 5 ? { pageSize: 5, size: 'small' } : false}
                            size="small"
                            scroll={{ x: 850 }}
                            columns={[
                                { title: 'Thời gian', dataIndex: 'timestamp', key: 'ts', width: 150, render: (t: string) => <Text type="secondary" style={{ fontSize: 11 }}>{t}</Text> },
                                {
                                    title: 'Người thay đổi',
                                    key: 'changedBy',
                                    width: 150,
                                    render: (_: unknown, record: FineAuditLog) => (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                            <Text strong style={{ fontSize: 12 }}>{record.changedByName || record.changedBy || 'Chưa ghi nhận'}</Text>
                                            {record.changedByName && record.changedBy && record.changedByName !== record.changedBy && (
                                                <Text type="secondary" style={{ fontSize: 11 }}>{record.changedBy}</Text>
                                            )}
                                        </div>
                                    ),
                                },
                                { title: 'Thao tác', dataIndex: 'action', key: 'action', width: 70, render: (a: string) => <Tag color={auditColorMap[a]} style={{ fontWeight: 700, fontSize: 10 }}>{auditLabelMap[a]}</Tag> },
                                { title: 'Nội dung', dataIndex: 'note', key: 'note', render: (n: string) => <Text style={{ fontSize: 12 }}>{n}</Text> },
                                {
                                    title: 'Thay đổi', key: 'diff', width: 220,
                                    render: (_: any, r: BonusAuditLog) => r.action === 'edit' && r.before && r.after ? (
                                        <div style={{ fontSize: 11 }}>
                                            {r.before.amount !== r.after.amount && <div><Text delete type="secondary">{fmt(r.before.amount!)}</Text>{' → '}<Text strong style={{ color: '#1890ff' }}>{fmt(r.after.amount!)}</Text></div>}
                                            {r.before.detail !== r.after.detail && <div style={{ color: '#888', fontStyle: 'italic' }}>"{r.before.detail}" → "{r.after.detail}"</div>}
                                        </div>
                                    ) : null,
                                },
                            ]}
                        />
                    </section>
                )}
            </div>
        );
    };

    const renderBonuses = () => bonusCategory === 'sales'
        ? renderSalesBonus()
        : renderAdditionalBonuses();

    // ============================================
    // TAB 4: PHẠT
    // ============================================
    const renderFines = () => {
        // The persisted ledger is safe to show as soon as the core snapshot
        // arrives. Reconciliation and auxiliary sources then append rows
        // progressively instead of blocking the whole tab behind the slowest
        // source.
        if (!isCoreSnapshotReady) {
            return (
                <Card style={{ marginTop: 4 }} bodyStyle={{ padding: '72px 24px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
                        <Spin size="large" />
                        <Text strong>Đang tải sổ phạt...</Text>
                        <Text type="secondary" style={{ textAlign: 'center' }}>
                            Các khoản đã ghi nhận sẽ hiển thị trước; dữ liệu đối soát bổ sung sẽ cập nhật tiếp sau đó.
                        </Text>
                    </div>
                </Card>
            );
        }

        // Gộp phạt gốc + phạt thủ công, đánh dấu nguồn
        const findFineWaiver = (fine: FineRecord) => fineWaivers.filter(isActiveFineWaiver).find(item =>
            (fine.id && item?.fine?.id === fine.id)
            || (fine.attendanceLogId && item?.fine?.attendanceLogId === fine.attendanceLogId)
            || getFineContentKey(item?.fine) === getFineContentKey(fine)
        );
        const systemFineRow = (fine: FineRecord, key: string) => {
            // Some automatic penalties are reconciled later with a corrected
            // description/time. Match the amnesty by durable source ID first,
            // so that a wording change cannot make a waived fine reappear.
            const waiver = findFineWaiver(fine);
            if (waiver) {
                return {
                    ...fine,
                    key,
                    empName: employees.find(e => e.id === fine.empId)?.name,
                    isManual: false,
                    manualIndex: -1,
                    overrideKey: getFineOverrideKey(fine),
                    isWaived: true,
                    waiverReason: waiver.reason,
                    waivedAt: waiver.waivedAt,
                };
            }
            const overrideKey = getFineOverrideKey(fine);
            const overridden = applyFineOverride(fine);
            if (overridden.disabled) return null;
            return {
                ...overridden,
                key,
                empName: employees.find(e => e.id === overridden.empId)?.name,
                isManual: false,
                manualIndex: -1,
                overrideKey,
                source: overridden.source,
            };
        };
        const liveSystemFineIds = new Set([
            ...extraFines,
            ...autoVatOverdueFines,
            ...autoDeadlineOverdueFines,
            ...autoEvidenceOverdueFines,
            ...autoStockCheckMissingFines,
        ].map(fine => String((fine as any).id || '')).filter(Boolean));
        const liveSystemFineContentKeys = new Set([
            ...extraFines,
            ...autoVatOverdueFines,
            ...autoDeadlineOverdueFines,
            ...autoEvidenceOverdueFines,
            ...autoStockCheckMissingFines,
        ].map(fine => getFineContentKey(fine)));
        const liveAttendanceLogIds = new Set(
            [...extraFines, ...autoVatOverdueFines, ...autoDeadlineOverdueFines, ...autoEvidenceOverdueFines, ...autoStockCheckMissingFines]
                .map(fine => String((fine as any).attendanceLogId || ''))
                .filter(Boolean),
        );
        // A locked period is an immutable payroll statement. The fines tab
        // must use the same frozen list instead of rebuilding it from today's
        // live tracking tables (which can change after the period was closed).
        const combinedFinesRaw = isCurrentPeriodLocked
            ? overviewFines
                .filter(f => inOverviewRange(f.date))
                .map((fine, i) => ({
                    ...fine,
                    key: fine.id || `locked-fine-${i}`,
                    empName: employees.find(e => e.id === fine.empId)?.name,
                    isManual: fine.source === 'manual',
                    manualIndex: -1,
                }))
            : [
            ...finesData
                .filter(f => inOverviewRange(finePeriodDate(f)))
                .map((f, i) => systemFineRow(f, `base-${i}`))
                .filter(Boolean),
            ...extraFines
                .map((f, i) => ({ fine: f, manualIndex: i }))
                .filter(({ fine }) => inOverviewRange(finePeriodDate(fine)))
                .map(({ fine, manualIndex }) => {
                    const waiver = findFineWaiver(fine);
                    return waiver
                        ? systemFineRow(fine, fine.id || `waived-persisted-${manualIndex}`)
                        : { ...fine, key: fine.id || `manual-${manualIndex}`, empName: employees.find(e => e.id === fine.empId)?.name, isManual: true, manualIndex, source: fine.source };
                })
                .filter(Boolean),
            ...autoVatOverdueFines
                .filter(f => inOverviewRange(finePeriodDate(f)))
                .map((f, i) => systemFineRow(f, `vat-${i}`))
                .filter(Boolean),
            ...autoDeadlineOverdueFines
                .filter(f => inOverviewRange(finePeriodDate(f)))
                .map((f, i) => systemFineRow(f, `deadline-${i}`))
                .filter(Boolean),
            ...autoEvidenceOverdueFines
                .filter(f => inOverviewRange(finePeriodDate(f)))
                .map((f, i) => systemFineRow(f, `evidence-${i}`))
                .filter(Boolean),
            ...autoStockCheckMissingFines
                .filter(f => inOverviewRange(finePeriodDate(f)))
                .map((f, i) => systemFineRow(f, `stock-check-${i}`))
                .filter(Boolean),
            ...fineWaivers
                .filter(waiver => isActiveFineWaiver(waiver) && inOverviewRange(finePeriodDate(waiver.fine))
                    && (waiver.fine?.id
                        ? !liveSystemFineIds.has(String(waiver.fine.id))
                        : !liveSystemFineContentKeys.has(getFineContentKey(waiver.fine)))
                    && (!waiver.fine?.attendanceLogId || !liveAttendanceLogIds.has(String(waiver.fine.attendanceLogId))))
                .map((waiver, i) => ({
                    ...waiver.fine,
                    key: `waived-${waiver.id || i}`,
                    empName: employees.find(e => e.id === waiver.fine.empId)?.name,
                    isManual: false,
                    manualIndex: -1,
                    isWaived: true,
                    waiverReason: waiver.reason,
                    waivedAt: waiver.waivedAt,
                })),
        ];
        const vatRows = new Map<string, any>();
        const combinedFines = combinedFinesRaw.filter(fine => {
            if (isTemporarilyExcludedFine(fine)) return false;
            if (isVatFineOutsideSchedule(fine)) return false;
            const detailText = String(fine.detail || '');
            const isVatFine = fine.source === 'purchase_vat_overdue'
                || String(fine.type || '').toLocaleLowerCase('vi-VN').includes('vat')
                || detailText.toLocaleLowerCase('vi-VN').includes('hđ vat');
            if (!isVatFine) return true;
            const codeMatch = detailText.match(/(?:pn[-\s]*)?(\d{6}\s*-\s*\d{3})/i);
            const code = codeMatch?.[1]?.replace(/\s+/g, '') || detailText.trim().toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ');
            const stage = fine.source === 'purchase_vat_overdue'
                ? Number(String(fine.id || '').match(/-stage-(\d+)$/)?.[1] || 1)
                : 1;
            const key = `${fine.empId}|vat|${code.toLocaleLowerCase('vi-VN')}|${stage}`;
            const existing = vatRows.get(key);
            if (existing) {
                if (fine.source === 'purchase_vat_overdue' && existing.source !== 'purchase_vat_overdue') vatRows.set(key, fine);
                return false;
            }
            vatRows.set(key, fine);
            return true;
        });
        // If the system row arrived after a duplicate manual row, replace it
        // in-place while preserving the rest of the table ordering.
        vatRows.forEach((fine, key) => {
            const index = combinedFines.findIndex(row => {
                const detail = String(row.detail || '');
                const match = detail.match(/(?:pn[-\s]*)?(\d{6}\s*-\s*\d{3})/i);
                const code = match?.[1]?.replace(/\s+/g, '') || detail.trim().toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ');
                const stage = row.source === 'purchase_vat_overdue'
                    ? Number(String(row.id || '').match(/-stage-(\d+)$/)?.[1] || 1)
                    : 1;
                return `${row.empId}|vat|${code.toLocaleLowerCase('vi-VN')}|${stage}` === key;
            });
            if (index >= 0) combinedFines[index] = fine;
        });
        const getFineSortTime = (fine: any) => {
            const parsed = dayjs(finePeriodDate(fine));
            return parsed.isValid() ? parsed.valueOf() : 0;
        };
        // Never return NaN from the comparator: one legacy malformed date
        // used to preserve insertion order and put older fines above 13/08.
        combinedFines.sort((a, b) => getFineSortTime(b) - getFineSortTime(a));
        const scopedFines = canViewAllPayroll
            ? combinedFines
            : currentEmployeePayroll
                ? combinedFines.filter(fine => fine.empId === currentEmployeePayroll.id)
                : [];
        const fineEmployeeOptions = Array.from(new Map(
            scopedFines.map(f => [
                f.empId,
                employees.find(e => e.id === f.empId)?.name || f.empName || `Nhân viên #${f.empId}`,
            ])
        ).entries())
            .map(([id, name]) => ({ value: id, label: name }))
            .sort((a, b) => a.label.localeCompare(b.label, 'vi'));
        const effectiveFineEmployeeFilter = canViewAllPayroll ? fineEmployeeFilter : currentEmployeePayroll?.id ?? 'all';
        const filteredFines = effectiveFineEmployeeFilter === 'all'
            ? scopedFines
            : scopedFines.filter(f => f.empId === effectiveFineEmployeeFilter);
        const getEcommerceFineKind = (fine: any): 'overdue' | 'mismatch' | null => {
            if (fine?.source === 'ecommerce_overdue' || fine?.type === 'Đơn TMDT trễ hạn') return 'overdue';
            if (fine?.source === 'ecommerce_mismatch' || fine?.type === 'Đơn TMDT cần kiểm tra quá ngày') return 'mismatch';
            return null;
        };
        const tableFines = (() => {
            const rows: any[] = [];
            const groups = new Map<string, any>();
            filteredFines.forEach((fine: any) => {
                const kind = getEcommerceFineKind(fine);
                if (!kind) {
                    rows.push(fine);
                    return;
                }
                const key = `${fine.empId}|${kind}`;
                let group = groups.get(key);
                if (!group) {
                    group = {
                        key: `ecommerce-group-${key}`,
                        empId: fine.empId,
                        empName: fine.empName,
                        type: kind === 'overdue' ? 'Đơn TMDT trễ hẹn' : 'Đơn TMDT cần kiểm tra quá ngày',
                        source: fine.source,
                        date: isCurrentPeriodLocked ? fine.date : finePeriodDate(fine),
                        amount: 0,
                        isEcommerceGroup: true,
                        ecommerceKind: kind,
                        ecommerceDetails: [],
                    };
                    groups.set(key, group);
                    rows.push(group);
                }
                group.amount += fine.isWaived ? 0 : Number(fine.amount || 0);
                const fineDate = isCurrentPeriodLocked ? fine.date : finePeriodDate(fine);
                group.date = dayjs(fineDate).isAfter(dayjs(group.date)) ? fineDate : group.date;
                group.ecommerceDetails.push(fine);
            });
            const ecommercePriority = (row: any) => row?.isEcommerceGroup
                ? (row.ecommerceKind === 'overdue' ? 0 : 1)
                : 2;
            return rows.sort((left, right) => {
                const priorityDiff = ecommercePriority(left) - ecommercePriority(right);
                if (priorityDiff !== 0) return priorityDiff;
                return getFineSortTime(right) - getFineSortTime(left);
            });
        })();
        const bulkSelectableRows = tableFines.filter(row => fineBulkSelectionKey(row) !== null);
        const bulkSelectableKeys = new Set(bulkSelectableRows.map(row => fineBulkSelectionKey(row)!));
        const selectedFineRows = bulkSelectableRows.filter(row => selectedFineKeys.includes(fineBulkSelectionKey(row)!));
        const selectedFineTotal = selectedFineRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
        const selectedFineEmployeeName = canViewAllPayroll
            ? (effectiveFineEmployeeFilter === 'all'
                ? ''
                : fineEmployeeOptions.find(option => option.value === effectiveFineEmployeeFilter)?.label || '')
            : currentEmployeePayroll?.name || '';
        const totalFineAmount = filteredFines.reduce((sum, f) => sum + ((f as any).isWaived ? 0 : f.amount), 0);
        const getCurrentVatOverdueDays = (fine: any) => {
            const detail = String(fine?.detail || '');
            if (fine?.source === 'returns_overdue') {
                const returnId = Number(String(fine?.id || '').match(/^return-overdue-(\d+)/)?.[1]);
                const trackedReturn = returnOverdueTracking.find(item => Number(item.id) === returnId);
                const returnAt = dayjs(trackedReturn?.complaintDate || trackedReturn?.returnDate);
                if (returnAt.isValid()) {
                    return Math.max(1, getReturnFineStage(returnAt));
                }
                const stage = Number(String(fine?.id || '').match(/-stage-(\d+)$/)?.[1]);
                return Number.isFinite(stage) ? stage : 1;
            }
            if (fine?.source === 'refunds_overdue') {
                const refundId = Number(String(fine?.id || '').match(/^refund-overdue-(\d+)/)?.[1]);
                const trackedRefund = refundOverdueTracking.find(item => Number(item.id) === refundId);
                const refundAt = dayjs(trackedRefund?.refundDate);
                if (refundAt.isValid()) {
                    return Math.max(1, getRefundFineStage(refundAt));
                }
                const stage = Number(String(fine?.id || '').match(/-stage-(\d+)/)?.[1]);
                return Number.isFinite(stage) ? stage : 1;
            }
            const isVatFine = fine?.source === 'purchase_vat_overdue'
                || String(fine?.type || '').toLocaleLowerCase('vi-VN').includes('vat')
                || detail.toLocaleLowerCase('vi-VN').includes('hđ vat');
            if (!isVatFine) return null;

            const purchaseId = Number(String(fine?.id || '').match(/^vat-overdue-(\d+)/)?.[1]);
            const purchaseCode = detail.match(/(?:pn[-\s]*)?(\d{6}\s*-\s*\d{3})/i)?.[1]?.replace(/\s+/g, '').toLocaleLowerCase('vi-VN');
            const purchase = purchaseVatTracking.find(item =>
                (Number.isFinite(purchaseId) && Number(item.id) === purchaseId)
                || (purchaseCode && String(item.poNumber || '').replace(/\s+/g, '').toLocaleLowerCase('vi-VN') === purchaseCode)
            );
            const purchaseAt = dayjs(purchase?.purchaseDate || purchase?.createdAt);
            if (purchaseAt.isValid()) {
                return Math.max(VAT_FIRST_FINE_AFTER_DAYS, countVatChargeableDays(purchaseAt, dayjs()));
            }

            const savedDays = Number(detail.match(/quá hạn\s+(\d+)\s+ngày/i)?.[1]);
            return Number.isFinite(savedDays) ? savedDays : null;
        };
        const fineDetailCellStyle = {
            minWidth: 0,
            whiteSpace: 'normal',
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
            lineHeight: 1.45,
        } as const;

        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {!areFineSourcesReady && (
                    <Alert
                        type="info"
                        showIcon
                        message="Đang bổ sung dữ liệu đối soát"
                        description="Các khoản phạt đã ghi nhận đang hiển thị trước. VAT, trả hàng, hàng hoàn, công việc và kiểm hàng sẽ tự cập nhật khi tải xong."
                    />
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <Title level={4} style={{ margin: 0, color: '#ff4d4f' }}>Khấu trừ & Phạt</Title>
                        <Tag color="error" style={{ fontWeight: 800, fontSize: 13, padding: '2px 12px' }}>
                            {canViewAllPayroll && effectiveFineEmployeeFilter !== 'all'
                                ? `${filteredFines.length}/${scopedFines.length} khoản`
                                : `${filteredFines.length} khoản`}
                        </Tag>
                        {canViewAllPayroll && (
                            <Space size={8}>
                                <Text type="secondary" style={{ fontSize: 12, fontWeight: 700 }}>Lọc nhân viên</Text>
                                <Select
                                    size="middle"
                                    value={fineEmployeeFilter}
                                    onChange={(value) => setFineEmployeeFilter(value as number | 'all')}
                                    showSearch
                                    optionFilterProp="label"
                                    style={{ width: 220 }}
                                    options={[
                                        { value: 'all', label: 'Tất cả nhân viên' },
                                        ...fineEmployeeOptions,
                                    ]}
                                />
                            </Space>
                        )}
                    </div>
                    {isAdmin && !isCurrentPeriodLocked && (
                        <Button
                            type="primary"
                            danger
                            icon={<PlusOutlined />}
                            disabled={bulkFineDeleting}
                            onClick={() => { setEditingFine(null); fineForm.resetFields(); fineForm.setFieldsValue({ date: dayjs() }); setFineModalOpen(true); }}
                            style={{ fontWeight: 700 }}
                        >
                            Thêm phạt thủ công
                        </Button>
                    )}
                </div>

                {/* Tổng phạt summary */}
                <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '12px 20px', borderRadius: 10,
                    background: 'linear-gradient(135deg, #fff1f0 0%, #ffccc7 100%)',
                    border: '1px solid #ffa39e',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <WarningOutlined style={{ color: '#ff4d4f', fontSize: 16 }} />
                        <Text strong style={{ color: '#cf1322', fontSize: 13 }}>
                            {canViewAllPayroll && effectiveFineEmployeeFilter === 'all'
                                ? 'Tổng khấu trừ tháng này'
                                : `Tổng khấu trừ của ${selectedFineEmployeeName || 'bạn'}`}
                        </Text>
                    </div>
                    <Text strong style={{ color: '#cf1322', fontSize: 18 }}>- {fmt(totalFineAmount)}</Text>
                </div>

                {isAdmin && !isCurrentPeriodLocked && (
                    <Space wrap>
                        <Button danger icon={<DeleteOutlined />} loading={bulkFineDeleting}
                            disabled={!selectedFineRows.length || selectedFineRows.length > 200}
                            onClick={() => handleBulkDeleteFines(selectedFineRows)}>
                            Xóa các khoản đã chọn ({selectedFineRows.length})
                        </Button>
                        <Button disabled={!selectedFineRows.length || bulkFineDeleting} onClick={() => setSelectedFineKeys([])}>Bỏ chọn</Button>
                        <Text type="secondary">{selectedFineRows.length
                            ? `Đã chọn ${selectedFineRows.length} khoản · ${fmt(selectedFineTotal)}`
                            : 'Tích ô để chọn nhiều khoản phạt; có thể chọn qua nhiều trang (tối đa 200 khoản/lần).'}</Text>
                    </Space>
                )}
                <Card bodyStyle={{ padding: 0 }} style={{ borderTop: '3px solid #ff4d4f' }}>
                    <Table
                        className="att-fines-table"
                        dataSource={tableFines}
                        rowKey={(record: any) => fineBulkSelectionKey(record) || String(record.key)}
                        loading={bulkFineDeleting}
                        rowSelection={isAdmin && !isCurrentPeriodLocked ? {
                            columnWidth: 44,
                            selectedRowKeys: selectedFineRows.map(row => fineBulkSelectionKey(row)!),
                            preserveSelectedRowKeys: true,
                            onChange: keys => setSelectedFineKeys(keys.map(String).filter(key => bulkSelectableKeys.has(key))),
                            getCheckboxProps: (record: any) => ({
                                disabled: bulkFineDeleting || !fineBulkSelectionKey(record),
                                'aria-label': `Chọn khoản phạt của ${record.empName || `nhân viên #${record.empId}`}`,
                            }),
                        } : undefined}
                        pagination={{ pageSize: 10, size: 'small', showTotal: () => `Tổng ${filteredFines.length} khoản · ${tableFines.length} dòng` }}
                        size="middle"
                        tableLayout="fixed"
                        scroll={{ x: 900 }}
                        expandable={{
                            rowExpandable: (record: any) => Boolean(record.isEcommerceGroup),
                            expandedRowRender: (record: any) => (
                                <div style={{ padding: '4px 12px 8px 36px', display: 'flex', flexDirection: 'column', gap: 5 }}>
                                    <Text type="secondary" style={{ fontSize: 11, fontWeight: 700 }}>
                                        Chi tiết {record.ecommerceDetails.length} đơn TMDT {record.ecommerceKind === 'overdue' ? 'trễ hẹn' : 'cần kiểm tra quá ngày'}:
                                    </Text>
                                    {record.ecommerceDetails.map((fine: any) => (
                                        <div key={fine.id || `${fine.orderNumber}-${fine.date}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', fontSize: 12 }}>
                                            <Text style={{ flex: '1 1 0', minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                                                {fine.orderNumber || fine.ecommerceExportId || 'Đơn không rõ mã'}
                                                <Text type="secondary"> · {isCurrentPeriodLocked ? fine.detail : fineDisplayDetail(fine)}</Text>
                                            </Text>
                                            <Text strong style={{ flex: '0 0 auto', color: fine.isWaived ? '#389e0d' : '#ff4d4f', whiteSpace: 'nowrap' }}>
                                                {fine.isWaived ? '0 đ' : `- ${fmt(fine.amount)}`}
                                            </Text>
                                        </div>
                                    ))}
                                </div>
                            ),
                        }}
                        columns={[
                            {
                                title: 'Nhân viên', dataIndex: 'empName', key: 'name', width: 115,
                                render: (n: string) => <Text strong style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{n}</Text>,
                            },
                            {
                                title: 'Lỗi vi phạm', dataIndex: 'type', key: 'type', width: 110,
                                render: (t: string, record: any) => record.isEcommerceGroup
                                    ? <Space size={5} wrap><Tag color="volcano" style={{ margin: 0, fontWeight: 700, fontSize: 10 }}>{record.ecommerceKind === 'overdue' ? 'TMDT TRỄ HẸN' : 'TMDT CẦN KIỂM TRA'}</Tag><Badge count={record.ecommerceDetails.length} color="#fa541c" /></Space>
                                    : <Tag color="error" style={{ margin: 0, fontWeight: 700, fontSize: 10, textTransform: 'uppercase', whiteSpace: 'normal', lineHeight: 1.3 }}>{t}</Tag>,
                            },
                            {
                                title: 'Trạng thái', key: 'status', width: 100,
                                render: (_: unknown, record: any) => record.isEcommerceGroup ? (
                                    <Text type="secondary" style={{ fontSize: 12 }}>{record.ecommerceDetails.every((fine: any) => fine.isWaived) ? 'Đã miễn toàn bộ' : 'Đang áp dụng'}</Text>
                                ) : record.isWaived ? (
                                    <Tooltip title={record.waiverReason || 'Vi phạm đã được ghi nhận nhưng không khấu trừ lương.'}>
                                        <Tag color="success" style={{ margin: 0, fontWeight: 800, fontSize: 10, whiteSpace: 'normal', lineHeight: 1.3 }}>ĐÃ MIỄN PHẠT</Tag>
                                    </Tooltip>
                                ) : (() => {
                                    const overdueDays = getCurrentVatOverdueDays(record);
                                    return overdueDays != null ? (
                                        <Tag color="error" style={{ margin: 0, fontWeight: 800, fontSize: 10, whiteSpace: 'normal', lineHeight: 1.35 }}>
                                            QUÁ HẠN {overdueDays} NGÀY
                                        </Tag>
                                    ) : <Text type="secondary" style={{ fontSize: 12 }}>Đang áp dụng</Text>;
                                })(),
                            },
                            {
                                title: 'Thời gian', dataIndex: 'date', key: 'date', width: 95,
                                render: (date: string) => {
                                    const d = date ? dayjs(date) : null;
                                    if (!d?.isValid()) return <Text type="secondary">-</Text>;
                                    return (
                                        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
                                            <Text strong style={{ fontSize: 12 }}>{d.format('DD/MM/YYYY')}</Text>
                                            <Text type="secondary" style={{ fontSize: 11 }}>{d.format('HH:mm')}</Text>
                                        </div>
                                    );
                                },
                            },
                            {
                                title: 'Chi tiết', dataIndex: 'detail', key: 'detail', width: 235,
                                className: 'att-fines-detail-column',
                                render: (d: string, record: any) => {
                                    if (record.isEcommerceGroup) {
                                        const waivedCount = record.ecommerceDetails.filter((fine: any) => fine.isWaived).length;
                                        return (
                                            <div style={fineDetailCellStyle}>
                                                <Text style={{ color: '#595959', fontWeight: 600 }}>
                                                    {record.ecommerceDetails.length} đơn {record.ecommerceKind === 'overdue' ? 'trễ SLA' : 'cần kiểm tra quá ngày'} · chia đều cho nhân sự chính thức
                                                </Text>
                                                <Text type="secondary" style={{ display: 'block', marginTop: 3, fontSize: 11 }}>
                                                    {waivedCount > 0 ? `${waivedCount}/${record.ecommerceDetails.length} đơn đã miễn phạt` : 'Bấm mũi tên để xem danh sách đơn'}
                                                </Text>
                                            </div>
                                        );
                                    }
                                    // 1. Phạt xử lý Trả hàng quá hạn
                                    if (record.source === 'returns_overdue') {
                                        const code = String(d).match(/^Phiếu\s+(.+?)(?:\s+-\s+đơn\s+|\s+quá \d+ ngày)/i)?.[1] || '-';
                                        const orderNumber = String(d).match(/\s+-\s+đơn\s+(.+?)\s+quá \d+ ngày/i)?.[1];
                                        const fineStage = String(d).match(/phạt lần\s+(\d+)/i)?.[1] || '1';
                                        return (
                                            <div style={fineDetailCellStyle}>
                                                <Space size={[4, 4]} wrap>
                                                    <Text style={{ color: '#595959', fontWeight: 500 }}>Trễ xử lý Trả hàng · phạt lần {fineStage}</Text>
                                                    <Tag color="volcano" style={{ margin: 0, fontWeight: 700, fontFamily: 'monospace', fontSize: 11 }}>
                                                        {code}
                                                    </Tag>
                                                </Space>
                                                {orderNumber && <Text type="secondary" style={{ display: 'block', marginTop: 2, fontSize: 11 }}>Mã đơn: {orderNumber}</Text>}
                                            </div>
                                        );
                                    }

                                    if (record.source === 'refunds_overdue') {
                                        const code = String(d).match(/^Phiếu\s+(.+?)(?:\s+-\s+đơn\s+|\s+quá \d+ ngày)/i)?.[1] || '-';
                                        const orderNumber = String(d).match(/\s+-\s+đơn\s+(.+?)\s+quá \d+ ngày/i)?.[1];
                                        const fineStage = String(d).match(/phạt lần\s+(\d+)/i)?.[1] || '1';
                                        return (
                                            <div style={fineDetailCellStyle}>
                                                <Space size={[4, 4]} wrap>
                                                    <Text style={{ color: '#595959', fontWeight: 500 }}>Trễ xử lý Hàng hoàn · phạt lần {fineStage}</Text>
                                                    <Tag color="orange" style={{ margin: 0, fontWeight: 700, fontFamily: 'monospace', fontSize: 11 }}>
                                                        {code}
                                                    </Tag>
                                                </Space>
                                                {orderNumber && <Text type="secondary" style={{ display: 'block', marginTop: 2, fontSize: 11 }}>Mã đơn: {orderNumber}</Text>}
                                            </div>
                                        );
                                    }

                                    // 2. Phạt Trả hàng do đóng gói sai (Returns)
                                    if (record.source === 'returns') {
                                        const match = String(d).match(/Mã phiếu:\s*([^)]+)/);
                                        const code = match?.[1]?.trim();
                                        if (code) {
                                            return (
                                                <Space size={[4, 4]} wrap style={fineDetailCellStyle}>
                                                    <Text style={{ color: '#595959', fontWeight: 500 }}>Phát sinh THHT</Text>
                                                    <Tag color="magenta" style={{ margin: 0, fontWeight: 700, fontFamily: 'monospace', fontSize: 12, border: 'none', background: '#fff0f6', color: '#c41d7f' }}>
                                                        <Text copyable={{ text: code }} style={{ color: 'inherit', fontSize: 'inherit', fontWeight: 'inherit', fontFamily: 'inherit' }}>
                                                            {code}
                                                        </Text>
                                                    </Tag>
                                                </Space>
                                            );
                                        }
                                    }

                                    // Chỉ giữ thông tin đối soát chính trên bảng;
                                    // danh sách sản phẩm đầy đủ vẫn xem được khi rê chuột.
                                    if (record.source === 'prepack-shortfall') {
                                        const shortfallDate = String(d).match(/^Ngày\s+(.+?),/i)?.[1];
                                        return (
                                            <Tooltip title={d}>
                                                <Space size={[4, 4]} wrap style={fineDetailCellStyle}>
                                                    <Text style={{ color: '#595959', fontWeight: 600 }}>Thiếu chỉ tiêu đóng gói</Text>
                                                    <Tag color="orange" style={{ margin: 0, fontWeight: 700, fontSize: 11 }}>
                                                        {shortfallDate || 'Dưới 90%'}
                                                    </Tag>
                                                </Space>
                                            </Tooltip>
                                        );
                                    }

                                    // 3. Phạt Đi muộn (Attendance)
                                    const lateMatch = String(d).match(/^Đi muộn ca (sáng|chiều) (\d+) phút \(Mức (Nhẹ|TB|Nặng)\)/);
                                    if (record.source === 'attendance' && lateMatch) {
                                        const [, ca, minutes, level] = lateMatch;
                                        const levelColors: Record<string, { bg: string, text: string }> = {
                                            'Nhẹ': { bg: '#fffbe6', text: '#d48806' },
                                            'TB': { bg: '#fff7e6', text: '#d46b08' },
                                            'Nặng': { bg: '#fff1f0', text: '#cf1322' }
                                        };
                                        const color = levelColors[level] || { bg: '#f5f5f5', text: '#595959' };
                                        return (
                                            <div style={fineDetailCellStyle}>
                                                <Space size={[6, 4]} wrap>
                                                    <Text style={{ color: '#595959', fontWeight: 500 }}>Trễ ca {ca} <span style={{ fontWeight: 700, color: '#262626' }}>{minutes} phút</span></Text>
                                                    <Tag style={{ margin: 0, fontWeight: 700, fontSize: 10, border: 'none', background: color.bg, color: color.text }}>
                                                        MỨC {level.toUpperCase()}
                                                    </Tag>
                                                </Space>
                                                {record.isWaived && (
                                                    <Text style={{ display: 'block', marginTop: 4, color: '#237804', fontSize: 11, fontWeight: 700 }}>
                                                        Lý do miễn: {record.waiverReason || `Đạt chuỗi đúng giờ 7 ngày liên tiếp; lần đi muộn ${minutes} phút thuộc mức được miễn.`}
                                                    </Text>
                                                )}
                                            </div>
                                        );
                                    }

                                    // 4. Phạt VAT quá hạn (Purchase VAT Overdue)
                                    if (record.source === 'purchase_vat_overdue' || d.includes('chưa cập nhật HĐ VAT')) {
                                        const cleanText = d.replace(/\s*quá 5 ngày chưa cập nhật HĐ VAT\s*$/, '');
                                        const poCode = cleanText.replace(/^Phiếu\s+/, '');
                                        const overdueDays = d.match(/quá hạn\s+(\d+)\s+ngày/i)?.[1] || '5';
                                        const fineStage = d.match(/phạt lần\s+(\d+)/i)?.[1] || '1';
                                        const parts = poCode.split(/\s*-\s*/);
                                        const rawCode = parts[0].trim();
                                        const code = /^PN[-\s]/i.test(rawCode)
                                            ? rawCode.replace(/\s+/g, '')
                                            : `PN-${rawCode.replace(/\s+/g, '')}`;
                                        const supplier = parts.slice(1).join(' - ');
                                        return (
                                            <div style={fineDetailCellStyle}>
                                                <Space size={[4, 4]} wrap>
                                                    <Text style={{ color: '#595959', fontWeight: 500 }}>Trễ HĐ VAT — quá hạn {overdueDays} ngày · phạt lần {fineStage}</Text>
                                                <Tag color="cyan" style={{ margin: 0, fontWeight: 700, fontFamily: 'monospace', fontSize: 11, border: 'none', background: '#e6fffb', color: '#08979c' }}>
                                                    <Text copyable={{ text: code }} style={{ color: 'inherit', fontSize: 'inherit', fontWeight: 'inherit', fontFamily: 'inherit' }}>
                                                        {code}
                                                    </Text>
                                                </Tag>
                                                </Space>
                                                {supplier && <Text type="secondary" style={{ display: 'block', marginTop: 2, fontSize: 11, ...fineDetailCellStyle }}>Nhà cung cấp: {supplier}</Text>}
                                            </div>
                                        );
                                    }

                                    // 5. Trễ deadline công việc (Daily Task Overdue)
                                    const isEvidenceTaskFine = record.source === 'daily_task_evidence_overdue'
                                        || record.source === 'assignment_evidence_overdue'
                                        || record.source === 'daily_task_evidence_rejected'
                                        || String(record.id || '').startsWith('dailyTaskEvidencePenalty:')
                                        || String(record.id || '').startsWith('assignmentEvidencePenalty:')
                                        || String(record.id || '').startsWith('rejectedEvidencePenalty:');
                                    if (isEvidenceTaskFine) {
                                        const taskId = record.taskId
                                            || String(record.id || '').match(/^(?:dailyTaskEvidencePenalty|assignmentEvidencePenalty|rejectedEvidencePenalty):(\d+):/)?.[1];
                                        const taskCode = record.taskCode
                                            || (taskId ? `CV-${String(taskId).padStart(4, '0')}` : 'CV-KHÔNG-RÕ');
                                        const cycle = Number(record.cycle)
                                            || Number(String(d).match(/lần\s+(\d+)/i)?.[1])
                                            || 1;
                                        const multiplier = Number(record.multiplier)
                                            || Number(String(d).match(/phạt\s+x(\d+)/i)?.[1])
                                            || cycle;
                                        const taskTitle = record.taskTitle || String(d)
                                            .replace(/\s*-\s*lần\s+\d+\s*:\s*chưa nộp bằng chứng(?:,\s*phạt\s*x\d+)?\s*$/i, '')
                                            .replace(/\s*-\s*hết ngày chưa nộp bằng chứng\s*$/i, '')
                                            .replace(/\s*-\s*bằng chứng bị .* từ chối(?:\s+lần\s+\d+)?(?:,\s*phạt\s*x\d+)?\s*$/i, '')
                                            .trim();
                                        const rejectedEvidence = record.source === 'daily_task_evidence_rejected'
                                            || String(record.id || '').startsWith('rejectedEvidencePenalty:');
                                        return (
                                            <div style={fineDetailCellStyle}>
                                                <Space size={[6, 4]} wrap>
                                                    <Text style={{ color: '#595959', fontWeight: 600 }}>{taskTitle || 'Công việc'}</Text>
                                                    <Tag color="geekblue" style={{ margin: 0, fontWeight: 800, fontFamily: 'monospace', fontSize: 11, border: 'none', background: '#f0f5ff', color: '#1d39c4' }}>
                                                        <Text copyable={{ text: taskCode }} style={{ color: 'inherit', fontSize: 'inherit', fontWeight: 'inherit', fontFamily: 'inherit' }}>
                                                            {taskCode}
                                                        </Text>
                                                    </Tag>
                                                </Space>
                                                <Text type="secondary" style={{ display: 'block', marginTop: 2, fontSize: 11 }}>
                                                    {rejectedEvidence
                                                        ? `Bằng chứng không hợp lệ · từ chối lần ${cycle} · mức phạt x${multiplier}`
                                                        : `Chưa nộp bằng chứng · lần ${cycle} · mức phạt x${multiplier}`}
                                                </Text>
                                                {rejectedEvidence && record.rejectionReason && (
                                                    <Text style={{ display: 'block', marginTop: 3, color: '#b91c1c', fontSize: 11, fontWeight: 650 }}>
                                                        Lý do: {record.rejectionReason}
                                                    </Text>
                                                )}
                                            </div>
                                        );
                                    }

                                    // 5. Trễ deadline công việc (Daily Task Overdue)
                                    if (record.source === 'daily_task_overdue' || d.endsWith('quá deadline')) {
                                        const taskTitle = d.replace(/\s*quá deadline\s*$/, '');
                                        return (
                                            <Space size={[4, 4]} wrap style={fineDetailCellStyle}>
                                                <Text style={{ color: '#595959', fontWeight: 500 }}>Trễ deadline</Text>
                                                <Tag color="volcano" style={{ margin: 0, fontWeight: 600, fontSize: 11, border: 'none', background: '#fff2e8', color: '#d4380d' }}>
                                                    {taskTitle}
                                                </Tag>
                                            </Space>
                                        );
                                    }

                                    // 6. Thiếu công việc hàng ngày (Daily Report Missing)
                                    if (record.source === 'daily_report_missing' || d.includes('Không ghi nhận Công việc')) {
                                        const matchDate = d.match(/ngày\s+(\d{2}\/\d{2}\/\d{4})/);
                                        const missingDate = matchDate?.[1];
                                        return (
                                            <Space size={[4, 4]} wrap style={fineDetailCellStyle}>
                                                <Text style={{ color: '#595959', fontWeight: 500 }}>Thiếu báo cáo ngày</Text>
                                                {missingDate && (
                                                    <Tag color="blue" style={{ margin: 0, fontWeight: 700, fontSize: 11, border: 'none', background: '#e6f7ff', color: '#096dd9' }}>
                                                        {missingDate}
                                                    </Tag>
                                                )}
                                            </Space>
                                        );
                                    }

                                    // 7. Thiếu kiểm hàng ngày (Stock Check Missing)
                                    if (record.source === 'stock_check_missing' || d.includes('Không kiểm hàng')) {
                                        const matchDate = d.match(/ngày\s+(\d{2}\/\d{2}\/\d{4})/);
                                        const missingDate = matchDate?.[1];
                                        return (
                                            <Space size={[4, 4]} wrap style={fineDetailCellStyle}>
                                                <Text style={{ color: '#595959', fontWeight: 500 }}>Thiếu kiểm hàng ngày</Text>
                                                {missingDate && (
                                                    <Tag color="purple" style={{ margin: 0, fontWeight: 700, fontSize: 11, border: 'none', background: '#f9f0ff', color: '#531dab' }}>
                                                        {missingDate}
                                                    </Tag>
                                                )}
                                            </Space>
                                        );
                                    }

                                    // Mặc định cho các loại phạt nhập tay hoặc khác
                                    return <Text strong style={{ color: '#595959', ...fineDetailCellStyle }}>{d}</Text>;
                                },
                            },
                            {
                                title: <Text style={{ color: '#ff4d4f' }}>Số tiền trừ</Text>,
                                dataIndex: 'amount', key: 'amount', width: 115, align: 'right' as const,
                                render: (v: number, record: any) => record.isEcommerceGroup
                                    ? (record.amount > 0 ? <Text strong style={{ color: '#ff4d4f', whiteSpace: 'nowrap' }}>- {fmt(record.amount)}</Text> : <Text strong style={{ color: '#389e0d', whiteSpace: 'nowrap' }}>0 đ</Text>)
                                    : record.isWaived
                                    ? <Text strong style={{ color: '#389e0d', whiteSpace: 'nowrap' }}>0 đ</Text>
                                    : <Text strong style={{ color: '#ff4d4f', whiteSpace: 'nowrap' }}>- {fmt(v)}</Text>,
                            },
                            {
                                title: '', key: 'actions', width: 84, align: 'center' as const,
                                className: 'att-fines-actions-column',
                                render: (_: any, record: any) => {
                                    if (!isAdmin || isCurrentPeriodLocked || record.isWaived || record.isEcommerceGroup) return null;
                                    return (
                                        <Space size={2}>
                                            <Tooltip title="Sửa phạt">
                                                <Button
                                                    type="text"
                                                    size="small"
                                                    icon={<EditOutlined style={{ fontSize: 14 }} />}
                                                    disabled={bulkFineDeleting}
                                                    onClick={() => handleEditFineRecord(record)}
                                                />
                                            </Tooltip>
                                            <Tooltip title="Xóa phạt">
                                                <Button
                                                    type="text"
                                                    size="small"
                                                    danger
                                                    icon={<DeleteOutlined style={{ fontSize: 14 }} />}
                                                    disabled={bulkFineDeleting}
                                                    onClick={() => handleDeleteFineRecord(record)}
                                                />
                                            </Tooltip>
                                        </Space>
                                    );
                                },
                            },
                        ]}
                    />
                </Card>

                {isAdmin && fineAuditLog.length > 0 && (
                    <Card
                        bodyStyle={{ padding: 0 }}
                        style={{ borderTop: '3px solid #faad14', marginTop: 16 }}
                        title={<Space><HistoryOutlined style={{ color: '#faad14' }} /><Text strong>Lịch sử thay đổi phạt</Text><Tag color="gold">{fineAuditLog.length} thao tác</Tag></Space>}
                    >
                        <Table
                            dataSource={[...fineAuditLog].reverse().map(l => ({ ...l, key: l.id }))}
                            pagination={fineAuditLog.length > 5 ? { pageSize: 5, size: 'small' } : false}
                            size="small"
                            columns={[
                                { title: 'Thời gian', dataIndex: 'timestamp', key: 'ts', width: 150, render: (t: string) => <Text type="secondary" style={{ fontSize: 11 }}>{t}</Text> },
                                { title: 'Thao tác', dataIndex: 'action', key: 'action', width: 70, render: (a: string) => <Tag color={a === 'create' ? 'green' : 'red'} style={{ fontWeight: 700, fontSize: 10 }}>{a === 'create' ? 'Thêm' : 'Xóa'}</Tag> },
                                { title: 'Nội dung', dataIndex: 'note', key: 'note', render: (n: string) => <Text style={{ fontSize: 12 }}>{n}</Text> },
                            ]}
                        />
                    </Card>
                )}
            </div>
        );
    };

    const saveWorkScheduleInline = useCallback(async (
        emp: any,
        date: dayjs.Dayjs,
        action: 'save' | 'clear' | 'off' | 'leave' | 'unpaid' | 'exempt',
        scope: LeaveSession | 'full_day',
        note: string = ''
    ) => {
        if (!canManageWorkSchedules || !canManageAttendanceEmployee(emp)) return;
        if (checkLocked()) return;
        if (!canEditWorkScheduleDate(date)) {
            message.warning('Lịch ngày mai đã khóa lúc 19:00. Chỉ admin được sửa.');
            return;
        }

        if (scope === 'full_day') {
            message.warning('Nhân viên thời vụ chỉ được đăng ký một ca mỗi ngày.');
            return;
        }
        const result = await window.electronAPI.attendance.updateWorkSchedule({
            empId: emp.id,
            date: date.format('YYYY-MM-DD'),
            action: action === 'clear' ? 'clear' : 'save',
            session: action === 'off' || action === 'leave' || action === 'unpaid' || action === 'exempt' ? 'off' : scope,
            note,
        });
        if (!result.success) {
            message.error(result.error || 'Không lưu được lịch làm việc.');
            return;
        }
        setWorkSchedules(Array.isArray(result.data?.workSchedules) ? result.data.workSchedules : []);
        setIsBackgroundSyncComplete(false);
        setAttendanceRewardRefreshKey(value => value + 1);
        message.success(action === 'clear' ? 'Đã xóa lịch làm.' : action === 'off' ? 'Đã khai báo nghỉ ngày mai.' : 'Đã đăng ký ca làm việc.');
    }, [canManageAttendanceEmployee, canManageWorkSchedules, canEditWorkScheduleDate, checkLocked]);

    const persistLeaveStatus = useCallback(async (
        emp: any,
        date: dayjs.Dayjs,
        action: 'save' | 'clear' | 'unpaid' | 'exempt',
        scope: LeaveSession | 'full_day',
        note: string = ''
    ) => {
        const sessions: LeaveSession[] = scope === 'full_day' ? ['morning', 'afternoon'] : [scope];
        const status = action === 'clear'
            ? 'clear'
            : action === 'unpaid'
                ? 'unpaid'
                : action === 'exempt'
                    ? 'exempt'
                    : 'paid';
        const result = await window.electronAPI.attendance.updateLeaveStatus({
            empId: Number(emp.id),
            date: date.format('YYYY-MM-DD'),
            sessions,
            status,
            note,
        });
        if (!result?.success) {
            throw new Error(result?.error || 'Không lưu được trạng thái nghỉ.');
        }
        const nextRecords = Array.isArray(result.data?.leaveRecords) ? result.data.leaveRecords : [];
        setLeaveRecords(nextRecords);
        if (Array.isArray(result.data?.extraFines)) {
            setExtraFines(result.data.extraFines.map((fine: FineRecord, index: number) => ensureFineId(fine, index)));
        }
        if (Array.isArray(result.data?.fineWaivers)) setFineWaivers(result.data.fineWaivers);
        if (Array.isArray(result.data?.fineAuditLog)) setFineAuditLog(result.data.fineAuditLog);
        attendanceInitialDataCache = null;
        // Keep the unmount/autosave snapshot aligned with the atomic response,
        // even before React has committed the corresponding state updates.
        if (latestSnapshotRef.current) latestSnapshotRef.current = {
            ...latestSnapshotRef.current,
            leaveRecords: nextRecords,
            extraFines: result.data?.extraFines,
            fineAuditLog: result.data?.fineAuditLog,
            fineWaivers: result.data?.fineWaivers,
        };
        // The leave/absence withdrawal is confirmed, but derived streak and
        // late-waiver reconciliation is still pending. Refresh its ledger and
        // keep lock/export actions gated until that fresh result arrives.
        setIsBackgroundSyncComplete(false);
        setAttendanceRewardRefreshKey(value => value + 1);
        return nextRecords;
    }, []);

    const saveLeaveRequestInline = useCallback(async (
        emp: any,
        date: dayjs.Dayjs,
        action: 'save' | 'clear' | 'unpaid' | 'exempt',
        scope: LeaveSession | 'full_day',
        note: string = ''
    ) => {
        if (!canManageAttendance || !canManageAttendanceEmployee(emp)) return false;
        if (checkLocked()) return false;
        if (!canEditAttendanceDate(date)) {
            message.warning('Quản lý chỉ được lên lịch cho ngày tương lai. Hôm nay hoặc ngày đã qua chỉ admin được sửa.');
            return false;
        }

        try {
            await persistLeaveStatus(emp, date, action, scope, note);
            message.success(action === 'clear' ? 'Đã xóa trạng thái nghỉ.' : (action === 'exempt' ? 'Đã ghi nhận miễn trừ.' : action === 'unpaid' ? 'Đã ghi nhận nghỉ không phép.' : 'Đã ghi nhận nghỉ có phép.'));
            return true;
        } catch (error: any) {
            message.error(error?.message || 'Không lưu được trạng thái nghỉ.');
            return false;
        }
    }, [canManageAttendance, canManageAttendanceEmployee, canEditAttendanceDate, checkLocked, persistLeaveStatus]);

    const openLeaveRequestModal = useCallback((emp: Employee, date: dayjs.Dayjs, defaultSession: LeaveSession, existingLeave?: LeaveRequest) => {
        if (!canManageAttendance || !canManageAttendanceEmployee(emp)) return;
        if (checkLocked()) return;
        if (!canEditAttendanceDate(date)) {
            message.warning('Quản lý chỉ được lên lịch cho ngày tương lai. Hôm nay hoặc ngày đã qua chỉ admin được sửa.');
            return;
        }

        let selectedAction: 'save' | 'clear' = 'save';
        let selectedScope: LeaveSession | 'full_day' = defaultSession;
        let note = existingLeave?.note || '';

        Modal.confirm({
            title: `Lên lịch xin nghỉ - ${emp.name} (${date.format('DD/MM/YYYY')})`,
            icon: <CalendarOutlined style={{ color: '#1677ff' }} />,
            width: 460,
            content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
                    {existingLeave && (
                        <div>
                            <Text strong style={{ display: 'block', marginBottom: 6 }}>Thao tác</Text>
                            <Select
                                defaultValue={selectedAction}
                                style={{ width: '100%' }}
                                onChange={(value) => { selectedAction = value; }}
                                options={[
                                    { value: 'save', label: 'Cập nhật lịch xin nghỉ' },
                                    { value: 'clear', label: 'Xóa lịch xin nghỉ' },
                                ]}
                            />
                        </div>
                    )}
                    <div>
                        <Text strong style={{ display: 'block', marginBottom: 6 }}>Phạm vi</Text>
                        <Select
                            defaultValue={selectedScope}
                            style={{ width: '100%' }}
                            onChange={(value) => { selectedScope = value; }}
                            options={[
                                { value: 'full_day', label: 'Cả ngày' },
                                { value: 'morning', label: 'Ca sáng' },
                                { value: 'afternoon', label: 'Ca chiều' },
                            ]}
                        />
                    </div>
                    <div>
                        <Text strong style={{ display: 'block', marginBottom: 6 }}>Ghi chú</Text>
                        <Input defaultValue={note} placeholder="VD: Báo trước, việc gia đình..." onChange={(event) => { note = event.target.value; }} />
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>
                        Đến ngày nghỉ, nếu nhân viên không chấm công và đã có lịch xin nghỉ thì hệ thống tính nghỉ có phép. Nếu không có lịch xin nghỉ thì tự tính nghỉ không phép.
                    </div>
                </div>
            ),
            okText: 'Lưu lịch xin nghỉ',
            cancelText: 'Hủy',
            onOk: async () => {
                try {
                    await persistLeaveStatus(emp, date, selectedAction === 'clear' ? 'clear' : 'save', selectedScope, note);
                    message.success(selectedAction === 'clear' ? 'Đã xóa lịch xin nghỉ.' : 'Đã lưu lịch xin nghỉ.');
                } catch (error: any) {
                    message.error(error?.message || 'Không lưu được lịch xin nghỉ.');
                }
            },
        });
    }, [canManageAttendance, canManageAttendanceEmployee, canEditAttendanceDate, checkLocked, persistLeaveStatus]);

    const openWorkScheduleModal = useCallback((emp: Employee, date: dayjs.Dayjs, defaultSession: LeaveSession, existingSchedule?: WorkScheduleRecord) => {
        if (!canManageWorkSchedules || !canManageAttendanceEmployee(emp)) return;
        if (checkLocked()) return;
        if (!canEditAttendanceDate(date)) {
            message.warning('Quản lý chỉ được lên lịch cho ngày tương lai. Hôm nay hoặc ngày đã qua chỉ admin được sửa.');
            return;
        }
        if (emp.type !== 'Seasonal') {
            message.info('Lịch làm việc theo ca chỉ áp dụng cho nhân viên thời vụ.');
            return;
        }

        const dateStr = date.format('YYYY-MM-DD');
        let selectedAction: 'save' | 'clear' | 'leave' = 'save';
        let selectedScope: LeaveSession | 'full_day' = defaultSession;
        let note = existingSchedule?.note || '';

        Modal.confirm({
            title: `Xếp lịch làm việc - ${emp.name} (${date.format('DD/MM/YYYY')})`,
            icon: <CalendarOutlined style={{ color: '#722ed1' }} />,
            width: 460,
            content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
                    {existingSchedule && (
                        <div>
                            <Text strong style={{ display: 'block', marginBottom: 6 }}>Thao tác</Text>
                            <Select
                                defaultValue={selectedAction}
                                style={{ width: '100%' }}
                                onChange={(value) => { selectedAction = value; }}
                                options={[
                                    { value: 'save', label: 'Cập nhật lịch làm' },
                                    { value: 'leave', label: 'Ghi nhận xin nghỉ ca này' },
                                    { value: 'clear', label: 'Xóa lịch làm' },
                                ]}
                            />
                        </div>
                    )}
                    <div>
                        <Text strong style={{ display: 'block', marginBottom: 6 }}>Ca làm</Text>
                        <Select
                            defaultValue={selectedScope}
                            style={{ width: '100%' }}
                            onChange={(value) => { selectedScope = value; }}
                            options={[
                                { value: 'full_day', label: 'Cả ngày' },
                                { value: 'morning', label: 'Ca sáng' },
                                { value: 'afternoon', label: 'Ca chiều' },
                            ]}
                        />
                    </div>
                    <div>
                        <Text strong style={{ display: 'block', marginBottom: 6 }}>Ghi chú</Text>
                        <Input defaultValue={note} placeholder="VD: Xếp ca bán hàng, phụ kho..." onChange={(event) => { note = event.target.value; }} />
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>
                        Nếu đã xếp lịch mà không đi làm và không có lịch xin nghỉ, hệ thống sẽ tính không phép.
                    </div>
                </div>
            ),
            okText: 'Lưu lịch làm',
            cancelText: 'Hủy',
            onOk: async () => {
                const sessions: LeaveSession[] = selectedScope === 'full_day' ? ['morning', 'afternoon'] : [selectedScope];
                if (selectedAction === 'leave') {
                    try {
                        await persistLeaveStatus(emp, date, 'save', selectedScope, note);
                        message.success('Đã ghi nhận xin nghỉ cho ca đã xếp.');
                    } catch (error: any) {
                        message.error(error?.message || 'Không lưu được lịch xin nghỉ.');
                    }
                    return;
                }
                setWorkSchedules(prev => {
                    const withoutCurrent = prev.filter(schedule => !(schedule.empId === emp.id && schedule.date === dateStr));
                    if (selectedAction === 'clear') return withoutCurrent;
                    const now = new Date().toISOString();
                    const nextRecords = sessions.map(session => ({
                        id: `${emp.id}-${dateStr}-${session}`,
                        empId: emp.id,
                        date: dateStr,
                        session,
                        note,
                        createdAt: now,
                        createdBy: currentUser || user?.username || 'System',
                    }));
                    return [...withoutCurrent, ...nextRecords];
                });
                message.success(selectedAction === 'clear' ? 'Đã xóa lịch làm.' : 'Đã lưu lịch làm.');
            },
        });
    }, [canManageAttendanceEmployee, canManageWorkSchedules, canEditAttendanceDate, checkLocked, currentUser, persistLeaveStatus, user?.username]);

    // ============================================
    // TAB 5: ĐIỂM DANH & LỊCH SỬ
    // ============================================
    const matrixColumns = useMemo(() => {
        if (activeTab !== 'attendance') return [];
        const columns: any[] = [
            {
                title: 'Nhân viên', dataIndex: 'name', key: 'name', width: 126, fixed: 'left' as const,
                onHeaderCell: () => ({ className: 'att-matrix-name-header' }),
                render: (name: string, record: any) => {
                    const achievement = attendanceRewardSummaries.find(summary => (
                        summary.employeeId === Number(record.key)
                        && summary.periodKey === attendanceRewardPeriodKey
                    ));
                    const hasAchievement = Boolean(achievement?.badgeUnlocked);

                    return (
                        <div className={`att-matrix-name-cell${hasAchievement ? ' has-achievement' : ''}`}>
                            {hasAchievement ? (
                                <Tooltip title={`Huy hiệu đúng giờ: ${achievement?.currentStreak || 0} ngày liên tiếp`}>
                                    <div
                                        className="att-matrix-achievement-frame"
                                        aria-label={`Huy hiệu đúng giờ ${achievement?.currentStreak || 0} ngày của ${name}`}
                                    >
                                        <div className="att-matrix-achievement-frame__identity">
                                            <Text strong>{name}</Text>
                                            <span>{record.username}</span>
                                        </div>
                                        <div className="att-matrix-achievement-frame__reward">
                                            <span className="att-matrix-achievement-frame__icon" aria-hidden="true"><Medal weight="fill" /></span>
                                            <span className="att-matrix-achievement-frame__copy">
                                                <strong>Đúng giờ</strong>
                                                <small>{achievement?.currentStreak || 0} ngày liên tiếp</small>
                                            </span>
                                        </div>
                                    </div>
                                </Tooltip>
                            ) : (
                                <>
                                    <div className="att-matrix-name-cell__headline">
                                        <Text strong>{name}</Text>
                                    </div>
                                    <span>{record.username}</span>
                                </>
                            )}
                        </div>
                    );
                },
            }
        ];

        for (let i = 0; i < daysInMonth; i++) {
            const currentDay = dayjs(`${selectedYear}-${selectedMonth}-${i + 1}`, 'YYYY-M-D');
            const dayOfWeek = currentDay.day();
            const isSunday = dayOfWeek === 0;
            const holidayName = isPublicHoliday(currentDay);
            const isHoliday = !!holidayName;
            const isToday = currentDay.isSame(dayjs(), 'day');
            const titleLabel = dayOfWeek === 0 ? 'CN' : `T${dayOfWeek + 1}`;

            columns.push({
                title: (
                    <div style={{ textAlign: 'center' as const, position: 'relative' }}>
                        {isToday && <div className="att-matrix-today-badge">H.NAY</div>}
                        {isHoliday && !isToday && <div className="att-matrix-holiday-badge"><FlagOutlined /> LỄ</div>}
                        <div style={{ fontWeight: 800, fontSize: 11, color: isToday ? '#1677ff' : (isHoliday ? '#d4380d' : (isSunday ? '#bfbfbf' : (dayOfWeek === 6 ? '#00ab56' : '#21304f'))), marginTop: isToday || isHoliday ? 4 : 0 }}>
                            {currentDay.format('DD/MM')}
                        </div>
                        <div style={{ fontSize: 8, color: isToday ? '#1677ff' : (isHoliday ? '#fa541c' : (isSunday ? '#bfbfbf' : '#8c8c8c')), fontWeight: isToday ? 800 : 600 }}>
                            {titleLabel}
                        </div>
                    </div>
                ),
                key: `day-${i}`, align: 'center' as const, width: isToday ? 80 : 78,
                onHeaderCell: () => ({
                    className: `${isToday ? 'att-today-col-header ' : ''}${isSunday ? 'att-sunday-col ' : ''}${isHoliday ? 'att-holiday-col ' : ''}`.trim() || undefined,
                }),
                onCell: () => ({ className: `${isToday ? 'att-today-col ' : ''}${isSunday ? 'att-sunday-col ' : ''}${isHoliday ? 'att-holiday-col ' : ''}`.trim() || undefined }),
                render: (_: any, record: any, rowIdx: number) => {
                    if (!overviewAttendanceLogsReady) {
                        return <Text type="secondary" style={{ fontSize: 10 }}>{overviewAttendanceLoadError ? 'Chưa tải được' : 'Đang tải…'}</Text>;
                    }
                    const d = liveAttendanceMatrix[rowIdx]?.[i] || {
                        am: 0, pm: 0,
                        amTime: '', pmTime: '',
                        amOutTime: '', pmOutTime: '',
                        amLeave: undefined, pmLeave: undefined,
                        amSchedule: undefined, pmSchedule: undefined
                    };
                    if (isHoliday && d.am === 0 && d.pm === 0) return <HolidayRestCell label={holidayName!} />;
                    if (isSunday && d.am === 0 && d.pm === 0) return <SundayRestCell />;

                    const emp = employees.find(e => e.id === record.key) || employees[rowIdx];
                    if (!emp) return null;

                    const canEdit = canManageAttendance && canManageAttendanceEmployee(emp) && canEditAttendanceDate(currentDay) && !isCurrentPeriodLocked;
                    const hasSeasonalDeclaration = Boolean(d.amSchedule || d.pmSchedule);
                    const canEditSchedule = canManageWorkSchedules
                        && canManageAttendanceEmployee(emp)
                        && canEditWorkScheduleDate(currentDay)
                        && (isAdmin || !hasSeasonalDeclaration)
                        && !isCurrentPeriodLocked;

                    const renderSessionCell = (
                        session: LeaveSession,
                        status: 0 | 1 | 2,
                        time?: string,
                        outTime?: string,
                        schedule?: WorkScheduleRecord,
                        leave?: LeaveRequest
                    ) => {
                        const label = session === 'morning' ? 'Sáng' : 'Chiều';
                        const isSessionDue = isAttendanceSessionDue(currentDay, session, emp.type);

                        if (emp.type === 'Seasonal') {
                            if (status > 0) {
                                return <ShiftPill label={label} status={status} time={time} outTime={outTime} />;
                            }

                            if (canEditSchedule) {
                                return (
                                    <InlineSchedulePopover
                                        emp={emp}
                                        date={currentDay}
                                        session={session}
                                        schedule={schedule}
                                        request={leave}
                                        isDue={isSessionDue}
                                        onSave={(action, scope, note) => saveWorkScheduleInline(emp, currentDay, action, scope, note)}
                                    >
                                        <WorkSchedulePill
                                            label={label}
                                            schedule={schedule}
                                            request={leave}
                                            isDue={isSessionDue}
                                            onClick={() => {}}
                                        />
                                    </InlineSchedulePopover>
                                );
                            }

                            return (
                                <WorkSchedulePill
                                    label={label}
                                    schedule={schedule}
                                    request={leave}
                                    isDue={isSessionDue}
                                />
                            );
                        } else {
                            if (status > 0) {
                                return <ShiftPill label={label} status={status} time={time} outTime={outTime} />;
                            }

                            if (canEdit) {
                                return (
                                    <InlineLeavePopover
                                        emp={emp}
                                        date={currentDay}
                                        session={session}
                                        request={leave}
                                        isDue={isSessionDue}
                                        onSave={(action, scope, note) => saveLeaveRequestInline(emp, currentDay, action, scope, note)}
                                    >
                                        <LeavePill
                                            label={label}
                                            request={leave}
                                            isDue={isSessionDue}
                                            onClick={() => {}}
                                        />
                                    </InlineLeavePopover>
                                );
                            }

                            return (
                                <LeavePill
                                    label={label}
                                    request={leave}
                                    isDue={isSessionDue}
                                />
                            );
                        }
                    };

                    return (
                        <div className={`att-matrix-shifts${showShiftDetails ? '' : ' is-condensed'}`}>
                            {renderSessionCell('morning', d.am as 0 | 1 | 2, d.amTime, d.amOutTime, d.amSchedule, d.amLeave)}
                            {renderSessionCell('afternoon', d.pm as 0 | 1 | 2, d.pmTime, d.pmOutTime, d.pmSchedule, d.pmLeave)}
                        </div>
                    );
                },
            });
        }

        columns.push({
            title: (
                <div style={{
                    textAlign: 'center',
                    background: '#00b764',
                    margin: '-8px -4px',
                    padding: '8px 4px',
                    color: '#fff',
                }}>
                    <div style={{ fontSize: 10, fontWeight: 900, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.9 }}>TỔNG</div>
                    <div style={{ fontSize: 12, fontWeight: 900, letterSpacing: 1 }}>CA</div>
                </div>
            ),
            key: 'total', width: 74, align: 'center' as const, fixed: 'right' as const,
            onHeaderCell: () => ({ className: 'att-total-col-header', style: { padding: 0 } }),
            onCell: () => ({ className: 'att-total-col-cell' }),
            render: (_: any, __: any, rowIdx: number) => {
                if (!overviewAttendanceLogsReady) return <Text type="secondary">—</Text>;
                const stat = employeeStats[rowIdx] || { shiftCount: 0 };
                return (
                    <div className="att-matrix-total">
                        <strong>{stat.shiftCount}</strong>
                        <span>ca</span>
                    </div>
                );
            },
        });
        return columns;
    }, [activeTab, overviewAttendanceLogsReady, overviewAttendanceLoadError, employeeStats, liveAttendanceMatrix, daysInMonth, selectedMonth, selectedYear, saveWorkScheduleInline, saveLeaveRequestInline, canManageAttendance, canManageWorkSchedules, canManageAttendanceEmployee, canEditAttendanceDate, canEditWorkScheduleDate, isAdmin, isCurrentPeriodLocked, employees, isAttendanceSessionDue, config.morningStart, config.afternoonStart, showShiftDetails, attendanceRewardSummaries, attendanceRewardPeriodKey]);

    useEffect(() => {
        const isCurrentMonth = selectedMonth === dayjs().month() + 1 && selectedYear === dayjs().year();
        if (!isCurrentMonth || activeTab !== 'attendance') return;

        let cancelled = false;
        let retryCount = 0;

        const scrollToTodayColumn = () => {
            if (cancelled) return;

            const wrap = attendanceMatrixWrapRef.current;
            const scrollContainer = wrap?.querySelector('.ant-table-body, .ant-table-content') as HTMLElement | null;
            if (!wrap || !scrollContainer) {
                if (retryCount < 20) {
                    retryCount += 1;
                    window.setTimeout(scrollToTodayColumn, 80);
                }
                return;
            }

            const firstVisibleDay = Math.max(0, dayjs().date() - 4);
            const targetScrollLeft = firstVisibleDay * 78;
            if (scrollContainer.scrollWidth - scrollContainer.clientWidth < targetScrollLeft && retryCount < 20) {
                retryCount += 1;
                window.setTimeout(scrollToTodayColumn, 100);
                return;
            }
            scrollContainer.scrollLeft = targetScrollLeft;
        };

        const frame1 = window.requestAnimationFrame(() => {
            window.requestAnimationFrame(scrollToTodayColumn);
        });

        return () => {
            cancelled = true;
            window.cancelAnimationFrame(frame1);
        };
    }, [selectedMonth, selectedYear, activeTab, daysInMonth]);

    const currentAttendanceEmployee = useMemo(() => employees.find(emp => {
        const loginUsername = normalizeAttendanceText(user?.username || currentUser || '');
        const loginFullName = normalizeAttendanceText(user?.fullName || '');
        return normalizeAttendanceText(emp.username) === loginUsername
            || (loginFullName && normalizeAttendanceText(emp.name) === loginFullName);
    }), [currentUser, employees, user?.fullName, user?.username]);
    const currentAttendanceReward = useMemo(() => (
        currentAttendanceEmployee
            ? attendanceRewardSummaries.find(summary => summary.employeeId === currentAttendanceEmployee.id && summary.periodKey === attendanceRewardPeriodKey) || null
            : null
    ), [attendanceRewardPeriodKey, attendanceRewardSummaries, currentAttendanceEmployee]);
    const featuredAttendanceReward = useMemo(() => {
        if (currentAttendanceReward) return currentAttendanceReward;
        return attendanceRewardSummaries
            .filter(summary => summary.periodKey === attendanceRewardPeriodKey)
            .sort((left, right) => right.currentStreak - left.currentStreak || right.bestStreak - left.bestStreak)[0] || null;
    }, [attendanceRewardPeriodKey, attendanceRewardSummaries, currentAttendanceReward]);
    const featuredAttendanceEmployee = useMemo(() => (
        featuredAttendanceReward
            ? employees.find(employee => employee.id === featuredAttendanceReward.employeeId) || null
            : null
    ), [employees, featuredAttendanceReward]);

    const renderAttendance = () => (
        <FaceAttendanceTab
            ref={attendanceActionsRef}
            employees={employees}
            systemUsers={systemUsers}
            toolbarActions={(
                <Button className="att-btn-attendance" icon={<SmileOutlined />} type="primary" onClick={() => attendanceActionsRef.current?.toggleCamera()}>
                    Chấm công
                </Button>
            )}
            onLogAdded={() => {
                if (isDbLoaded) fetchMonthLogs();
                setAttendanceRewardRefreshKey(value => value + 1);
            }}
            config={config}
            isAdmin={isAdmin}
            onLateFine={(fine) => {
                setExtraFines(prev => prev.some(item => item.id === fine.id) ? prev : [...prev, fine]);
                message.warning(`⚠️ Phạt đi muộn: ${fine.detail} — ${fine.amount.toLocaleString('vi-VN')}đ`);
            }}
            onLateWaiver={(waiver) => {
                message.success(`Đã dùng lượt miễn phạt nhẹ: ${waiver.reason || waiver.fine?.detail || 'lần đi muộn này không bị khấu trừ.'}`);
            }}
            reward={{
                summary: featuredAttendanceReward,
                employeeName: isAdmin ? featuredAttendanceEmployee?.name : undefined,
                employeeType: (isAdmin ? featuredAttendanceEmployee : currentAttendanceEmployee)?.type,
                rewardAmount: attendanceRewardConfig?.monthlyRewardAmount || 200000,
                requiredDays: attendanceRewardConfig?.monthlyRequiredDays || 24,
                standardWorkDays: attendanceRewardConfig?.standardWorkDays || 26,
            }}
        >
            {/* Matrix */}
            {(overviewAttendanceLoadError || !overviewAttendanceLogsReady) && (
                <Alert
                    type={overviewAttendanceLoadError ? 'error' : 'info'}
                    showIcon
                    title={overviewAttendanceLoadError ? 'Chưa tải được dữ liệu điểm danh' : 'Đang tải dữ liệu điểm danh'}
                    description={overviewAttendanceLoadError || 'Đang lấy lịch sử chấm công. Chưa xác định số ca và trạng thái nghỉ.'}
                    action={<Button size="small" loading={overviewAttendanceLoading} onClick={() => void fetchMonthLogs()}>Tải lại</Button>}
                    style={{ marginBottom: 12 }}
                />
            )}
            <Card
                className="att-matrix-card"
                title={(
                    <div className="att-matrix-card__title">
                        <span className="att-matrix-card__heading"><CalendarOutlined /> Ma trận công ca hàng ngày</span>
                        <label className="att-matrix-detail-toggle">
                            <Switch size="small" checked={showShiftDetails} onChange={setShowShiftDetails} />
                            <span>Hiển thị chi tiết Ca Sáng & Ca Chiều</span>
                        </label>
                    </div>
                )}
                extra={(
                    <Space className="att-matrix-legend" size={14} wrap>
                        <Badge color="#52c41a" text="Đúng giờ" />
                        <Badge color="#fadb14" text="Chưa checkout" />
                        <Badge color="#fa8c16" text="Đi muộn" />
                        <Badge color="#d9d9d9" text="Nghỉ" />
                    </Space>
                )}
                bodyStyle={{ padding: 0 }}
            >
                <div ref={attendanceMatrixWrapRef} className="att-matrix-wrap">
                    <Table
                        className="att-matrix-table"
                        dataSource={visibleEmployees.map((emp, idx) => ({ key: emp.id, name: emp.name, username: emp.username, idx }))}
                        columns={matrixColumns}
                        pagination={false}
                        size="small"
                        bordered
                        scroll={{ x: 'max-content' }}
                    />
                </div>
                <div style={{ padding: '10px 16px', fontSize: 12, color: '#64748b' }}>
                    <InfoCircleOutlined /> Từ 07/10/2026: có check-in nhưng không checkout phạt 50.000đ/ca; xét từ 00:00 ngày kế tiếp.
                </div>
            </Card>

            <section
                className="att-attendance-policy"
                style={{ '--att-policy-background': `url(${attendanceRulesBackground})` } as React.CSSProperties}
                aria-labelledby="attendance-policy-title"
            >
                <div className="att-attendance-policy__content">
                    <div className="att-attendance-policy__eyebrow"><GiftOutlined /> Chính sách khuyến khích đúng giờ</div>
                    <h3 id="attendance-policy-title">Quy tắc chuyên cần</h3>
                    <div className="att-attendance-policy__rules">
                        <div className="att-attendance-policy__rule">
                            <span className="att-attendance-policy__icon"><SafetyCertificateOutlined /></span>
                            <div>
                                <strong>Đi làm đúng giờ liên tiếp {attendanceRewardConfig?.badgeStreakDays || 3} ngày</strong>
                                <span>Nhận huy hiệu “Đúng giờ” để ghi nhận chuỗi chuyên cần.</span>
                            </div>
                        </div>
                        <div className="att-attendance-policy__rule">
                            <span className="att-attendance-policy__icon is-time"><ClockCircleOutlined /></span>
                            <div>
                                <strong>Đi làm đúng giờ liên tiếp {attendanceRewardConfig?.waiverStreakDays || 7} ngày</strong>
                                <span>Nhận 1 lượt miễn phạt mức Nhẹ nếu đi muộn 6–{attendanceRewardConfig?.waiverLateMaxMinutes || 15} phút, tối đa {attendanceRewardConfig?.waiverMaxPerPeriod || 1} lần trong kỳ.</span>
                            </div>
                        </div>
                        <div className="att-attendance-policy__item">
                            <span className="att-attendance-policy__icon is-waiver"><ClockCircleOutlined /></span>
                            <div>
                                <strong>Đi làm đúng giờ liên tiếp {attendanceRewardConfig?.waiverUpgradeStreakDays || 15} ngày</strong>
                                <span>Nâng lượt miễn phạt hiện có lên tối đa {attendanceRewardConfig?.waiverUpgradeLateMaxMinutes || 20} phút; không cộng thêm lượt mới.</span>
                            </div>
                        </div>
                        <div className="att-attendance-policy__rule">
                            <span className="att-attendance-policy__icon is-reward"><TrophyOutlined /></span>
                            <div>
                                <strong>Đi làm đúng giờ tối thiểu 24/26 ngày (92,3%)</strong>
                                <span>Nhận {(attendanceRewardConfig?.monthlyRewardAmount || 200000).toLocaleString('vi-VN')}đ thưởng chuyên cần khi kỳ kết thúc. Không áp dụng cho nhân viên thời vụ.</span>
                            </div>
                        </div>
                    </div>
                    <p className="att-attendance-policy__note">
                        Nhân viên thời vụ phải đăng ký một ca hoặc báo nghỉ trước 19:00 ngày hôm trước. Bỏ ca đã đăng ký mặc định phạt 100.000đ; không đăng ký nhưng vẫn đi làm phạt 50.000đ; không đăng ký và không đi làm phạt 100.000đ.
                    </p>
                    <p className="att-attendance-policy__note">
                        Có {attendanceRewardConfig?.graceMinutes ?? 5} phút linh động đầu ca. Nghỉ phép được duyệt không làm đứt chuỗi; ngày nghỉ, ngày lễ và ngày không có lịch làm không tính vào chuỗi chuyên cần.
                    </p>
                </div>
            </section>
        </FaceAttendanceTab>
    );

    // ============================================
    // TAB 6: QUẢN LÝ QUỸ
    // ============================================
    const renderFund = () => {
        const allFundTx = [...fundTransactions, ...extraFundTx];
        const dynamicTotals = allFundTx.reduce((acc, t) => {
            if (t.type === 'in') acc.income += t.amount;
            else acc.expense += t.amount;
            return acc;
        }, { income: 0, expense: 0 });
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                <Row gutter={16}>
                    <Col xs={24} sm={8}>
                        <Card style={{ background: 'linear-gradient(135deg, #722ed1 0%, #9254de 100%)', border: 'none' }}>
                            <Statistic title={<span style={{ color: 'rgba(255,255,255,0.8)' }}>Số dư quỹ hiện tại</span>} value={dynamicTotals.income - dynamicTotals.expense} precision={0} suffix="đ" valueStyle={{ color: '#fff', fontWeight: 900, fontSize: 28 }} />
                        </Card>
                    </Col>
                    <Col xs={24} sm={8}>
                        <Card><Statistic title="Tổng thu tháng" value={dynamicTotals.income} precision={0} suffix="đ" valueStyle={{ color: '#00ab56', fontWeight: 800 }} /></Card>
                    </Col>
                    <Col xs={24} sm={8}>
                        <Card><Statistic title="Tổng chi tháng" value={dynamicTotals.expense} precision={0} suffix="đ" valueStyle={{ color: '#ff4d4f', fontWeight: 800 }} /></Card>
                    </Col>
                </Row>

                <Card
                    title={<Space><WalletOutlined style={{ color: '#722ed1' }} /><Text strong>Nhật ký thu chi nội bộ</Text></Space>}
                    extra={
                        <Space>
                            <Tooltip title={fundAuditLog.length === 0 ? 'Chưa có lịch sử thay đổi' : `${fundAuditLog.length} thay đổi`}>
                                <Button
                                    icon={<HistoryOutlined />}
                                    onClick={() => setAuditDrawerOpen(true)}
                                    disabled={fundAuditLog.length === 0}
                                >
                                    Lịch sử{fundAuditLog.length > 0 ? ` (${fundAuditLog.length})` : ''}
                                </Button>
                            </Tooltip>
                            {canCreateFundTx && (
                                <Dropdown menu={{
                                    items: [
                                        { key: 'in', label: <span style={{ color: '#00ab56', fontWeight: 700 }}>💰 Thu vào quỹ</span>, onClick: () => { fundForm.resetFields(); fundForm.setFieldsValue({ person: currentUser || '' }); setEditingFundTx(null); setFundModalType('in'); } },
                                        { key: 'out', label: <span style={{ color: '#ff4d4f', fontWeight: 700 }}>💸 Chi ra từ quỹ</span>, onClick: () => { fundForm.resetFields(); fundForm.setFieldsValue({ person: currentUser || '' }); setEditingFundTx(null); setFundModalType('out'); } },
                                    ],
                                }}>
                                    <Button type="primary" style={{ background: '#722ed1', borderColor: '#722ed1', fontWeight: 700 }} icon={<PlusOutlined />}>
                                        Thêm giao dịch <DownOutlined />
                                    </Button>
                                </Dropdown>
                            )}
                        </Space>
                    }
                    bodyStyle={{ padding: 0 }}
                    style={{ borderTop: '3px solid #722ed1' }}
                >
                    <Table
                        dataSource={allFundTx.map((t) => ({ ...t, key: t.id }))}
                        pagination={{ pageSize: 10, size: 'small', showTotal: (total) => `${total} giao dịch`, hideOnSinglePage: true }}
                        size="middle"
                        columns={[
                            { title: 'Ngày', dataIndex: 'date', key: 'date', width: '15%', render: (d: string) => <Text type="secondary" style={{ whiteSpace: 'nowrap' }}>{d}</Text> },
                            { title: 'Mục chi tiêu', dataIndex: 'note', key: 'note', render: (n: string) => <Text strong style={{ color: '#595959' }}>{n}</Text> },
                            { title: 'Người TH', dataIndex: 'person', key: 'person', width: '15%', render: (p: string) => <Text type="secondary" style={{ whiteSpace: 'nowrap' }}>{p}</Text> },
                            { title: 'Số tiền', dataIndex: 'amount', key: 'amount', width: '20%', align: 'right' as const, render: (v: number, r: any) => <Text strong style={{ color: r.type === 'in' ? '#00ab56' : '#ff4d4f', whiteSpace: 'nowrap', fontSize: 15 }}>{r.type === 'in' ? '+' : '-'} {fmt(v)}</Text> },
                            {
                                title: '', key: 'actions', width: '10%', align: 'center' as const,
                                render: (_: any, record: FundTransaction) => {
                                    const isEditable = canEditFundTx(record);
                                    if (!isEditable) return null;
                                    return (
                                        <Space size={4} style={{ whiteSpace: 'nowrap' }}>
                                            <Tooltip title="Sửa">
                                                <Button type="text" size="small" icon={<EditOutlined style={{ color: '#1890ff' }} />} onClick={() => handleEditFundTx(record)} />
                                            </Tooltip>
                                            <Tooltip title="Xóa">
                                                <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => handleDeleteFundTx(record)} />
                                            </Tooltip>
                                        </Space>
                                    );
                                },
                            },
                        ]}
                    />
                </Card>

                {/* AUDIT DRAWER - Lịch sử thay đổi */}
                <Drawer
                    title={<Space><HistoryOutlined style={{ color: '#722ed1' }} /><span>Lịch sử biến động (Audit Trail)</span></Space>}
                    placement="right"
                    width={500}
                    open={auditDrawerOpen}
                    onClose={() => setAuditDrawerOpen(false)}
                    extra={<Text type="secondary" style={{ fontSize: 12 }}>Không thể xóa</Text>}
                    bodyStyle={{ padding: 0, background: '#f5f7fa' }}
                >
                    {fundAuditLog.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#8c8c8c', paddingTop: 60 }}>
                            <HistoryOutlined style={{ fontSize: 48, color: '#d9d9d9', marginBottom: 16 }} />
                            <div>Chưa có biến động nào được ghi nhận</div>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            {fundAuditLog.map((log, i) => {
                                const isCreate = log.action === 'create';
                                const isEdit = log.action === 'edit';
                                const isDelete = log.action === 'delete';

                                // Extracting +/- visual clues from detail if possible
                                const hasPositiveStr = log.detail.includes('Thu') || log.detail.includes('+');
                                const hasNegativeStr = log.detail.includes('Chi') || log.detail.includes('-');

                                return (
                                    <div key={`audit-${i}`} style={{
                                        background: '#fff',
                                        padding: '16px 20px',
                                        borderBottom: '1px solid #f0f0f0',
                                        transition: 'all 0.2s',
                                        cursor: 'default'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                                            <div style={{ display: 'flex', gap: 14 }}>
                                                <div style={{
                                                    width: 44, height: 44, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                                                    background: isCreate ? '#f6ffed' : isEdit ? '#e6f7ff' : '#fff1f0',
                                                    color: isCreate ? '#52c41a' : isEdit ? '#1890ff' : '#ff4d4f',
                                                    fontSize: 22,
                                                    border: `1px solid ${isCreate ? '#b7eb8f' : isEdit ? '#91caff' : '#ffa39e'}`
                                                }}>
                                                    {isCreate ? <WalletOutlined /> : isEdit ? <EditOutlined /> : <DeleteOutlined />}
                                                </div>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                    <div style={{ fontWeight: 800, fontSize: 14, color: '#1f2937' }}>
                                                        {isCreate ? 'THÊM MỚI GIAO DỊCH' : isEdit ? 'ĐIỀU CHỈNH GIAO DỊCH' : 'HỦY GIAO DỊCH'}
                                                    </div>
                                                    <div style={{ fontSize: 13, color: '#4b5563', lineHeight: 1.5, wordBreak: 'break-word', maxWidth: 350 }}>
                                                        {log.detail}
                                                    </div>
                                                    {log.oldData && isEdit && (
                                                        <div style={{
                                                            background: '#f8fafc', borderRadius: 8, padding: '8px 12px', marginTop: 4,
                                                            borderLeft: '4px solid #1890ff', fontSize: 12
                                                        }}>
                                                            <div style={{ color: '#64748b', marginBottom: 2, fontWeight: 700, fontSize: 10, textTransform: 'uppercase' }}>Dữ liệu trước thay đổi</div>
                                                            <div style={{ color: '#334155' }}>
                                                                <Text strong style={{ color: '#475569' }}>{log.oldData.note}</Text> —
                                                                <Text strong style={{ color: '#475569', marginLeft: 4 }}>{fmt(log.oldData.amount || 0)}</Text>
                                                            </div>
                                                        </div>
                                                    )}
                                                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                                                        <ClockCircleOutlined />
                                                        {log.timestamp}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Optional highlight side */}
                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'flex-start' }}>
                                                <Tag
                                                    style={{ margin: 0, border: 'none', fontWeight: 700, padding: '2px 8px', borderRadius: 6 }}
                                                    color={isCreate ? 'success' : isEdit ? 'processing' : 'error'}
                                                >
                                                    {isCreate ? '+ TẠO MỚI' : isEdit ? '✎ SỬA' : '− XÓA'}
                                                </Tag>
                                            </div>
                                        </div>
                                    </div>
                                )
                            })}
                            <div style={{ textAlign: 'center', padding: '16px 0', color: '#bfbfbf', fontSize: 12 }}>
                                Hết biến động
                            </div>
                        </div>
                    )}
                </Drawer>
            </div>
        );
    };

    // === RENDER NHÂN SỰ ===
    const renderEmployees = () => {
        return (
            <Card bordered={false} style={{ borderRadius: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>Danh sách nhân sự</div>
                    {isAdmin && (
                        <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingEmp(null); empForm.resetFields(); setEmpModalOpen(true); }}>
                            Thêm Nhân Sự
                        </Button>
                    )}
                </div>
                <Table
                    dataSource={employees}
                    rowKey="id"
                    pagination={false}
                    size="middle"
                    columns={[
                        { title: 'ID', dataIndex: 'id', width: 50, align: 'center' },
                        { title: 'Họ và tên', dataIndex: 'name', width: 180, render: (n) => <Text strong>{n}</Text> },
                        { title: 'Username', dataIndex: 'username', width: 100, render: (u) => <Tag color="blue" style={{ fontWeight: 700, fontFamily: 'monospace' }}>{u || '—'}</Tag> },
                        {
                            title: 'Hợp đồng', dataIndex: 'type', width: 110,
                            render: (t) => <Tag color={t === 'Official' ? 'blue' : 'green'} style={{ fontWeight: 600 }}>{t === 'Official' ? 'Chính thức' : 'Thời vụ'}</Tag>
                        },
                        { title: 'Đơn giá', dataIndex: 'baseSalary', align: 'right', render: (v, r) => <Text>{fmt(v)}{r.isHourly ? ' / giờ' : ' / tháng'}</Text> },
                        {
                            title: 'Thao tác', align: 'center', width: 100,
                            render: (_, record) => isAdmin ? (
                                <Space>
                                    <Button size="small" type="text" icon={<EditOutlined style={{ color: '#1890ff' }} />} onClick={() => {
                                        setEditingEmp(record);
                                        empForm.resetFields();
                                        empForm.setFieldsValue({
                                            ...record,
                                            username: record.username || '',
                                            bankId: record.bankId ?? null,
                                            bankAccount: record.bankAccount ?? null,
                                            bankAccountName: record.bankAccountName ?? null,
                                        });
                                        setEmpModalOpen(true);
                                    }} />
                                    <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => {
                                        setEmployees(prev => prev.filter(e => e.id !== record.id));
                                        message.success('Đã xóa nhân viên!');
                                    }} />
                                </Space>
                            ) : null
                        }
                    ]}
                />
            </Card>
        );
    };

    const handleSaveEmp = () => {
        empForm.validateFields().then(values => {
            const newEmp: Employee = {
                id: editingEmp ? editingEmp.id : Date.now(),
                name: values.name,
                username: (values.username || '').trim().toLowerCase(),
                type: values.type,
                baseSalary: values.baseSalary,
                isHourly: values.type === 'Seasonal',
                bankId: values.bankId || undefined,
                bankAccount: (values.bankAccount || '').replace(/\s+/g, '') || undefined,
                bankAccountName: (values.bankAccountName || '').trim().toUpperCase() || undefined,
            };
            if (editingEmp) {
                setEmployees(prev => prev.map(e => e.id === editingEmp.id ? newEmp : e));
                message.success('Đã cập nhật nhân viên!');
            } else {
                setEmployees(prev => [...prev, newEmp]);
                message.success('Đã thêm nhân viên mới!');
            }
            setEmpModalOpen(false);
        });
    };

    // ============================================
    // TABS CONFIG (nav-only, no children)
    // ============================================
    const bonusParentMenu = {
        selectedKeys: [bonusCategory],
        items: [
            { key: 'sales', icon: <PercentageOutlined />, label: 'Thưởng doanh thu' },
            { key: 'additional', icon: <GiftOutlined />, label: 'Thưởng bổ sung' },
        ],
        onClick: ({ key }: { key: string }) => {
            setBonusCategory(key === 'additional' ? 'additional' : 'sales');
            setBonusView(isAdmin ? 'manage' : 'personal');
            setActiveTab('bonuses');
        },
    };

    const tabNavItems = [
        { key: 'overview', label: isAdmin ? <><ProfileOutlined /> Tổng quát</> : 'TỔNG QUÁT' },
        { key: 'packaging', label: isAdmin ? <><TeamOutlined /> Đóng gói</> : 'ĐÓNG GÓI' },
        {
            key: 'bonuses',
            label: (
                <Dropdown menu={bonusParentMenu} trigger={['click']} overlayClassName="att-bonus-parent-dropdown">
                    <span
                        className="att-bonus-parent-label"
                        onClick={event => event.stopPropagation()}
                    >
                        <GiftOutlined />
                        <span>Thưởng</span>
                        <DownOutlined className="att-bonus-parent-label__arrow" />
                    </span>
                </Dropdown>
            ),
        },
        { key: 'fines', label: 'Phạt' },
        { key: 'attendance', label: isAdmin ? <><CalendarOutlined /> Điểm danh</> : 'ĐIỂM DANH' },
        {
            key: 'fund',
            label: isAdmin ? (
                <div className="att-fund-tab-label" style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontWeight: 800,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                    color: '#fff',
                    padding: '4px 12px',
                    borderRadius: '6px',
                }}>
                    <CoffeeOutlined style={{ fontSize: 16 }} />
                    <span>QUẢN LÝ QUỸ</span>
                </div>
            ) : 'QUẢN LÝ QUỸ'
        },
    ];

    // Render content theo tab active
    const renderActiveTabContent = () => {
        switch (activeTab) {
            case 'overview': return renderOverview();
            case 'packaging': return renderPackaging();
            case 'bonuses': return renderBonuses();
            case 'fines': return renderFines();
            case 'attendance': return renderAttendance();
            case 'fund': return renderFund();
            default: return renderOverview();
        }
    };
    const showPayrollManagementControls = isAdmin && activeTab === 'overview';

    // ===== RENDER =====
    if (!isDbLoaded) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#F8F9FA' }}>
                <Spin size="large" tip="Đang tải dữ liệu Máy chấm công từ database..." />
            </div>
        );
    }

    return (
        <div className={`attendance-module${!isAdmin ? ' attendance-module--staff' : ''}`}>
            {activeTab === 'packaging' && !packingCatalogReady && (
                <div role="status" style={{ padding: '8px 16px' }}>
                    {packingCatalogError ? (
                        <Space>
                            <Text type="danger">{packingCatalogError}</Text>
                            <Button size="small" onClick={() => setPackingCatalogAttempt(value => value + 1)}>Thử lại</Button>
                        </Space>
                    ) : <Text type="secondary">Đang tải danh mục tính thưởng đóng gói...</Text>}
                </div>
            )}
            {/* Tab Nav - Sticky on top */}
            <div className="att-tabs-sticky">
                <Tabs
                    activeKey={activeTab}
                    onChange={nextTab => {
                        setActiveTab(nextTab);
                    }}
                    items={tabNavItems}
                    size="large"
                />
            </div>

            {/* Page Header */}
            {activeTab === 'overview' && <div className="att-page-header">
                <Space className="att-page-actions" size={8} wrap style={{ justifyContent: 'flex-end', width: '100%' }}>
                    {!isBackgroundSyncComplete && (
                        backgroundSyncError ? <Tooltip title={backgroundSyncError}>
                            <Button size="small" danger icon={<WarningOutlined />} onClick={() => setAttendanceRewardRefreshKey(value => value + 1)}>
                                Đồng bộ lỗi — thử lại
                            </Button>
                        </Tooltip> : <Tag color="processing" icon={<SyncOutlined spin />} style={{ margin: 0 }}>
                            Đang đồng bộ dữ liệu nền
                        </Tag>
                    )}
                    {showPayrollManagementControls && isCurrentPeriodLocked && !lockedPayrollSnapshot && (
                        <Tooltip title={lockedSnapshotError || 'Đang tải snapshot lương của kỳ đã khóa từ Supabase.'}>
                            <Tag color={lockedSnapshotError ? 'warning' : 'processing'} icon={lockedSnapshotError ? <WarningOutlined /> : <SyncOutlined spin />}>
                                {lockedSnapshotError ? 'Cần chốt lại an toàn' : 'Đang tải kỳ đã khóa'}
                            </Tag>
                        </Tooltip>
                    )}
                    {showPayrollManagementControls && <Button className="att-btn-config" icon={<SettingOutlined />} onClick={openConfigModal}>Cấu hình</Button>}
                    {showPayrollManagementControls && (isCurrentPeriodLocked ? (
                            <Button
                                className="att-btn-unlock"
                                icon={<LockOutlined />}
                                onClick={unlockPayroll}
                            >
                                Mở khóa (Admin)
                            </Button>
                    ) : (
                        <Button
                            className="att-btn-lock"
                            icon={<LockOutlined />}
                            onClick={lockPayroll}
                            type="primary"
                            danger
                            disabled={!isPayrollDataReady}
                        >
                            Chốt & Khóa
                        </Button>
                    ))}
                    {showPayrollManagementControls && isCurrentPeriodLocked && (
                        <Tooltip title="Gửi Gmail hàng loạt">
                            <Button
                                size="small"
                                icon={<SendOutlined />}
                                onClick={handleBulkSendGmail}
                                loading={gmailSending || packingOrdersLoading}
                                disabled={!isPayrollDataReady || gmailSending || packingOrdersLoading}
                                style={{ borderRadius: 6, background: '#f6ffed', borderColor: '#b7eb8f', color: '#389e0d' }}
                            />
                        </Tooltip>
                    )}
                </Space>
            </div>}

            {/* Công nợ tạm giữ of the month being viewed only: bonuses on hold awaiting Trả lại / Trừ. */}
            {activeTab === 'overview' && showPayrollManagementControls && (() => {
                const periodKey = overviewDateRange[0].format('YYYY-MM');
                const groups = payrollData.flatMap((row: any) => {
                    const decisions = payrollOverrides[`${row.id}_${periodKey}`]?.bonusDecisions || {};
                    const lines = Array.isArray(row.bonusLines) ? row.bonusLines as DecidedBonusLine[] : [];
                    const items = Object.entries(decisions).filter(([, decision]) => isOpenHold(decision)).map(([key, decision]) => {
                        const line = lines.find(item => item.key === key);
                        return { key, label: line?.label || decision.label || key, amount: Number(line?.amount ?? decision.amount ?? 0), decision, reason: decision.reason };
                    });
                    if (!items.length) return [];
                    // The oldest hold sets the stage shown for the employee.
                    const oldest = items.slice().sort((a, b) => String(a.decision.decidedAt || '').localeCompare(String(b.decision.decidedAt || '')))[0].decision;
                    return [{ empId: Number(row.id), name: String(row.name || ''), items, oldest, total: items.reduce((sum, item) => sum + item.amount, 0) }];
                });
                if (!groups.length) return null;
                return (
                    <div className="att-hold-debts">
                        <div className="att-hold-debts__title">
                            Công nợ tạm giữ · tháng {overviewDateRange[0].format('MM/YYYY')}
                            <span>{fmt(groups.reduce((sum, group) => sum + group.total, 0))}</span>
                        </div>
                        {groups.map(group => {
                            const overdue = holdPhase(group.oldest) !== 'full';
                            const picks = group.items.map(item => ({ key: item.key, label: item.label, amount: item.amount }));
                            return (
                                <div key={group.empId} className="att-hold-debts__row">
                                    <span className="att-hold-debts__name">{group.name}</span>
                                    <Tooltip title={<div>{group.items.map(item => <div key={item.key}>{item.label}: {fmt(item.amount)}{item.reason ? ` · ${item.reason}` : ''}</div>)}</div>}>
                                        <span className="att-hold-debts__amount">{fmt(group.total)} <small>({group.items.length} khoản)</small></span>
                                    </Tooltip>
                                    <span className={`att-hold-debts__due${overdue ? ' is-overdue' : ''}`}>
                                        {holdDueText(group.oldest) || 'Chưa có ngày tạm giữ'}
                                    </span>
                                    <span className="att-hold-debts__actions">
                                        <Button size="small" type="link" onClick={() => confirmBonusResolution(group.empId, picks, 'release', periodKey, isCurrentPeriodLocked)}>Trả lại</Button>
                                        <Button size="small" type="link" danger onClick={() => confirmBonusResolution(group.empId, picks, 'forfeit', periodKey, isCurrentPeriodLocked)}>Trừ</Button>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                );
            })()}

            {/* Tab Content */}
            <div className={`att-tab-content${!isAdmin ? ' att-tab-content--staff' : ''}${activeTab === 'attendance' ? ' att-tab-content--attendance' : ''}`}>
                {renderActiveTabContent()}
            </div>

            {/* ===== MODAL: Chi tiết thưởng ===== */}
            <Modal
                title={bonusDetailRow ? `Chi tiết thưởng · ${bonusDetailRow.name}` : 'Chi tiết thưởng'}
                open={!!bonusDetailRow}
                onCancel={() => setBonusDetailRow(null)}
                footer={<Button onClick={() => setBonusDetailRow(null)}>Đóng</Button>}
                width={760}
                destroyOnHidden
            >
                {bonusDetailRow && (() => {
                    const items = accruedBonusItems(overviewBonuses, Number(bonusDetailRow.id), bonusDetailRow.employmentEndDate)
                        .slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
                    const rows = [
                        ...items.map(item => ({ key: item.id, date: item.date ? dayjs(item.date).format('DD/MM/YYYY') : '—', type: item.type, detail: item.detail, amount: item.amount, by: item.createdByName || item.createdBy || 'Hệ thống' })),
                        ...(bonusDetailRow.salesBonus > 0 ? [{ key: 'sales-bonus', date: 'Cả kỳ', type: 'Thưởng doanh số', detail: `${(activeSalesBonusSummary.rate * 100).toLocaleString('vi-VN')}% doanh số kỳ lương`, amount: bonusDetailRow.salesBonus, by: 'Hệ thống' }] : []),
                    ];
                    return (
                        <Table
                            size="small"
                            pagination={false}
                            dataSource={rows}
                            locale={{ emptyText: 'Không có khoản thưởng trong kỳ' }}
                            scroll={{ y: 420 }}
                            columns={[
                                { title: 'Ngày', dataIndex: 'date', width: 100 },
                                { title: 'Loại', dataIndex: 'type', width: 170 },
                                { title: 'Nội dung', dataIndex: 'detail' },
                                { title: 'Số tiền', dataIndex: 'amount', align: 'right' as const, width: 120, render: (value: number) => <span className="att-money-emerald">+{fmt(value)}</span> },
                                { title: 'Người tạo', dataIndex: 'by', width: 120 },
                            ]}
                            summary={() => (
                                <Table.Summary.Row>
                                    <Table.Summary.Cell index={0} colSpan={3}><b>Tổng thưởng</b></Table.Summary.Cell>
                                    <Table.Summary.Cell index={3} align="right"><b className="att-money-emerald">+{fmt(bonusDetailRow.totalBonus)}</b></Table.Summary.Cell>
                                    <Table.Summary.Cell index={4} />
                                </Table.Summary.Row>
                            )}
                        />
                    );
                })()}
            </Modal>

            {/* ===== MODAL: Phiếu Lương ===== */}
            <Modal
                title={null}
                open={!!payslipModal && !bulkSendProgress?.running}
                forceRender // Bulk Gmail builds each PDF from this content while the modal stays closed.
                onCancel={() => { setPayslipModal(null); setPayslipPdfDetailOpen(false); setPayslipEditMode(false); }}
                footer={null}
                width={payslipPdfDetailOpen ? 'calc(100vw - 32px)' : 1180}
                className={`att-payslip-modal${payslipPdfDetailOpen ? ' att-payslip-modal-detail' : ''}`}
            >
                {payslipModal && (() => {
                    const p = payslipModal;
                    const periodKey = `${overviewDateRange[0].year()}-${String(overviewDateRange[0].month() + 1).padStart(2, '0')}`;
                    const overrideKey = `${p.id}_${periodKey}`;
                    const currentOverride = payrollOverrides[overrideKey] || {};

                    const empFines = overviewFines
                        .filter(fine => isSameEmployeeId(fine.empId, p.id))
                        .sort((a, b) => dayjs(a.date || 0).valueOf() - dayjs(b.date || 0).valueOf());
                    const empBonuses = overviewBonuses
                        .filter(bonus => isSameEmployeeId(bonus.empId, p.id))
                        .sort((a, b) => dayjs(a.date || 0).valueOf() - dayjs(b.date || 0).valueOf());
                    const fineDescription = (f: FineRecord) => {
                        const periodDate = isCurrentPeriodLocked ? f.date : finePeriodDate(f);
                        const fineDate = periodDate ? dayjs(periodDate) : null;
                        let text = ((isCurrentPeriodLocked ? f.detail : fineDisplayDetail(f)) || f.type || 'Phạt').trim();
                        if (fineDate?.isValid()) {
                            const datePatterns = [
                                fineDate.format('D/M/YYYY'),
                                fineDate.format('DD/M/YYYY'),
                                fineDate.format('D/MM/YYYY'),
                                fineDate.format('DD/MM/YYYY'),
                            ];
                            datePatterns.forEach(dateText => {
                                text = text
                                    .replace(new RegExp(`\\s*[—-]\\s*${dateText.replace(/\//g, '\\/')}`, 'g'), '')
                                    .replace(new RegExp(`\\s*ngày\\s+${dateText.replace(/\//g, '\\/')}`, 'gi'), '');
                            });
                        }
                        return text.replace(/\s{2,}/g, ' ').replace(/\s*[—-]\s*$/, '').trim();
                    };
                    const fineTime = (f: FineRecord) => {
                        const periodDate = isCurrentPeriodLocked ? f.date : finePeriodDate(f);
                        return periodDate ? dayjs(periodDate).format('DD/MM HH:mm') : '';
                    };
                    const displayEmpFines = groupPayslipFines(empFines).map(group => {
                        const latest = group.members.reduce((current, item) => dayjs(item.date || 0).isAfter(dayjs(current.date || 0)) ? item : current, group.members[0]);
                        return {
                            ...latest,
                            type: group.label,
                            amount: group.amount,
                            groupedCount: group.members.length,
                            detail: group.members.length > 1
                                ? `${group.members.length} khoản · ${group.members.map(item => fineDescription(item)).slice(0, 2).join('; ')}${group.members.length > 2 ? '…' : ''}`
                                : fineDescription(latest),
                        };
                    });
                    const positiveAdjust = Math.max(p.extraAdjust || 0, 0);
                    const negativeAdjust = Math.max(-(p.extraAdjust || 0), 0);
                    const totalEarnings = p.salaryBase + p.packIncome + (p.totalBonus || 0) + positiveAdjust;
                    const totalDeductions = (p.myFines || 0) + (p.leaveDeduction || 0) + negativeAdjust;
                    const issueDate = dayjs().format('DD/MM/YYYY');
                    const periodLabel = `Tháng ${overviewDateRange[0].format('MM/YYYY')} (${overviewDateRange[0].format('DD/MM')} - ${overviewDateRange[1].format('DD/MM/YYYY')})`;
                    const payslipEmployee = employees.find(employee => employee.id === p.id);
                    const bankAccount = String(payslipEmployee?.bankAccount || '').replace(/[^A-Za-z0-9]/g, '');
                    const bankId = String(payslipEmployee?.bankId || '').trim();
                    const bankAccountName = String(payslipEmployee?.bankAccountName || p.name || '').trim().toUpperCase();
                    const bankLabel = VIET_QR_BANKS.find(bank => bank.value === bankId)?.label || bankId;
                    const hasBankQr = Boolean(bankId && bankAccount);
                    const payslipVietQrUrl = hasBankQr
                        ? `https://img.vietqr.io/image/${bankId}-${bankAccount}-qr_only.png?amount=${Math.round(p.finalSalary)}&addInfo=${encodeURIComponent(`Luong ${overviewDateRange[0].format('MM/YYYY')} ${p.name}`)}&accountName=${encodeURIComponent(bankAccountName)}`
                        : '';
                    let runningBalance = 0;
                    const summaryLedgerRows: Array<{
                        key: string;
                        label: string;
                        note: string;
                        delta: number;
                        balance: number;
                        tone: 'neutral' | 'positive' | 'negative';
                    }> = [];
                    const addLedgerRow = (key: string, label: string, note: string, delta: number, tone: 'neutral' | 'positive' | 'negative') => {
                        runningBalance += delta;
                        summaryLedgerRows.push({ key, label, note, delta, balance: runningBalance, tone });
                    };
                    addLedgerRow(
                        'base',
                        p.isHourly ? 'Lương theo ca' : 'Lương cơ bản',
                        p.isHourly ? `${p.shifts} ca × ${fmt(p.salaryPerShift)}/ca` : 'Theo hợp đồng lao động',
                        p.salaryBase,
                        'neutral'
                    );
                    if ((p.packIncome || 0) !== 0) {
                        addLedgerRow('packing', 'Lương năng suất (Đóng gói)', `${p.packTotalUnits || 0} gói theo mức độ · ${p.packOrderCount || 0} đơn`, p.packIncome || 0, 'positive');
                    }
                    if ((p.totalBonus || 0) !== 0) {
                        addLedgerRow('bonus', 'Thưởng', empBonuses.length ? `${empBonuses.length} khoản thưởng` : 'Thưởng bổ sung', p.totalBonus || 0, 'positive');
                    }
                    if ((p.heldBonus || 0) > 0 || (p.deductedBonus || 0) > 0) {
                        addLedgerRow('bonus-withheld', 'Thưởng tạm giữ / bị trừ', [
                            (p.heldBonus || 0) > 0 ? `Tạm giữ ${fmt(p.heldBonus)}` : '',
                            (p.deductedBonus || 0) > 0 ? `Bị trừ ${fmt(p.deductedBonus)}` : '',
                        ].filter(Boolean).join(' · ') + ' — lý do xem ở phiếu chi tiết', 0, 'neutral');
                    }
                    if ((p.myFines || 0) !== 0) {
                        addLedgerRow('fine', 'Khấu trừ vi phạm', empFines.length ? `${empFines.length} khoản phạt · ${displayEmpFines.length} nhóm` : 'Phạt vi phạm nội quy', -(p.myFines || 0), 'negative');
                    }
                    if ((p.leaveDeduction || 0) !== 0) {
                        addLedgerRow('leave', 'Khấu trừ nghỉ', `${p.absentDays || 0} ngày/ca nghỉ đã tính`, -(p.leaveDeduction || 0), 'negative');
                    }
                    if ((p.extraAdjust || 0) !== 0) {
                        addLedgerRow('adjust', 'Điều chỉnh khác', p.adjustNote || 'Điều chỉnh thủ công', p.extraAdjust || 0, (p.extraAdjust || 0) > 0 ? 'positive' : 'negative');
                    }
                    let auditBalance = 0;
                    const decidedBonusLines = new Map<string, DecidedBonusLine>((Array.isArray(p.bonusLines) ? p.bonusLines as DecidedBonusLine[] : []).map(line => [line.key, line]));
                    const canDecideBonuses = payslipEditMode && isAdmin && !isCurrentPeriodLocked && isPayrollDataReady;
                    const auditLedgerRows: Array<{ key: string; label: string; note: string; effectiveAt: string; delta: number; balance: number; tone: 'neutral' | 'positive' | 'negative'; line?: DecidedBonusLine }> = [];
                    const addAuditRow = (key: string, label: string, note: string, effectiveAt: string, delta: number, tone: 'neutral' | 'positive' | 'negative', line?: DecidedBonusLine) => {
                        auditBalance += delta;
                        auditLedgerRows.push({ key, label, note, effectiveAt, delta, balance: auditBalance, tone, line });
                    };
                    // A bonus row adds only what is actually paid; the decision shows why.
                    const addBonusAuditRow = (key: string, lineKey: string, label: string, note: string, effectiveAt: string, amount: number) => {
                        const line = decidedBonusLines.get(lineKey);
                        addAuditRow(key, label, note, effectiveAt, line ? line.paid : amount, 'positive', line);
                    };
                    addAuditRow('base', p.isHourly ? 'Lương theo ca' : 'Lương cơ bản', p.isHourly ? `${p.shifts} ca × ${fmt(p.salaryPerShift)}/ca` : 'Theo hợp đồng lao động', overviewDateRange[0].format('DD/MM/YYYY'), p.salaryBase, 'neutral');
                    const grossPackIncome = decidedBonusLines.get(PACKING_LINE_KEY)?.amount ?? (p.packIncome || 0);
                    if (grossPackIncome !== 0) addBonusAuditRow('packing', PACKING_LINE_KEY, 'Lương năng suất (Đóng gói)', `${(p.packTotalUnits || 0).toLocaleString('vi-VN')} gói · ${(p.packOrderCount || 0).toLocaleString('vi-VN')} đơn`, overviewDateRange[0].format('MM/YYYY'), grossPackIncome);
                    if (empBonuses.length) {
                        empBonuses.forEach((bonus: any, index: number) => addBonusAuditRow(`bonus-${index}`, bonusRecordLineKey(bonus.id), bonus.type || 'Thưởng bổ sung', bonus.detail || 'Khen thưởng / Phụ cấp', bonus.date ? dayjs(bonus.date).format('DD/MM/YYYY') : '—', bonus.amount || 0));
                    } else if ((p.mBonus || 0) > 0) {
                        addAuditRow('bonus', 'Thưởng khác', 'Theo quy định công ty', overviewDateRange[1].format('DD/MM/YYYY'), p.mBonus, 'positive');
                    }
                    const grossSalesBonus = decidedBonusLines.get(SALES_LINE_KEY)?.amount ?? (p.salesBonus || 0);
                    if (grossSalesBonus > 0) {
                        addBonusAuditRow('sales-bonus', SALES_LINE_KEY, 'Thưởng doanh số', `${(activeSalesBonusSummary.rate * 100).toLocaleString('vi-VN')}% doanh thu đủ điều kiện`, overviewDateRange[1].format('DD/MM/YYYY'), grossSalesBonus);
                    }
                    const pendingHoldCount = [...decidedBonusLines.values()].filter(line => line.status === 'hold').length;
                    // Edit mode: every bonus line with money can be ticked; actions live in one toolbar.
                    const selectableBonusRows = auditLedgerRows.filter(row => row.line && row.line.amount > 0);
                    const selectedKeys = selectedBonusLines.empId === p.id ? selectedBonusLines.keys.filter(key => selectableBonusRows.some(row => row.line!.key === key)) : [];
                    const selectedRows = selectableBonusRows.filter(row => selectedKeys.includes(row.line!.key));
                    const selectedPicks = selectedRows.map(row => ({ key: row.line!.key, label: row.label, amount: row.line!.amount }));
                    const selectedTotal = selectedPicks.reduce((sum, item) => sum + item.amount, 0);
                    const selectedStatuses = new Set(selectedRows.map(row => row.line!.status));
                    const setSelectedKeys = (keys: string[]) => setSelectedBonusLines({ empId: p.id, keys });
                    const toggleBonusKey = (key: string) => setSelectedKeys(selectedKeys.includes(key) ? selectedKeys.filter(item => item !== key) : [...selectedKeys, key]);
                    const renderBonusDecisionNote = (line?: DecidedBonusLine) => {
                        const decision = line?.decision;
                        if (!line || !decision) return null;
                        const settledOn = decision.resolvedAt ? ` ${dayjs(decision.resolvedAt).format('DD/MM')}` : '';
                        const share = releasedShare(decision) < 1 ? ` ${Math.round(releasedShare(decision) * 100)}%` : '';
                        const tag = decision.resolution === 'released'
                            ? { color: share ? 'gold' : 'green', text: decision.settledAfterLock ? `Đã trả lại riêng${share}${settledOn}` : `Đã trả lại${share}` }
                            : line.autoDeducted || (line.status === 'deduct' && line.expired && decision.action === 'hold' && !decision.resolution)
                                ? { color: 'red', text: `Tự trừ · quá ${HOLD_HALF_DAYS} ngày` }
                            : decision.resolution === 'deducted' || line.status === 'deduct'
                                ? { color: 'red', text: decision.action === 'hold' ? `Đã trừ${settledOn}` : 'Đã trừ' }
                                : { color: line.expired ? 'red' : 'orange', text: holdDueText(decision) };
                        return (
                            <div className="ps-bonus-decision">
                                <Tooltip title={describeBonusDecision(line)}><Tag color={tag.color} style={{ marginInlineEnd: 0 }}>{tag.text}</Tag></Tooltip>
                                {decision.reason && <div className="ps-bonus-decision-reason" title={decision.reason}>Lý do: {decision.reason}</div>}
                            </div>
                        );
                    };
                    const payslipSummary = buildPayslipSummary(p, { fines: displayEmpFines.map((fine: any) => ({ label: fine.type || 'Phạt vi phạm', amount: fine.amount || 0, count: fine.groupedCount || 1 })) });
                    // Five green summary lines: A + B − C − D = E. Click A–D to see what is inside.
                    const countLabel = (item: { label: string; count: number }, unit = 'lần') => item.count > 1 ? `${item.label} (${item.count} ${unit})` : item.label;
                    const summaryLine = (id: string, label: string, amount: string, details: Array<{ key: string; label: string; amount: string; note?: string; tone?: 'hold' | 'minus' }>, extra?: React.ReactNode) => {
                        const open = Boolean(payslipSummaryOpen[id]) && details.length > 0;
                        return <>
                            <tr className={`ps-audit-final ps-summary-line ps-summary-${id.toLowerCase()}${details.length ? ' is-expandable' : ''}`}
                                onClick={details.length ? () => setPayslipSummaryOpen(current => ({ ...current, [id]: !current[id] })) : undefined}
                                aria-expanded={details.length ? open : undefined}>
                                <td>{id}</td>
                                <td colSpan={4}><strong>{details.length > 0 && <span className="ps-summary-caret">{open ? '▾' : '▸'}</span>}{label}</strong>{extra}</td>
                                <td>{amount}</td>
                            </tr>
                            {open && details.map(item => (
                                <tr key={`${id}-${item.key}`} className={`ps-summary-detail ps-summary-${id.toLowerCase()}${item.tone ? ` is-${item.tone}` : ''}`}>
                                    <td /><td colSpan={4}>{item.label}{item.note && <small> · {item.note}</small>}</td><td>{item.amount}</td>
                                </tr>
                            ))}
                        </>;
                    };
                    const renderSummaryRows = () => <>
                        {summaryLine('A', 'Lương cơ bản', fmt(payslipSummary.base), p.isHourly
                            ? [{ key: 'shift', label: `${p.shifts || 0} ca × ${fmt(p.salaryPerShift || 0)}/ca`, amount: fmt(payslipSummary.base) }]
                            : [
                                { key: 'contract', label: 'Lương theo hợp đồng lao động', amount: fmt(Number(p.baseSalary) || payslipSummary.base) },
                                { key: 'shifts', label: `Số ca tính lương: ${p.shifts || 0} ca${(p.absentDays || 0) > 0 ? ` · nghỉ ${p.absentDays} ngày/ca (khấu trừ ở mục C)` : ''}`, amount: fmt(payslipSummary.base) },
                            ])}
                        {summaryLine('B', 'Thưởng', `+ ${fmt(payslipSummary.bonusTotal)}`,
                            payslipSummary.bonusItems.map(item => ({ key: item.label, label: countLabel(item), amount: `+ ${fmt(item.amount)}` })))}
                        {summaryLine('C', 'Phạt / khấu trừ', `- ${fmt(payslipSummary.deductionTotal)}`, [
                            ...payslipSummary.fineItems.map(item => ({ key: `fine-${item.label}`, label: countLabel(item, 'khoản'), amount: `- ${fmt(item.amount)}`, tone: 'minus' as const })),
                            ...payslipSummary.otherDeductions.map(item => ({ key: `other-${item.label}`, label: item.label, amount: `- ${fmt(item.amount)}`, tone: 'minus' as const })),
                            ...payslipSummary.deductedItems.map((item, index) => ({ key: `cut-${index}`, label: `Thưởng bị trừ: ${item.label}`, note: item.note, amount: `- ${fmt(item.amount)}`, tone: 'minus' as const })),
                        ])}
                        {summaryLine('D', 'Tạm giữ', `- ${fmt(payslipSummary.held)}`,
                            payslipSummary.heldItems.map((item, index) => ({ key: `hold-${index}`, label: item.label, note: item.note, amount: `- ${fmt(item.amount)}`, tone: 'hold' as const })))}
                        <tr className="ps-audit-final"><td>E</td><td colSpan={4}><strong>THỰC LĨNH CUỐI KỲ = A + B − C − D</strong></td><td>{fmt(p.finalSalary)}</td></tr>
                    </>;
                    const renderBonusToolbar = () => {
                        if (!canDecideBonuses) return null;
                        const status = selectedStatuses.size === 1 ? [...selectedStatuses][0] : null;
                        return (
                            <div className={`ps-admin-only ps-bonus-toolbar${selectedPicks.length ? ' is-active' : ''}`}>
                                {selectedPicks.length ? <>
                                    <span>Đã chọn <b>{selectedPicks.length}</b> khoản · <b>{fmt(selectedTotal)}</b></span>
                                    <span className="ps-bonus-toolbar-spacer" />
                                    {!status && <span className="ps-bonus-toolbar-hint">Chọn các khoản cùng trạng thái để xử lý cùng lúc.</span>}
                                    {status === 'pay' && <>
                                        <Button size="small" onClick={() => askBonusDecision(p.id, selectedPicks, 'hold')}>Tạm giữ</Button>
                                        <Button size="small" danger onClick={() => askBonusDecision(p.id, selectedPicks, 'deduct')}>Trừ</Button>
                                    </>}
                                    {status === 'hold' && <>
                                        <Button size="small" type="primary" onClick={() => confirmBonusResolution(p.id, selectedPicks, 'release')}>Trả lại</Button>
                                        <Button size="small" danger onClick={() => confirmBonusResolution(p.id, selectedPicks, 'forfeit')}>Trừ hẳn</Button>
                                    </>}
                                    {status === 'deduct' && <Button size="small" onClick={() => confirmBonusResolution(p.id, selectedPicks, 'pay')}>Hoàn tác</Button>}
                                    <Button size="small" type="text" onClick={() => setSelectedKeys([])}>Bỏ chọn</Button>
                                </> : <>
                                    <span className="ps-bonus-toolbar-hint">Tick ô bên trái các khoản thưởng để Tạm giữ hoặc Trừ.</span>
                                    <span className="ps-bonus-toolbar-spacer" />
                                    {pendingHoldCount > 0 && <span className="ps-bonus-toolbar-warning">Còn {pendingHoldCount} khoản đang tạm giữ — nếu chưa xử lý, khi chốt sẽ chuyển thành công nợ tạm giữ.</span>}
                                </>}
                            </div>
                        );
                    };
                    if (displayEmpFines.length) {
                        displayEmpFines.forEach((fine: any, index: number) => addAuditRow(`fine-${index}`, fine.type || 'Phạt vi phạm', fine.detail, fineTime(fine) || '—', -(fine.amount || 0), 'negative'));
                    } else if ((p.myFines || 0) > 0) {
                        addAuditRow('fine', 'Phạt vi phạm nội quy', 'Kỷ luật / Lỗi nghiệp vụ', '—', -(p.myFines || 0), 'negative');
                    }
                    if ((p.leaveDeduction || 0) > 0) addAuditRow('leave', 'Khấu trừ nghỉ', `${p.absentDays || 0} ngày/ca nghỉ đã tính`, overviewDateRange[1].format('DD/MM/YYYY'), -(p.leaveDeduction || 0), 'negative');
                    if ((p.extraAdjust || 0) !== 0) addAuditRow('adjust', p.adjustNote || 'Điều chỉnh thủ công', 'Ghi nhận bởi quản trị viên', overviewDateRange[1].format('DD/MM/YYYY'), p.extraAdjust || 0, (p.extraAdjust || 0) > 0 ? 'positive' : 'negative');

                    // Helper: Lưu override cho NV này
                    const saveOverride = (patch: Partial<PayrollOverride>) => {
                        if (!isPayrollDataReady) return;
                        if (checkLocked()) return;
                        setPayrollOverrides(prev => ({
                            ...prev,
                            [overrideKey]: {
                                ...prev[overrideKey],
                                ...patch,
                                updatedAt: new Date().toISOString(),
                                updatedBy: currentUser,
                            }
                        }));
                        message.success('Đã cập nhật ghi đè lương!');
                    };

                    // Helper: Xóa toàn bộ override
                    const clearOverride = () => {
                        if (!isPayrollDataReady) return;
                        if (checkLocked()) return;
                        Modal.confirm({
                            title: 'Xóa tất cả điều chỉnh?',
                            content: 'Lương sẽ được tính tự động theo hệ thống chấm công. Thêm ca và điều chỉnh tiền sẽ bị xóa.',
                            okText: 'Xóa điều chỉnh',
                            okType: 'danger',
                            cancelText: 'Hủy',
                            onOk: () => {
                                setPayrollOverrides(prev => {
                                    const next = { ...prev };
                                    const { bonusDecisions, incomeRecipients } = prev[overrideKey] || {};
                                    if ((bonusDecisions && Object.keys(bonusDecisions).length) || incomeRecipients) {
                                        next[overrideKey] = { bonusDecisions, incomeRecipients };
                                    } else delete next[overrideKey];
                                    return next;
                                });
                                // Refresh payslip data
                                setTimeout(() => {
                                    const updated = payrollData.find((pd: any) => pd.id === p.id);
                                    if (updated) setPayslipModal(updated);
                                }, 100);
                                message.success('Đã xóa điều chỉnh — dùng lại dữ liệu tự động!');
                            }
                        });
                    };

                    // Helper: row hiển thị
                    const row = (label: string, value: string, color?: string, sub?: string) => (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '4px 0' }}>
                            <div style={{ flex: 1 }}>
                                <Text style={{ fontSize: 13, color: '#555' }}>{label}</Text>
                                {sub && <div style={{ fontSize: 11, color: '#aaa', marginTop: 1 }}>{sub}</div>}
                            </div>
                            <Text strong style={{ fontSize: 13, color: '#111', whiteSpace: 'nowrap', marginLeft: 16 }}>{value}</Text>
                        </div>
                    );

                    // Helper: editable row - hiển thị giá trị + nút sửa (admin only)
                    // Khi bấm sửa → popup xác nhận tuyệt đối trước khi ghi đè
                    const editableRow = (
                        label: string,
                        autoVal: number,
                        overrideVal: number | undefined,
                        onSave: (val: number) => void,
                        opts?: { suffix?: string; sub?: string; color?: string; step?: number; min?: number; fieldName?: string }
                    ) => {
                        const hasOv = overrideVal != null;
                        const displayVal = hasOv ? overrideVal : autoVal;
                        const handleEditClick = () => {
                            if (!isPayrollDataReady) {
                                message.info('Dữ liệu đang cập nhật. Vui lòng chờ trước khi điều chỉnh lương.');
                                return;
                            }
                            let newVal = displayVal;
                            Modal.confirm({
                                title: `⚠️ Sửa thủ công: ${opts?.fieldName || label}`,
                                icon: <ExclamationCircleOutlined style={{ color: '#fa8c16' }} />,
                                width: 420,
                                content: (
                                    <div style={{ padding: '12px 0' }}>
                                        <div style={{ background: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 8, padding: '12px 16px', marginBottom: 12 }}>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: '#ad6800', marginBottom: 4 }}>⚠️ LƯU Ý QUAN TRỌNG</div>
                                            <div style={{ fontSize: 12, color: '#8c6d1f' }}>
                                                Giá trị hiện tại <b>{autoVal}{opts?.suffix || ''}</b> được tính tự động từ hệ thống chấm công.
                                                Sau khi sửa, giá trị thủ công sẽ <b>ghi đè</b> và không bị thay đổi bởi điểm danh.
                                            </div>
                                        </div>
                                        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Nhập giá trị mới:</div>
                                        <InputNumber
                                            autoFocus
                                            size="large"
                                            defaultValue={displayVal}
                                            min={opts?.min ?? 0}
                                            step={opts?.step ?? 1}
                                            style={{ width: '100%', fontWeight: 700 }}
                                            onChange={(v) => { newVal = v ?? displayVal; }}
                                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                            parser={(v: any) => v.replace(/,/g, '')}
                                            addonAfter={opts?.suffix}
                                        />
                                        <div style={{ marginTop: 8, fontSize: 11, color: '#9ca3af' }}>
                                            Gốc (tự động): <b>{autoVal}{opts?.suffix || ''}</b>
                                        </div>
                                    </div>
                                ),
                                okText: '✅ Xác nhận ghi đè',
                                okType: 'primary',
                                cancelText: 'Hủy',
                                onOk: () => { if (newVal != null) onSave(newVal); },
                            });
                        };
                        return (
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', gap: 8 }}>
                                <div style={{ flex: 1 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <Text style={{ fontSize: 13, color: '#555' }}>{label}</Text>
                                        {hasOv && (
                                            <Tooltip title={`Gốc (tự động): ${autoVal}${opts?.suffix || ''}`}>
                                                <Tag style={{ fontSize: 9, padding: '0 4px', lineHeight: '16px', border: '1px solid #ccc', background: '#f0f0f0', color: '#555', cursor: 'help' }}>
                                                    ✏ Đã sửa
                                                </Tag>
                                            </Tooltip>
                                        )}
                                    </div>
                                    {opts?.sub && <div style={{ fontSize: 11, color: '#aaa', marginTop: 1 }}>{opts.sub}</div>}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <Text strong style={{ fontSize: 13, color: hasOv ? '#555' : '#111' }}>
                                        {displayVal}{opts?.suffix || ''}
                                    </Text>
                                    {isAdmin && (
                                        <Button type="text" size="small" icon={<EditOutlined />}
                                            style={{ color: '#8c8c8c', padding: '0 4px' }}
                                            onClick={handleEditClick}
                                        />
                                    )}
                                </div>
                            </div>
                        );
                    };

                    const sectionTitle = (label: string, _color?: string, _bg?: string) => (
                        <div style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.5, color: '#94a3b8', marginBottom: 6, marginTop: 2 }}>
                            {label}
                        </div>
                    );

                    return (
                        <div className={payslipPdfDetailOpen ? 'ps-modal-detail-mode' : ''} style={{ fontSize: 13, paddingTop: 0 }}>
                            {!isPayrollDataReady && <Alert
                                type="info"
                                showIcon
                                message="Phiếu lương tạm tính — đang cập nhật dữ liệu"
                                description="Các khoản tiền và chi tiết sẽ tự cập nhật. Chưa thể điều chỉnh, xuất hoặc gửi phiếu lương cho đến khi dữ liệu đầy đủ."
                            />}
                            {!payslipPdfDetailOpen && (<>
                                <div className="ps-ledger">
                                    <header className="ps-ledger-brandbar">
                                        <div className="ps-ledger-brand">
                                            <BankOutlined />
                                            <div><strong>DBY SOFTWARE</strong><span>Phiếu lương nội bộ</span></div>
                                        </div>
                                    </header>
                                    <div className="ps-ledger-layout">
                                        <aside className="ps-ledger-sidebar">
                                            <div className="ps-ledger-eyebrow">Phiếu lương</div>
                                            <h2>Phiếu lương chi tiết</h2>
                                            <section className="ps-ledger-side-section">
                                                <span>Kỳ lương</span>
                                                <strong><CalendarOutlined /> Tháng {overviewDateRange[0].format('MM/YYYY')}</strong>
                                                <small>{overviewDateRange[0].format('DD/MM')} - {overviewDateRange[1].format('DD/MM/YYYY')}</small>
                                            </section>
                                            <section className="ps-ledger-side-section">
                                                <span>Nhân viên</span>
                                                <div className="ps-ledger-person">
                                                    <div className="ps-ledger-avatar">{p.name.split(' ').map((word: string) => word[0]).slice(-2).join('').toUpperCase()}</div>
                                                    <div><strong>{p.name}</strong><small>{p.type === 'Official' ? 'Chính thức' : 'Thời vụ'}</small></div>
                                                </div>
                                            </section>
                                            <section className="ps-ledger-side-section ps-ledger-side-meta">
                                                <span>Thời gian tính lương</span>
                                                <strong><CalendarOutlined /> {overviewDateRange[0].format('DD/MM')} - {overviewDateRange[1].format('DD/MM/YYYY')}</strong>
                                                {isAdmin && <small><LockOutlined /> Chế độ quản trị</small>}
                                            </section>
                                        </aside>

                                        <main className="ps-ledger-main">
                                            <div className="ps-ledger-heading">
                                                <div><h3>Diễn biến lương</h3><p>Các khoản mục được hạch toán theo trình tự</p></div>
                                                <span>{periodLabel}</span>
                                            </div>
                                            <div className="ps-ledger-table-wrap">
                                                <table className="ps-ledger-table">
                                                    <thead><tr><th>#</th><th>Khoản mục</th><th>Biến động</th><th>Số dư sau tính</th></tr></thead>
                                                    <tbody>
                                                        {summaryLedgerRows.map((item, index) => (
                                                            <tr key={item.key}>
                                                                <td><span className={`ps-ledger-step ps-ledger-step-${item.tone}`}>{index + 1}</span></td>
                                                                <td><strong>{item.label}</strong><small>{item.note}</small></td>
                                                                <td className={`ps-ledger-money ps-ledger-money-${item.tone}`}>
                                                                    {item.delta > 0 && index > 0 ? '+' : item.delta < 0 ? '-' : ''} {fmt(Math.abs(item.delta))}
                                                                </td>
                                                                <td className="ps-ledger-balance">{fmt(item.balance)}</td>
                                                            </tr>
                                                        ))}
                                                        <tr className="ps-ledger-final">
                                                            <td><CheckCircleOutlined /></td><td><strong>Thực lĩnh cuối kỳ</strong></td><td>—</td><td>{fmt(p.finalSalary)}</td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </div>
                                        </main>
                                    </div>
                                </div>
                            </>)}

                            {/* ===== DETAIL VIEW: audit ledger (phương án 1) ===== */}
                            {payslipPdfDetailOpen && (
                                <div
                                    className="ps-print-view ps-print-view-detail ps-audit-ledger-view"
                                    data-employee-id={String(p.id)}
                                    data-period-key={overviewDateRange[0].format('YYYY-MM')}
                                >
                                    <div className="ps-audit-ledger-shell">
                                        <aside className="ps-audit-ledger-rail">
                                            <div className="ps-audit-brand">
                                                <img src="/logo-ngang.png" alt="DBY Software" />
                                                <span>PHIẾU LƯƠNG NỘI BỘ</span>
                                            </div>
                                            <div className="ps-audit-rail-block"><span>Kỳ lương</span><strong><CalendarOutlined /> Tháng {overviewDateRange[0].format('MM/YYYY')}</strong><small>({overviewDateRange[0].format('DD/MM')} - {overviewDateRange[1].format('DD/MM/YYYY')})</small></div>
                                            <div className="ps-audit-rail-block ps-audit-employee-compact"><div><span>Nhân viên:</span><strong>{p.name}</strong></div><small>{p.name.split(' ').map((word: string) => word[0]).slice(-2).join('').toUpperCase()} - {p.type === 'Official' ? 'Chính thức' : 'Thời vụ'}</small></div>
                                            {hasBankQr ? <div className="ps-audit-bank-stack"><div className="ps-audit-rail-qr"><img data-payslip-qr="true" src={payslipVietQrUrl} alt={`VietQR chuyển lương cho ${p.name}`} /></div><div className="ps-audit-bank-info"><strong>{bankLabel || 'Tài khoản nhận lương'}</strong><div><span>STK <b>{payslipEmployee?.bankAccount}</b></span><span>Người thụ hưởng <b>{bankAccountName}</b></span></div></div></div> : <div className="ps-audit-bank-missing"><BankOutlined /><div><strong>Chưa có tài khoản nhận lương</strong><span>Bổ sung ngân hàng và số tài khoản trong hồ sơ nhân viên.</span></div></div>}
                                        </aside>
                                        <main className="ps-audit-ledger-main">
                                            <div className="ps-audit-heading"><div><span>{canDecideBonuses ? <span className="ps-admin-only" style={{ color: '#d46b08' }}>SỬA PHIẾU LƯƠNG · </span> : null}PHIẾU LƯƠNG CHI TIẾT</span><h1>DIỄN BIẾN LƯƠNG</h1><p>Chi tiết các khoản mục theo trình tự thời gian</p></div><div className="ps-audit-heading-meta"><b>DBY SOFTWARE</b><small>{periodLabel}</small><small>Ngày kết xuất: {issueDate}</small></div></div>
                                            {renderBonusToolbar()}
                                            <div className="ps-audit-ledger-table-wrap">
                                                <table className={`ps-audit-ledger-table${canDecideBonuses ? ' is-editing' : ''}`}><thead><tr>
                                                    <th>{canDecideBonuses && selectableBonusRows.length > 0
                                                        ? <Checkbox className="ps-admin-only" aria-label="Chọn tất cả khoản thưởng"
                                                            checked={selectedKeys.length > 0 && selectedKeys.length === selectableBonusRows.length}
                                                            indeterminate={selectedKeys.length > 0 && selectedKeys.length < selectableBonusRows.length}
                                                            onChange={event => setSelectedKeys(event.target.checked ? selectableBonusRows.map(row => row.line!.key) : [])} />
                                                        : '#'}</th>
                                                    <th>Khoản mục</th><th>Diễn giải</th><th>Ngày / giờ hiệu lực</th><th>Biến động</th><th>Số dư sau tính</th></tr></thead><tbody>
                                                    {auditLedgerRows.filter(item => item.tone !== 'negative').map((item, index) => {
                                                        const withheld = item.line && item.line.status !== 'pay';
                                                        const selectable = canDecideBonuses && selectableBonusRows.includes(item);
                                                        const selected = selectable && selectedKeys.includes(item.line!.key);
                                                        return (
                                                        <tr key={item.key} className={selectable ? `ps-bonus-row${selected ? ' is-selected' : ''}` : undefined}
                                                            onClick={selectable ? () => toggleBonusKey(item.line!.key) : undefined}>
                                                            <td>{selectable
                                                                ? <Checkbox className="ps-admin-only" aria-label={`Chọn ${item.label}`} checked={selected} onClick={event => event.stopPropagation()} onChange={() => toggleBonusKey(item.line!.key)} />
                                                                : <span className={`ps-audit-step ps-audit-step-${item.tone}`}>{index + 1}</span>}</td>
                                                            <td><strong>{item.label}</strong></td><td><span>{item.note}</span>{renderBonusDecisionNote(item.line)}</td><td>{item.effectiveAt}</td>
                                                            <td className={`ps-audit-money ps-audit-money-${withheld ? 'neutral' : item.tone}`}>{withheld
                                                                ? <><s className="ps-bonus-struck">+ {fmt(item.line!.amount)}</s><div>{fmt(0)}</div></>
                                                                : <>{item.delta > 0 && index > 0 ? '+' : ''} {fmt(Math.abs(item.delta))}</>}</td>
                                                            <td className="ps-audit-balance">{fmt(item.balance)}</td></tr>
                                                        );
                                                    })}
                                                    {auditLedgerRows.some(item => item.tone === 'negative') && <tr className="ps-audit-section"><td colSpan={6}><div><strong>CÁC KHOẢN KHẤU TRỪ</strong><span>Tổng khấu trừ: <b>-{fmt(totalDeductions)}</b> ({auditLedgerRows.filter(item => item.tone === 'negative').length} khoản)</span></div></td></tr>}
                                                    {auditLedgerRows.filter(item => item.tone === 'negative').map((item, index) => <tr key={item.key}><td><span className="ps-audit-step ps-audit-step-negative">{auditLedgerRows.filter(row => row.tone !== 'negative').length + index + 1}</span></td><td><strong>{item.label}</strong></td><td><span>{item.note}</span></td><td>{item.effectiveAt}</td><td className="ps-audit-money ps-audit-money-negative">- {fmt(Math.abs(item.delta))}</td><td className="ps-audit-balance">{fmt(item.balance)}</td></tr>)}
                                                    {renderSummaryRows()}
                                                </tbody></table>
                                            </div>
                                        </main>
                                    </div>
                                </div>
                            )}

                            {/* ===== PRINT / DETAIL VIEW ===== */}
                            <div
                                className={`${payslipPdfDetailOpen ? 'ps-print-view-legacy' : 'ps-print-view'} ps-inv-redesign`}
                                data-employee-id={String(p.id)}
                                data-period-key={overviewDateRange[0].format('YYYY-MM')}
                            >
                                <div className="ps-inv-container">
                                    <img className="ps-inv-watermark" src="/logo_navbar.png" alt="" aria-hidden="true" />
                                    <div className="ps-inv-header">
                                        <div className="ps-inv-brand">
                                            <img className="ps-inv-brand-logo" src="/logo-ngang.png" alt="DBY Software" />
                                        </div>
                                        <div className="ps-inv-title-group">
                                            <div className="ps-inv-title">Phiếu Lương</div>
                                            <div className="ps-inv-subtitle">
                                                <span>Kỳ thanh toán: <b>{periodLabel}</b></span>
                                                <span>Ngày kết xuất: <b>{issueDate}</b></span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="ps-inv-company">
                                        <div><b>Đơn vị:</b> DBY Software</div>
                                        <div><b>Địa chỉ:</b> Ngõ 80 Đại Linh, Trung Văn, Nam Từ Liêm</div>
                                    </div>

                                    <div className="ps-inv-emp-box">
                                        <div className="ps-inv-emp-item">
                                            <span className="ps-inv-emp-label">Họ và tên nhân viên</span>
                                            <span className="ps-inv-emp-value">{p.name}</span>
                                        </div>
                                        <div className="ps-inv-emp-item">
                                            <span className="ps-inv-emp-label">Mã nhân viên</span>
                                            <span className="ps-inv-emp-value ps-inv-mono">EMP{overviewDateRange[0].format('YYYYMM')}{String(p.id || 0).padStart(2, '0')}</span>
                                        </div>
                                        <div className="ps-inv-emp-item">
                                            <span className="ps-inv-emp-label">Chức vụ / Vị trí</span>
                                            <span className="ps-inv-emp-value">{p.type === 'Official' ? 'Nhân viên chính thức' : 'Nhân viên thời vụ'}</span>
                                        </div>
                                        <div className="ps-inv-emp-item">
                                            <span className="ps-inv-emp-label">Trạng thái tài khoản</span>
                                            <span className="ps-inv-status"><span /> Đang hoạt động</span>
                                        </div>
                                    </div>

                                    <div className="ps-inv-body">
                                        <table className="ps-inv-table">
                                            <thead>
                                                <tr>
                                                    <th>Danh mục thu nhập / Khấu trừ</th>
                                                    <th>Diễn giải / Chi tiết đối soát</th>
                                                    <th className="text-right">Số tiền (VNĐ)</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                <tr>
                                                    <td><span className="ps-inv-item-title">Lương cơ bản</span></td>
                                                    <td className="ps-inv-note">
                                                        {p.type === 'Official'
                                                            ? 'Theo hợp đồng lao động chính thức'
                                                            : `${p.shifts} ca làm việc × ${fmt(p.salaryPerShift)}/ca`}
                                                    </td>
                                                    <td className="text-right">{fmt(p.salaryBase)}</td>
                                                </tr>

                                                <tr>
                                                    <td>
                                                        <span className="ps-inv-row-label">
                                                            <span className="ps-inv-icon ps-inv-icon-green"><TeamOutlined /></span>
                                                            Lương năng suất (Đóng gói)
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <b>{(p.packTotalUnits || 0).toLocaleString('vi-VN')} gói · Dễ / Trung bình / Cao</b>
                                                        <span className="ps-inv-text-muted">Tổng số: {(p.packOrderCount || 0).toLocaleString('vi-VN')} đơn hàng</span>
                                                    </td>
                                                    <td className="text-right ps-inv-text-green">+{fmt(p.packIncome || 0)}</td>
                                                </tr>

                                                {empBonuses.map((b: any, i: number) => (
                                                    <tr key={`bonus-${i}`}>
                                                        <td>
                                                            <span className="ps-inv-row-label">
                                                                <span className="ps-inv-icon ps-inv-icon-green"><CheckCircleOutlined /></span>
                                                                {b.type || 'Thưởng bổ sung'}
                                                            </span>
                                                        </td>
                                                        <td className="ps-inv-note">{b.detail || 'Khen thưởng / Phụ cấp'}</td>
                                                        <td className="text-right ps-inv-text-green">+{fmt(b.amount)}</td>
                                                    </tr>
                                                ))}

                                                {p.mBonus > 0 && empBonuses.length === 0 && (
                                                    <tr>
                                                        <td>
                                                            <span className="ps-inv-row-label">
                                                                <span className="ps-inv-icon ps-inv-icon-green"><CheckCircleOutlined /></span>
                                                                Thưởng khác
                                                            </span>
                                                        </td>
                                                        <td className="ps-inv-note">Theo quy định công ty</td>
                                                        <td className="text-right ps-inv-text-green">+{fmt(p.mBonus)}</td>
                                                    </tr>
                                                )}

                                                {p.salesBonus > 0 && (
                                                    <tr>
                                                        <td>
                                                            <span className="ps-inv-row-label">
                                                                <span className="ps-inv-icon ps-inv-icon-green"><PercentageOutlined /></span>
                                                                Thưởng doanh số
                                                            </span>
                                                        </td>
                                                        <td className="ps-inv-note">0,1% doanh thu đủ điều kiện · chỉ áp dụng nhân viên chính thức</td>
                                                        <td className="text-right ps-inv-text-green">+{fmt(p.salesBonus)}</td>
                                                    </tr>
                                                )}

                                                {p.myFines > 0 && (
                                                    <tr className="ps-inv-section-row">
                                                        <td colSpan={3}>Các khoản khấu trừ vi phạm</td>
                                                    </tr>
                                                )}

                                                {p.myFines > 0 && (empFines.length > 0
                                                    ? displayEmpFines.map((f: any, i: number) => (
                                                        <tr key={`fine-${i}`}>
                                                            <td>
                                                                <span className="ps-inv-row-label ps-inv-fine-label">
                                                                    <span className="ps-inv-fine-dot">
                                                                        {String(f.type || f.detail || '').toLowerCase().includes('muộn') ? <ClockCircleOutlined /> : <WarningOutlined />}
                                                                    </span>
                                                                    {f.type || 'Phạt vi phạm'}
                                                                </span>
                                                            </td>
                                                            <td>{f.groupedCount > 1 && <span className="ps-inv-text-muted">{f.groupedCount} khoản gộp · </span>}{f.detail || fineDescription(f)}{fineTime(f) && <span className="ps-inv-text-muted"> · {fineTime(f)}</span>}</td>
                                                            <td className="text-right ps-inv-text-red">-{fmt(f.amount)}</td>
                                                        </tr>
                                                    ))
                                                    : (
                                                        <tr>
                                                            <td><span className="ps-inv-row-label ps-inv-fine-label"><span className="ps-inv-fine-dot"><WarningOutlined /></span>Phạt vi phạm nội quy</span></td>
                                                            <td className="ps-inv-note">Kỷ luật / Lỗi nghiệp vụ</td>
                                                            <td className="text-right ps-inv-text-red">-{fmt(p.myFines)}</td>
                                                        </tr>
                                                    )
                                                )}

                                                {(p.leaveDeduction || 0) > 0 && (
                                                    <tr>
                                                        <td><span className="ps-inv-row-label ps-inv-fine-label"><span className="ps-inv-fine-dot"><WarningOutlined /></span>Khấu trừ nghỉ</span></td>
                                                        <td className="ps-inv-note">{p.absentDays || 0} ngày/ca nghỉ đã tính</td>
                                                        <td className="text-right ps-inv-text-red">-{fmt(p.leaveDeduction || 0)}</td>
                                                    </tr>
                                                )}

                                                {p.extraAdjust !== 0 && p.extraAdjust != null && (
                                                    <tr className="ps-inv-section-row ps-inv-section-neutral">
                                                        <td className="ps-inv-item-title">{p.adjustNote || 'Điều chỉnh thủ công'}</td>
                                                        <td className="ps-inv-note">Ghi nhận bởi quản trị viên</td>
                                                        <td className={p.extraAdjust > 0 ? 'text-right ps-inv-text-green' : 'text-right ps-inv-text-red'}>
                                                            {p.extraAdjust > 0 ? '+' : '-'}{fmt(Math.abs(p.extraAdjust))}
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>

                                    <div className="ps-inv-summary">
                                        {(() => {
                                            const empData = employees.find(e => e.id === p.id);
                                            if (isCurrentPeriodLocked && empData?.bankId && empData?.bankAccount) {
                                                const cleanAccount = empData.bankAccount.replace(/\s+/g, '');
                                                const addInfo = encodeURIComponent(`Luong ${overviewDateRange[0].format('MM/YYYY')} ${p.name}`);
                                                const accountName = encodeURIComponent((empData.bankAccountName || p.name).toUpperCase());
                                                const vietQrUrl = `https://img.vietqr.io/image/${empData.bankId}-${cleanAccount}-compact2.png?amount=${Math.round(p.finalSalary)}&addInfo=${addInfo}&accountName=${accountName}`;
                                                return (
                                                    <img data-payslip-qr="true" src={vietQrUrl} alt="QR chuyển khoản" style={{ width: 220, height: 220, display: 'block', borderRadius: 8, border: '1px solid #dbe3ec' }} />
                                                );
                                            }
                                            return (
                                                <div className="ps-inv-verify">
                                                    <div className="ps-inv-qr">
                                                        <QrcodeOutlined />
                                                    </div>
                                                    <div>
                                                        <div className="ps-inv-verify-title">Xác thực điện tử</div>
                                                        <div className="ps-inv-verify-text">Quét mã QR để đối soát lịch sử đóng gói và chi tiết vi phạm trên DBY Portal.</div>
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                        <div className="ps-inv-totals">
                                            <div className="ps-inv-total-row">
                                                <span>Tổng thu nhập (+)</span>
                                                <span>{fmt(totalEarnings)}</span>
                                            </div>
                                            <div className="ps-inv-total-row">
                                                <span>Tổng khấu trừ (-)</span>
                                                <span className="ps-inv-text-red">-{fmt(totalDeductions)}</span>
                                            </div>
                                            <div className="ps-inv-total-net">
                                                <span>Thực lĩnh cuối kỳ</span>
                                                <span className="amount">{fmt(p.finalSalary)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="ps-inv-footer">
                                        <div className="ps-inv-footer-brand">
                                            <SafetyCertificateOutlined />
                                            Xác nhận bởi: Bộ phận Tài chính & Nhân sự DBY Software
                                        </div>
                                        <div className="ps-inv-footer-brand">
                                            <CheckCircleOutlined />
                                            DBY-SIGN-VERIFIED-{overviewDateRange[0].format('YYYY')}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Footer actions */}
                            <div className="ps-ledger-actions">
                                <div>
                                    {payslipPdfDetailOpen && <span className="ps-action-verification"><SafetyCertificateOutlined /> Xác nhận bởi: Bộ phận Tài chính &amp; Nhân sự DBY Software</span>}
                                    {canDecideBonuses && p.hasOverride && (
                                        <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={clearOverride}>
                                            Xóa điều chỉnh
                                        </Button>
                                    )}
                                </div>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {payslipPdfDetailOpen && isAdmin && !isCurrentPeriodLocked && (payslipEditMode
                                        ? <Button icon={<EyeOutlined />} onClick={() => setPayslipEditMode(false)}>Xem trước</Button>
                                        : <Button icon={<EditOutlined />} disabled={!isPayrollDataReady} onClick={() => setPayslipEditMode(true)}>Sửa phiếu lương</Button>)}
                                    {payslipPdfDetailOpen ? (
                                        <>
                                            {isAdmin && (isCurrentPeriodLocked ? (() => {
                                                const periodKey = `${overviewDateRange[0].year()}-${String(overviewDateRange[0].month() + 1).padStart(2, '0')}`;
                                                const sentAt = gmailSentLog[`${p.id}_${periodKey}`];
                                                const sentTime = sentAt ? dayjs(sentAt).format('DD/MM HH:mm') : null;
                                                return sentTime ? (
                                                    <Tooltip title={`Gmail đã tiếp nhận lúc ${sentTime} — Bấm để gửi lại`}>
                                                        <Button
                                                            loading={gmailSending}
                                                            icon={<CheckCircleOutlined style={{ color: '#52c41a' }} />}
                                                            style={{ borderColor: '#52c41a', color: '#52c41a' }}
                                                            onClick={() => Modal.confirm({
                                                                title: 'Gửi lại phiếu lương?',
                                                                content: `Gmail đã tiếp nhận phiếu lúc ${sentTime}. Bạn có muốn gửi lại không?`,
                                                                okText: 'Gửi lại',
                                                                cancelText: 'Hủy',
                                                                onOk: handleSendPayslipGmail,
                                                            })}
                                                        >
                                                            Gmail nhận {sentTime}
                                                        </Button>
                                                    </Tooltip>
                                                ) : (
                                                    <Button disabled={!isPayrollDataReady} loading={gmailSending} onClick={handleSendPayslipGmail}>Gửi Gmail</Button>
                                                );
                                            })() : (
                                                <Tooltip title="Cần Chốt & Khóa bảng lương trước khi gửi Gmail">
                                                    <Button disabled>Gửi Gmail</Button>
                                                </Tooltip>
                                            ))}
                                            {isAdmin && (isCurrentPeriodLocked ? (
                                                <Button icon={<FileTextOutlined />} disabled={!isPayrollDataReady} loading={pdfExporting} onClick={handleExportPayslipPDF}>Xuất PDF</Button>
                                            ) : (
                                                <Tooltip title="Cần Chốt & Khóa bảng lương trước khi xuất PDF">
                                                    <Button icon={<FileTextOutlined />} disabled>Xuất PDF</Button>
                                                </Tooltip>
                                            ))}
                                        </>
                                    ) : (
                                        <Button icon={<EyeOutlined />} onClick={() => setPayslipPdfDetailOpen(true)}>Xem phiếu</Button>
                                    )}
                                    <Button type="primary" onClick={() => { setPayslipModal(null); setPayslipPdfDetailOpen(false); setPayslipEditMode(false); }}>Đóng</Button>
                                </div>
                            </div>

                            {/* Updated info */}
                            {currentOverride.updatedAt && (
                                <div style={{ marginTop: 8, fontSize: 10, color: '#9ca3af', textAlign: 'right' }}>
                                    Cập nhật bởi <b>{currentOverride.updatedBy}</b> lúc {dayjs(currentOverride.updatedAt).format('DD/MM/YYYY HH:mm')}
                                </div>
                            )}
                        </div>
                    );
                })()}
            </Modal>

            {/* ===== MODAL: Cấu hình ===== */}
            <Modal
                title={<Space><SettingOutlined style={{ color: '#00ab56' }} /><span style={{ fontWeight: 700 }}>Cấu hình</span></Space>}
                open={configModalOpen}
                onCancel={() => setConfigModalOpen(false)}
                footer={activeConfigTab === 'rules' ? [
                    <Button key="cancel" onClick={() => setConfigModalOpen(false)}>Hủy</Button>,
                    <Button key="ok" type="primary" icon={<SaveOutlined />} onClick={saveConfig}>Lưu cấu hình</Button>,
                ] : [
                    <Button key="close" onClick={() => setConfigModalOpen(false)}>Đóng</Button>,
                ]}
                width={activeConfigTab === 'packing' ? 920 : 640}
            >
                <Tabs
                    activeKey={activeConfigTab}
                    onChange={setActiveConfigTab}
                    size="small"
                    style={{ marginTop: -8 }}
                    items={[
                        ...(isAdmin ? [{
                            key: 'income',
                            label: <span><BarChartOutlined /> Doanh số</span>,
                            children: configModalOpen && activeConfigTab === 'income' && (
                                <PayrollIncomeSettingsPanel
                                    initialPeriod={overviewDateRange[0].format('YYYY-MM')}
                                    isRecipientVisible={isPayrollIncomeRecipientVisible}
                                    onSaved={settings => setPayrollOverrides(previous => applyPayrollIncomeSettings(previous, settings))}
                                />
                            ),
                        }] : []),
                        {
                            key: 'packing',
                            label: <span><TeamOutlined /> Hoa hồng đóng gói</span>,
                            disabled: isCurrentPeriodLocked,
                            children: (
                                <div className="packing-config-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 8 }}>
                                    <div className="packing-config-hero">
                                        <div>
                                            <span className="packing-config-kicker">CẤU HÌNH THU NHẬP</span>
                                            <h3>Hoa hồng đóng gói</h3>
                                            <p>Thiết lập đơn giá theo độ khó và lịch sale của sàn.</p>
                                        </div>
                                    </div>
                                    <div className="packing-rate-trigger-row">
                                        <Button
                                            className={`packing-rate-trigger${packingRatesExpanded ? ' is-open' : ''}`}
                                            type={packingRatesExpanded ? 'default' : 'primary'}
                                            icon={<DollarOutlined />}
                                            onClick={() => {
                                                if (packingRatesExpanded) {
                                                    setTempConfig(previous => ({ ...previous, packingCommission: normalizePackingCommission(config.packingCommission) }));
                                                }
                                                setPackingRatesExpanded(!packingRatesExpanded);
                                            }}
                                        >
                                            {packingRatesExpanded ? 'Thu gọn đơn giá' : 'Chỉnh đơn giá đóng gói'}
                                        </Button>
                                    </div>
                                    {packingRatesExpanded && <div className="packing-rate-editor" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 12px', background: '#f8fbfa', border: '1px solid #dff0e7', borderRadius: 8 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                                            <Text strong>Thiết lập đơn giá cơ bản</Text>
                                            <Button size="small" type="primary" loading={packingConfigSaving} onClick={savePackingRates}>Lưu đơn giá</Button>
                                        </div>
                                        <div className="packing-rate-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                                            {PACKING_LEVELS.map(level => (
                                                <div className={`packing-rate-card packing-rate-card--${level.key}`} key={level.key}>
                                                    <div className="packing-rate-card__label"><Text strong>{level.label}</Text><span>đ/gói</span></div>
                                                    <InputNumber min={0} step={10} value={tempPackingCommission.rates[level.key]} onChange={value => updateTempPackingRate(level.key, value)} controls={false} style={{ width: '100%' }} />
                                                </div>
                                            ))}
                                        </div>
                                        <div className="packing-sale-row">
                                            <div className="packing-sale-toggle">
                                                <div>
                                                    <Text strong style={{ display: 'block', fontSize: 13 }}>Tăng 50% ngày sale</Text>
                                                    <Text type="secondary" style={{ fontSize: 11 }}>Bật để áp dụng hoa hồng x1.5 theo lịch sale.</Text>
                                                </div>
                                                <Switch
                                                    checked={Number(tempPackingCommission.saleMultiplier || 1) > 1}
                                                    checkedChildren="Bật"
                                                    unCheckedChildren="Tắt"
                                                    onChange={enabled => setTempConfig(previous => ({
                                                        ...previous,
                                                        packingCommission: {
                                                            ...normalizePackingCommission(previous.packingCommission),
                                                            saleMultiplier: enabled ? PACKING_SALE_MULTIPLIER : 1,
                                                            saleDates: enabled
                                                                ? (normalizePackingCommission(previous.packingCommission).saleDates.length ? normalizePackingCommission(previous.packingCommission).saleDates : PACKING_SALE_DATES)
                                                                : normalizePackingCommission(previous.packingCommission).saleDates,
                                                        },
                                                    }))}
                                                />
                                            </div>
                                            {Number(tempPackingCommission.saleMultiplier || 1) > 1 && <Text className="packing-sale-note" type="secondary" style={{ fontSize: 11 }}>Ngày sale được áp dụng tự động theo lịch định kỳ của sàn.</Text>}
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                                <Text strong>Mức riêng:</Text>
                                                {(tempPackingCommission.customLevels || []).length === 0 && <Text type="secondary" style={{ fontSize: 12 }}>Chưa có</Text>}
                                                {(tempPackingCommission.customLevels || []).map(level => (
                                                    <Space.Compact key={level.key}>
                                                        <Tag color="cyan" style={{ margin: 0 }}>{level.label}: {(tempPackingCommission.rates[level.key] || 0).toLocaleString('vi-VN')}đ/{level.unit}</Tag>
                                                        <Button size="small" onClick={() => editCustomPackingLevel(level)} disabled={packingConfigSaving}>Sửa</Button>
                                                        <Button size="small" danger onClick={() => deleteCustomPackingLevel(level)} disabled={packingConfigSaving}>Xóa</Button>
                                                    </Space.Compact>
                                                ))}
                                            </div>
                                            <Button size="small" icon={<PlusOutlined />} disabled={packingConfigSaving} onClick={() => setCustomPackingLevelOpen(true)}>Tạo mức riêng</Button>
                                        </div>
                                    </div>}
                                    <Tabs
                                        className="packing-config-tabs"
                                        activeKey={packingConfigView}
                                        onChange={key => {
                                            setPackingConfigView(key as 'unassigned' | 'assigned');
                                            setSelectedPackingSkus([]);
                                        }}
                                        size="small"
                                        items={[
                                            { key: 'unassigned', label: <span>Chưa gán <Badge count={unassignedPackingCatalog.length} showZero color="#d9f7e6" style={{ color: '#079447', boxShadow: 'none', marginLeft: 6 }} /></span> },
                                            { key: 'assigned', label: <span>Đã gán <Badge count={assignedPackingCatalog.length} showZero color="#f0f0f0" style={{ color: '#595959', boxShadow: 'none', marginLeft: 6 }} /></span> },
                                        ]}
                                    />
                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                        Sản phẩm chưa gán vẫn được tính mặc định mức Dễ ({tempPackingCommission.rates.easy.toLocaleString('vi-VN')}đ/gói). Màu sắc và biến thể con tự động kế thừa sản phẩm cha.
                                    </Text>
                                    <div className="packing-config-search" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                        <Input
                                            allowClear
                                            prefix={<SearchOutlined />}
                                            placeholder="Tìm tên dòng sản phẩm..."
                                            value={packingSkuSearch}
                                            onChange={event => setPackingSkuSearch(event.target.value)}
                                            style={{ flex: 1 }}
                                        />
                                        <Tag style={{ margin: 0, padding: '5px 10px', whiteSpace: 'nowrap' }}>Sản phẩm cha</Tag>
                                    </div>
                                    <Table
                                        rowKey="sku"
                                        size="small"
                                        pagination={{ pageSize: 10, showSizeChanger: false, hideOnSinglePage: true }}
                                        dataSource={filteredPackingCatalog}
                                        rowSelection={{
                                            selectedRowKeys: selectedPackingSkus,
                                            onChange: keys => setSelectedPackingSkus(keys.filter((key): key is string | number => typeof key === 'string' || typeof key === 'number')),
                                        }}
                                        columns={[
                                            {
                                                title: 'Dòng sản phẩm', dataIndex: 'productName',
                                                render: (name: string, row: PackingCatalogItem) => <Space direction="vertical" size={0}><Text strong>{name}</Text><Text type="secondary" style={{ fontSize: 11 }}>{row.sku}</Text></Space>,
                                            },
                                            {
                                                title: 'Trạng thái', key: 'status', width: 150,
                                                render: (_: any, row: PackingCatalogItem) => {
                                                    const level = getPackingLevelOption(tempPackingCommission, getPackingCatalogLevel(row));
                                                    return packingConfigView === 'assigned'
                                                        ? <Tag color={level.color}>{level.label} · {level.rate.toLocaleString('vi-VN')}đ/{level.unit}</Tag>
                                                        : <Tag color="green">Mặc định Dễ · {tempPackingCommission.rates.easy.toLocaleString('vi-VN')}đ/gói</Tag>;
                                                },
                                            },
                                            {
                                                title: 'Ghi chú', key: 'note',
                                                render: () => <Text type="secondary">Sản phẩm cha</Text>,
                                            },
                                            ...(packingConfigView === 'assigned' ? [{
                                                title: '', key: 'action', width: 90, align: 'right' as const,
                                                render: (_: any, row: PackingCatalogItem) => <Space size={2}><Button type="link" size="small" disabled={packingConfigSaving} onClick={() => openPackingAssignment([row.sku], 'change')}>Đổi mức</Button><Button type="link" danger size="small" disabled={packingConfigSaving} onClick={() => unassignPackingProducts([row.sku])}>Bỏ gán</Button></Space>,
                                            }] : []),
                                        ]}
                                    />
                                    <div style={{ position: 'sticky', bottom: 0, zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 14px', background: '#fff', border: '1px solid #d9d9d9', borderRadius: 8, boxShadow: '0 -3px 10px rgba(0,0,0,.05)' }}>
                                        <Text><CheckCircleOutlined style={{ color: '#08a64b', marginRight: 8 }} />Đã chọn <b>{selectedPackingSkus.length}</b> sản phẩm <span style={{ color: '#d9d9d9', margin: '0 10px' }}>|</span><Text type="secondary">Mỗi sản phẩm được tính theo đơn vị gói</Text></Text>
                                        {packingConfigView === 'unassigned' ? <Button type="primary" disabled={selectedPackingSkus.length === 0 || packingConfigSaving} onClick={() => openPackingAssignment(selectedPackingSkus, 'assign')}>Gán hoa hồng</Button> : <Space><Button type="primary" disabled={selectedPackingSkus.length === 0 || packingConfigSaving} onClick={() => openPackingAssignment(selectedPackingSkus, 'change')}>Đổi mức</Button><Button danger loading={packingConfigSaving} disabled={selectedPackingSkus.length === 0} onClick={() => unassignPackingProducts(selectedPackingSkus)}>Bỏ gán sản phẩm</Button></Space>}
                                    </div>
                                    <Text type="secondary" style={{ fontSize: 11 }}>Hiển thị {filteredPackingCatalog.length.toLocaleString('vi-VN')} / {packingConfigView === 'assigned' ? assignedPackingCatalog.length : unassignedPackingCatalog.length} sản phẩm</Text>
                                </div>
                            ),
                        },
                        {
                            key: 'rules',
                            label: <span><SettingOutlined /> Quy tắc & Phạt</span>,
                            disabled: isCurrentPeriodLocked,
                            children: (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 8 }}>

                                    {/* Biên độ miễn phạt */}
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: '#f6ffed', borderRadius: 8, border: '1px solid #b7eb8f' }}>
                                        <div>
                                            <Text strong style={{ fontSize: 13 }}>Biên độ miễn phạt</Text>
                                            <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>— số phút tối đa cho phép đi trễ</Text>
                                        </div>
                                        <InputNumber value={tempConfig.graceMinutes} onChange={v => setTempConfig({ ...tempConfig, graceMinutes: v || 0 })} min={0} max={30} addonAfter="phút" style={{ width: 120 }} />
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', background: '#f0f5ff', borderRadius: 8, border: '1px solid #adc6ff' }}>
                                        <div>
                                            <Text strong style={{ fontSize: 13 }}>Áp dụng giờ ca mới cho nhân viên chính thức từ ngày</Text>
                                            <div><Text type="secondary" style={{ fontSize: 11 }}>Có hiệu lực từ 00:00; nhân viên thời vụ và dữ liệu cũ giữ nguyên.</Text></div>
                                        </div>
                                        <DatePicker
                                            value={scheduleEffectiveDate}
                                            format="DD/MM/YYYY"
                                            allowClear={false}
                                            disabledDate={date => date.isBefore(dayjs().startOf('day'), 'day')}
                                            onChange={value => value && setScheduleEffectiveDate(value.startOf('day'))}
                                        />
                                    </div>

                                    {/* Phạt đi muộn: 2 cột song song */}
                                    <div style={{ background: '#fafafa', borderRadius: 10, border: '1px solid #f0f0f0', overflow: 'hidden' }}>
                                        {/* Header */}
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', background: '#f0f0f0', padding: '7px 14px', gap: 8 }}>
                                            <Text style={{ fontSize: 11, fontWeight: 700, color: '#595959', textTransform: 'uppercase', letterSpacing: 0.5 }}>Mức phạt đi muộn</Text>
                                            <Text style={{ fontSize: 11, fontWeight: 700, color: '#1677ff', textAlign: 'center' }}>Chính thức</Text>
                                            <Text style={{ fontSize: 11, fontWeight: 700, color: '#fa8c16', textAlign: 'center' }}>Thời vụ</Text>
                                        </div>
                                        {/* Rows */}
                                        {[
                                            { label: '🟡 Nhẹ (6–15 phút)', off: 'officialFineLevel1' as const, sea: 'seasonalFineLevel1' as const },
                                            { label: '🟠 TB (16–30 phút)', off: 'officialFineLevel2' as const, sea: 'seasonalFineLevel2' as const },
                                            { label: '🔴 Nặng (>30 phút)', off: 'officialFineLevel3' as const, sea: 'seasonalFineLevel3' as const },
                                        ].map((row, i) => (
                                            <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', padding: '8px 14px', gap: 8, alignItems: 'center', borderTop: '1px solid #f0f0f0', background: '#fff' }}>
                                                <Text style={{ fontSize: 12, fontWeight: 600 }}>{row.label}</Text>
                                                <InputNumber
                                                    value={tempConfig[row.off]}
                                                    onChange={v => setTempConfig({ ...tempConfig, [row.off]: v || 0 })}
                                                    min={0} step={5000}
                                                    formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                                    parser={v => Number(v!.replace(/,/g, '')) as any}
                                                    addonAfter="đ" style={{ width: '100%' }} size="small"
                                                />
                                                <InputNumber
                                                    value={tempConfig[row.sea]}
                                                    onChange={v => setTempConfig({ ...tempConfig, [row.sea]: v || 0 })}
                                                    min={0} step={5000}
                                                    formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                                    parser={v => Number(v!.replace(/,/g, '')) as any}
                                                    addonAfter="đ" style={{ width: '100%' }} size="small"
                                                />
                                            </div>
                                        ))}
                                    </div>

                                    {/* Đóng sai đơn */}
                                    <div style={{ background: '#fafafa', borderRadius: 10, border: '1px solid #f0f0f0', overflow: 'hidden' }}>
                                        <div style={{ background: '#f0f0f0', padding: '7px 14px' }}>
                                            <Text style={{ fontSize: 11, fontWeight: 700, color: '#595959', textTransform: 'uppercase', letterSpacing: 0.5 }}><WarningOutlined style={{ marginRight: 4, color: '#fa8c16' }} />Đóng sai đơn</Text>
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: '10px 14px', gap: 12, background: '#fff', alignItems: 'center' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                <Text style={{ fontSize: 11, fontWeight: 700, color: '#1677ff' }}>Chính thức</Text>
                                                <InputNumber value={tempConfig.wrongOrderFineOfficial} onChange={v => setTempConfig({ ...tempConfig, wrongOrderFineOfficial: v || 0 })} min={0} step={5000} formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={v => Number(v!.replace(/,/g, '')) as any} addonAfter="đ/đơn" style={{ width: '100%' }} size="small" />
                                            </div>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                <Text style={{ fontSize: 11, fontWeight: 700, color: '#fa8c16' }}>Thời vụ</Text>
                                                <InputNumber value={tempConfig.wrongOrderFineSeasonal} onChange={v => setTempConfig({ ...tempConfig, wrongOrderFineSeasonal: v || 0 })} min={0} step={5000} formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={v => Number(v!.replace(/,/g, '')) as any} addonAfter="đ/đơn" style={{ width: '100%' }} size="small" />
                                            </div>
                                        </div>
                                    </div>

                                </div>
                            ),
                        },
                        {
                            key: 'employees',
                            disabled: true,
                            label: <span><TeamOutlined /> Nhân viên</span>,
                            children: (
                                <div style={{ marginTop: 4 }}>
                                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => { setEditingEmp(null); empForm.resetFields(); setEmpModalOpen(true); }}>
                                            Thêm nhân viên
                                        </Button>
                                    </div>
                                    <Table
                                        dataSource={employees}
                                        rowKey="id"
                                        pagination={false}
                                        size="small"
                                        scroll={{ x: 'max-content' }}
                                        columns={[
                                            { title: 'Tên', dataIndex: 'name', render: (n) => <Text strong style={{ fontSize: 13 }}>{n}</Text> },
                                            { title: 'Username', dataIndex: 'username', width: 120, render: (u) => <Tag color="blue" style={{ fontWeight: 700, fontFamily: 'monospace', fontSize: 11 }}>{u || '—'}</Tag> },
                                            { title: 'HĐ', dataIndex: 'type', width: 95, render: (t) => <Tag color={t === 'Official' ? 'blue' : 'green'} style={{ fontSize: 11 }}>{t === 'Official' ? 'Chính thức' : 'Thời vụ'}</Tag> },
                                            { title: 'Đơn giá', dataIndex: 'baseSalary', align: 'right' as const, width: 120, render: (v, r: Employee) => <Text style={{ fontSize: 12 }}>{fmt(v)}{r.isHourly ? '/h' : '/th'}</Text> },
                                            {
                                                title: 'Ngân hàng', key: 'bank', width: 140,
                                                render: (_: any, r: Employee) => r.bankId && r.bankAccount
                                                    ? <div style={{ fontSize: 11, lineHeight: 1.4 }}>
                                                        <Tag color="geekblue" style={{ fontSize: 10, fontWeight: 700 }}>{r.bankId}</Tag>
                                                        <span style={{ fontFamily: 'monospace', color: '#555' }}>{r.bankAccount}</span>
                                                    </div>
                                                    : <Text type="secondary" style={{ fontSize: 11 }}>Chưa có</Text>
                                            },
                                            {
                                                title: '', align: 'center' as const, width: 70,
                                                render: (_: any, record: Employee) => (
                                                    <Space size={4}>
                                                        <Button size="small" type="text" icon={<EditOutlined style={{ color: '#1890ff' }} />} onClick={() => { setEditingEmp(record); empForm.resetFields(); empForm.setFieldsValue({ ...record, username: record.username || '', bankId: record.bankId ?? null, bankAccount: record.bankAccount ?? null, bankAccountName: record.bankAccountName ?? null }); setEmpModalOpen(true); }} />
                                                        <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => { if (checkLocked()) return; setEmployees(prev => prev.filter(e => e.id !== record.id)); message.success('Đã xóa!'); }} />
                                                    </Space>
                                                )
                                            }
                                        ]}
                                    />
                                </div>
                            ),
                        },
                    ].filter(item => item.key !== 'employees')}
                />
            </Modal>

            <Modal
                title={packingAssignmentMode === 'change' ? 'Đổi mức hoa hồng đóng gói' : 'Gán hoa hồng đóng gói'}
                open={packingAssignmentOpen}
                onCancel={() => setPackingAssignmentOpen(false)}
                width={430}
                centered
                footer={[
                    <Button key="cancel" onClick={() => setPackingAssignmentOpen(false)}>Hủy</Button>,
                    <Button key="confirm" type="primary" loading={packingConfigSaving} onClick={() => assignPackingLevel(selectedPackingSkus, pendingPackingLevel)}>
                        Xác nhận {packingAssignmentMode === 'change' ? 'đổi' : 'gán'} {selectedPackingSkus.length} sản phẩm
                    </Button>,
                ]}
            >
                <Text type="secondary" style={{ display: 'block', marginBottom: 14 }}>Áp dụng mức mới cho {selectedPackingSkus.length} sản phẩm đã chọn. Đơn phát sinh trước thời điểm xác nhận vẫn giữ mức cũ.</Text>
                <Radio.Group value={pendingPackingLevel} onChange={event => setPendingPackingLevel(event.target.value)} style={{ width: '100%' }}>
                    <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        {getPackingLevelOptions(tempPackingCommission)
                            // Typed rates are offered through the "Tùy chỉnh" row below.
                            .filter(level => !isPackingCustomRateLevel(level.key))
                            .map(level => (
                            <Radio key={level.key} value={level.key} className="packing-level-option" style={{ border: `1px solid ${pendingPackingLevel === level.key ? '#8ad9ae' : '#e5e5e5'}`, color: level.key === 'easy' ? '#079447' : level.key === 'medium' ? '#d48806' : level.key === 'high' ? '#cf1322' : '#08979c' }}>
                                <span className="packing-level-option__row"><span className="packing-level-option__name"><span className="packing-level-option__dot" style={{ background: level.key === 'easy' ? '#16a05d' : level.key === 'medium' ? '#f0a000' : level.key === 'high' ? '#f04444' : '#13a8a8' }} />{level.label}</span><span>{level.rate.toLocaleString('vi-VN')}đ/{level.unit}</span></span>
                            </Radio>
                        ))}
                        <Radio value={PACKING_CUSTOM_RATE_CHOICE} className="packing-level-option" style={{ border: `1px solid ${pendingPackingLevel === PACKING_CUSTOM_RATE_CHOICE ? '#8ad9ae' : '#e5e5e5'}`, color: '#08979c' }}>
                            <span className="packing-level-option__row">
                                <span className="packing-level-option__name"><span className="packing-level-option__dot" style={{ background: '#13a8a8' }} />Tùy chỉnh</span>
                                <InputNumber
                                    size="small"
                                    min={1}
                                    step={10}
                                    precision={0}
                                    placeholder="Nhập số"
                                    value={pendingPackingCustomRate}
                                    onFocus={() => setPendingPackingLevel(PACKING_CUSTOM_RATE_CHOICE)}
                                    onChange={value => {
                                        setPendingPackingCustomRate(value === null ? null : Number(value));
                                        setPendingPackingLevel(PACKING_CUSTOM_RATE_CHOICE);
                                    }}
                                    onPressEnter={() => assignPackingLevel(selectedPackingSkus, PACKING_CUSTOM_RATE_CHOICE)}
                                    formatter={value => (value === undefined || value === null || String(value) === '' ? '' : Number(value).toLocaleString('vi-VN'))}
                                    parser={value => Number(String(value || '').replace(/\D/g, '')) || 0}
                                    addonAfter="đ/gói"
                                    style={{ width: 150 }}
                                />
                            </span>
                        </Radio>
                    </Space>
                </Radio.Group>
            </Modal>

            <Modal
                title={editingCustomPackingLevelKey ? 'Sửa mức hoa hồng riêng' : 'Tạo mức hoa hồng riêng'}
                open={customPackingLevelOpen}
                onCancel={() => { setCustomPackingLevelOpen(false); setEditingCustomPackingLevelKey(null); }}
                onOk={createCustomPackingLevel}
                confirmLoading={packingConfigSaving}
                okText={editingCustomPackingLevelKey ? 'Lưu thay đổi' : 'Tạo mức hoa hồng'}
                cancelText="Hủy"
                width={440}
                centered
                zIndex={1100}
            >
                <Space direction="vertical" size={14} style={{ width: '100%', marginTop: 8 }}>
                    <div>
                        <Text strong style={{ display: 'block', marginBottom: 6 }}>Tên mức hoa hồng</Text>
                        <Input value={customPackingLevelName} onChange={event => setCustomPackingLevelName(event.target.value)} placeholder="Ví dụ: Kiện riêng" maxLength={40} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10 }}>
                        <div>
                            <Text strong style={{ display: 'block', marginBottom: 6 }}>Đơn giá</Text>
                            <InputNumber min={0} step={10} value={customPackingLevelRate} onChange={value => setCustomPackingLevelRate(Number(value || 0))} addonAfter="đ" style={{ width: '100%' }} />
                        </div>
                        <div>
                            <Text strong style={{ display: 'block', marginBottom: 6 }}>Đơn vị</Text>
                            <Input value={customPackingLevelUnit} onChange={event => setCustomPackingLevelUnit(event.target.value)} placeholder="kiện" maxLength={20} />
                        </div>
                    </div>
                    <Text type="secondary" style={{ fontSize: 12 }}>Ví dụ: “Kiện riêng – 100đ/kiện”. Sau khi tạo, chọn sản phẩm cha và gán vào mức này.</Text>
                </Space>
            </Modal>

            {/* ===== MODAL: Thêm Thưởng Lẻ ===== */}
            <Modal
                title={<Space><GiftOutlined style={{ color: '#1890ff' }} /><span>{editingBonus ? 'Sửa khoản thưởng' : 'Thêm khoản thưởng'}</span></Space>}
                open={bonusModalOpen}
                onCancel={() => { setBonusModalOpen(false); setEditingBonus(null); bonusForm.resetFields(); }}
                onOk={handleAddBonus}
                okText={editingBonus ? "Lưu thay đổi" : "Thêm thưởng"}
                cancelText="Hủy"
                okButtonProps={{ icon: <PlusOutlined /> }}
                width={480}
            >
                <Form form={bonusForm} layout="vertical" style={{ marginTop: 16 }}>
                    <Form.Item name="empId" label="Nhân viên" rules={[{ required: true, message: 'Vui lòng chọn nhân viên' }]}>
                        <Select placeholder="Chọn nhân viên nhận thưởng" size="large">
                            {activeEmployeesForNewRecords.map(emp => (
                                <Select.Option key={emp.id} value={emp.id}>
                                    {emp.name} ({emp.type === 'Official' ? 'Chính thức' : 'Thời vụ'})
                                </Select.Option>
                            ))}
                        </Select>
                    </Form.Item>
                    <Form.Item name="bonusKind" label="Loại thưởng" initialValue="manual" rules={[{ required: true, message: 'Chọn loại thưởng' }]}>
                        <Select size="large">
                            <Select.Option value="manual">Thưởng lẻ</Select.Option>
                            <Select.Option value="overtime">Thưởng tăng ca</Select.Option>
                        </Select>
                    </Form.Item>
                    <Form.Item name="bonusDate" label="Ngày thưởng" rules={[{ required: true, message: 'Chọn ngày thưởng' }]}
                        extra="Khoản thưởng được tính vào lương của tháng chứa ngày này.">
                        <DatePicker
                            size="large"
                            style={{ width: '100%' }}
                            format="DD/MM/YYYY"
                            allowClear={false}
                            disabledDate={current => Boolean(current) && isDateInLockedPeriod(current)}
                        />
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate={(prev, cur) => prev.bonusKind !== cur.bonusKind}>
                        {({ getFieldValue }) => getFieldValue('bonusKind') === 'overtime' ? (
                            <>
                                <div style={{
                                    display: 'grid',
                                    gridTemplateColumns: '1fr 1fr',
                                    gap: 8,
                                    marginBottom: 12,
                                }}>
                                    <div style={{ padding: '10px 12px', borderRadius: 8, background: '#fff7e6', border: '1px solid #ffd591' }}>
                                        <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>Giờ đầu</Text>
                                        <Text strong style={{ color: '#d46b08' }}>{fmt(OVERTIME_FIRST_HOUR_RATE)}đ</Text>
                                    </div>
                                    <div style={{ padding: '10px 12px', borderRadius: 8, background: '#fff7e6', border: '1px solid #ffd591' }}>
                                        <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>Giờ tiếp theo</Text>
                                        <Text strong style={{ color: '#d46b08' }}>{fmt(OVERTIME_NEXT_HOUR_RATE)}đ/giờ</Text>
                                    </div>
                                </div>
                                <Row gutter={12}>
                                    <Col span={24}>
                                    <Form.Item name="overtimeHours" label="Số giờ tăng ca" rules={[{ required: true, message: 'Nhập số giờ' }]}>
                                        <InputNumber
                                            style={{ width: '100%' }}
                                            size="large"
                                            min={0.25}
                                            step={0.25}
                                            placeholder="VD: 2.5"
                                        />
                                    </Form.Item>
                                    </Col>
                                </Row>
                            </>
                        ) : null}
                    </Form.Item>
                    <Form.Item name="amount" label="Số tiền thưởng (VNĐ)" rules={[{ required: true, message: 'Nhập số tiền' }]}>
                        <InputNumber
                            style={{ width: '100%' }}
                            size="large"
                            min={1000}
                            step={10000}
                            disabled={bonusKind === 'overtime'}
                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                            parser={v => Number(v!.replace(/,/g, '')) as any}
                            placeholder={bonusKind === 'overtime' ? 'Tự tính theo giờ x đơn giá' : 'VD: 200,000'}
                        />
                    </Form.Item>
                    <Form.Item name="detail" label="Lý do thưởng" rules={[{ required: true, message: 'Nhập lý do' }]}>
                        <Input.TextArea rows={2} placeholder={bonusKind === 'overtime' ? 'VD: Tăng ca xử lý đơn gấp ngày 28/03' : 'VD: Hoàn thành KPI xuất sắc tháng 03'} />
                    </Form.Item>
                </Form>
            </Modal>

            {/* ===== MODAL: Thu/Chi Quỹ (2 modal dựa trên type) ===== */}
            <Modal
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{
                            width: 40, height: 40, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20,
                            background: fundModalType === 'in' ? '#f6ffed' : '#fff1f0',
                            border: `2px solid ${fundModalType === 'in' ? '#b7eb8f' : '#ffccc7'}`,
                        }}>
                            {fundModalType === 'in' ? '💰' : '💸'}
                        </div>
                        <div>
                            <div style={{ fontWeight: 800, fontSize: 16, color: fundModalType === 'in' ? '#00ab56' : '#ff4d4f' }}>
                                {fundModalType === 'in' ? 'THU VÀO Quỹ Nội Bộ' : 'CHI RA từ Quỹ Nội Bộ'}
                            </div>
                            <div style={{ fontSize: 12, color: '#8c8c8c', fontWeight: 400 }}>Ghi nhận giao dịch quỹ team</div>
                        </div>
                    </div>
                }
                open={!!fundModalType}
                onCancel={() => { setFundModalType(null); fundForm.resetFields(); }}
                onOk={handleAddFundTx}
                okText={fundModalType === 'in' ? '✅ Xác nhận Thu' : '✅ Xác nhận Chi'}
                cancelText="Hủy"
                okButtonProps={{
                    icon: <PlusOutlined />,
                    style: fundModalType === 'in'
                        ? { background: '#00ab56', borderColor: '#00ab56', fontWeight: 700 }
                        : { fontWeight: 700 },
                    danger: fundModalType === 'out',
                }}
                width={480}
            >
                {/* Banner nhắc loại giao dịch */}
                <div style={{
                    padding: '12px 16px', borderRadius: 8, marginBottom: 16,
                    background: fundModalType === 'in' ? '#f6ffed' : '#fff1f0',
                    border: `1px solid ${fundModalType === 'in' ? '#b7eb8f' : '#ffccc7'}`,
                    color: fundModalType === 'in' ? '#00ab56' : '#ff4d4f',
                    fontWeight: 600, fontSize: 13, textAlign: 'center',
                }}>
                    {fundModalType === 'in'
                        ? '📥 Bạn đang ghi nhận khoản THU VÀO quỹ'
                        : '📤 Bạn đang ghi nhận khoản CHI RA từ quỹ'}
                </div>
                <Form form={fundForm} layout="vertical">
                    <Form.Item name="note" label="Nội dung" rules={[{ required: true, message: 'Nhập nội dung giao dịch' }]}>
                        <Input size="large" placeholder={fundModalType === 'in' ? 'VD: Đóng quỹ tháng 3 (Team)' : 'VD: Mua nước uống cho team'} />
                    </Form.Item>
                    <Form.Item name="amount" label="Số tiền (VNĐ)" rules={[{ required: true, message: 'Nhập số tiền' }]}>
                        <InputNumber
                            style={{ width: '100%' }}
                            size="large"
                            min={1000}
                            step={10000}
                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                            parser={v => Number(v!.replace(/,/g, '')) as any}
                            placeholder="VD: 120,000"
                        />
                    </Form.Item>
                    <Form.Item name="person" label="Người thực hiện" rules={[{ required: true }]}>
                        <Input size="large" readOnly style={{ background: '#f5f5f5', cursor: 'default', color: '#595959', fontWeight: 600 }} />
                    </Form.Item>
                </Form>
            </Modal>

            {/* ===== MODAL: Thêm Phạt Thủ Công ===== */}
            <Modal
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{
                            width: 40, height: 40, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20,
                            background: '#fff1f0', border: '2px solid #ffccc7',
                        }}>
                            ⚠️
                        </div>
                        <div>
                            <div style={{ fontWeight: 800, fontSize: 16, color: '#ff4d4f' }}>{editingFine ? 'Sửa khoản phạt' : 'Thêm Phạt Thủ Công'}</div>
                            <div style={{ fontSize: 12, color: '#8c8c8c', fontWeight: 400 }}>{editingFine ? 'Cập nhật khoản phạt đang ghi nhận trong bảng công' : 'Ghi nhận khoản phạt ngoài hệ thống tự động'}</div>
                        </div>
                    </div>
                }
                open={fineModalOpen}
                onCancel={() => {
                    if (fineSubmitLockRef.current) return;
                    setFineModalOpen(false);
                    setFineTypeDropdownOpen(false);
                    setEditingFine(null);
                    fineForm.resetFields();
                }}
                onOk={handleAddFine}
                okText={editingFine ? 'Lưu thay đổi' : 'Xác nhận phạt'}
                cancelText="Hủy"
                okButtonProps={{ icon: <PlusOutlined />, danger: true, loading: fineSubmitting, disabled: fineSubmitting, style: { fontWeight: 700 } }}
                cancelButtonProps={{ disabled: fineSubmitting }}
                closable={!fineSubmitting}
                maskClosable={!fineSubmitting}
                keyboard={!fineSubmitting}
                width={520}
            >
                <Form form={fineForm} layout="vertical">
                    <Form.Item noStyle shouldUpdate={(p, c) => p.date !== c.date}>
                        {({ getFieldValue }) => {
                            const d = getFieldValue('date');
                            const monthLabel = d ? d.format('MM/YYYY') : '...';
                            return (
                                <div style={{
                                    padding: '10px 14px', borderRadius: 8, marginBottom: 16, marginTop: 8,
                                    background: '#fff1f0', border: '1px solid #ffccc7',
                                    color: '#cf1322', fontWeight: 600, fontSize: 12, textAlign: 'center',
                                }}>
                                    ⚠️ Khoản phạt này sẽ được khấu trừ vào lương tháng <b>{monthLabel}</b>
                                </div>
                            );
                        }}
                    </Form.Item>
                    <Form.Item name="date" label="Ngày vi phạm" rules={[{ required: true, message: 'Chọn ngày vi phạm' }]}>
                        <DatePicker
                            style={{ width: '100%' }}
                            size="large"
                            format="DD/MM/YYYY"
                            placeholder="Chọn ngày vi phạm"
                        />
                    </Form.Item>
                    <Form.Item name="empId" label="Nhân viên bị phạt" rules={[{ required: true, message: 'Vui lòng chọn nhân viên' }]}>
                        <Select
                            placeholder={editingFine ? 'Chọn nhân viên' : 'Chọn một hoặc nhiều nhân viên'}
                            size="large"
                            mode={editingFine ? undefined : 'multiple'}
                            allowClear={!editingFine}
                            showSearch
                            optionFilterProp="children"
                        >
                            {activeEmployeesForNewRecords.map(emp => (
                                <Select.Option key={emp.id} value={emp.id}>
                                    {`${emp.name} (${emp.type === 'Official' ? 'Chính thức' : 'Thời vụ'})`}
                                </Select.Option>
                            ))}
                        </Select>
                    </Form.Item>
                    <Form.Item name="type" label="Loại lỗi vi phạm" rules={[{ required: true, message: 'Chọn hoặc nhập loại lỗi' }]}>
                        <Select
                            placeholder="Chọn loại lỗi"
                            size="large"
                            mode="tags"
                            maxCount={1}
                            open={fineTypeDropdownOpen}
                            onDropdownVisibleChange={setFineTypeDropdownOpen}
                            onSelect={() => setFineTypeDropdownOpen(false)}
                        >
                            <Select.Option value="Đi muộn">Đi muộn</Select.Option>
                            <Select.Option value="Đóng gói sai">Đóng gói sai</Select.Option>
                            <Select.Option value="Vi phạm nội quy">Vi phạm nội quy</Select.Option>
                            <Select.Option value="Hàng hư hỏng">Hàng hư hỏng</Select.Option>
                            <Select.Option value="Mất đồ / Thất thoát">Mất đồ / Thất thoát</Select.Option>
                            <Select.Option value="Khác">Khác</Select.Option>
                        </Select>
                    </Form.Item>
                    <Form.Item name="amount" label="Số tiền phạt (VNĐ)" rules={[{ required: true, message: 'Nhập số tiền phạt' }]}>
                        <InputNumber
                            style={{ width: '100%' }}
                            size="large"
                            min={1000}
                            step={5000}
                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                            parser={v => Number(v!.replace(/,/g, '')) as any}
                            placeholder="VD: 30,000"
                        />
                    </Form.Item>
                    <Form.Item name="detail" label="Mô tả chi tiết" rules={[{ required: true, message: 'Nhập mô tả chi tiết vi phạm' }]}>
                        <Input.TextArea rows={2} placeholder="VD: Sáng 28/03 — Muộn 25 phút, không có lý do" />
                    </Form.Item>
                </Form>
            </Modal>

            {/* ===== MODAL: Quản lý Nhân sự ===== */}
            <Modal
                title={editingEmp ? "✏️ Sửa Nhân Sự" : "➕ Thêm Nhân Sự"}
                open={empModalOpen}
                onCancel={() => setEmpModalOpen(false)}
                onOk={handleSaveEmp}
                okText="Lưu Nhân Sự" cancelText="Hủy"
                destroyOnHidden
            >
                <Form form={empForm} layout="vertical">
                    <Row gutter={16}>
                        <Col span={14}>
                            <Form.Item name="name" label="Họ và tên" rules={[{ required: true, message: 'Nhập tên nhân viên' }]}>
                                <Input size="large" placeholder="VD: Nguyễn Văn A" />
                            </Form.Item>
                        </Col>
                        <Col span={10}>
                            <Form.Item name="username" label="Username (hệ thống)" rules={[{ required: true, message: 'Chọn hoặc nhập username' }]}>
                                <Select
                                    size="large"
                                    showSearch
                                    placeholder="Chọn username"
                                    style={{ fontFamily: 'monospace' }}
                                    optionFilterProp="children"
                                    notFoundContent="Không tìm thấy"
                                >
                                    {systemUsernames.map(u => (
                                        <Select.Option key={u} value={u}>
                                            <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{u}</span>
                                        </Select.Option>
                                    ))}
                                </Select>
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="type" label="Loại hợp đồng/ca" rules={[{ required: true }]}>
                                <Select size="large">
                                    <Select.Option value="Official">Chính thức (tháng)</Select.Option>
                                    <Select.Option value="Seasonal">Thời vụ (theo giờ)</Select.Option>
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item noStyle shouldUpdate={(prev, cur) => prev.type !== cur.type}>
                                {({ getFieldValue }) => (
                                    <Form.Item name="baseSalary" label={getFieldValue('type') === 'Seasonal' ? 'Đơn giá / giờ' : 'Lương / tháng'} rules={[{ required: true }]}>
                                        <InputNumber size="large" style={{ width: '100%' }} min={0} step={1000}
                                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                            parser={v => Number(v!.replace(/,/g, '')) as any}
                                        />
                                    </Form.Item>
                                )}
                            </Form.Item>
                        </Col>
                    </Row>
                    <Divider style={{ margin: '8px 0 12px' }}><Text type="secondary" style={{ fontSize: 11 }}>Tài khoản ngân hàng (QR chuyển lương)</Text></Divider>
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="bankId" label="Ngân hàng">
                                <Select size="large" placeholder="Chọn ngân hàng" allowClear showSearch optionFilterProp="label">
                                    {VIET_QR_BANKS.map(b => (
                                        <Select.Option key={b.value} value={b.value} label={b.label}>{b.label}</Select.Option>
                                    ))}
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="bankAccount" label="Số tài khoản">
                                <Input size="large" placeholder="VD: 1234567890" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row>
                        <Col span={24}>
                            <Form.Item name="bankAccountName" label="Tên chủ tài khoản">
                                <Input size="large" placeholder="VD: NGUYEN VAN A" style={{ textTransform: 'uppercase' }} />
                            </Form.Item>
                        </Col>
                    </Row>
                </Form>
            </Modal>

            {/* ===== MODAL: Bulk Send Gmail Progress ===== */}
            {bulkSendProgress && (
                <Modal
                    title={<Space><SendOutlined style={{ color: '#1677ff' }} /><span>Gửi Gmail hàng loạt</span></Space>}
                    open={true}
                    closable={!bulkSendProgress.running}
                    maskClosable={false}
                    onCancel={() => setBulkSendProgress(null)}
                    footer={bulkSendProgress.running ? null : (
                        <Button type="primary" onClick={() => setBulkSendProgress(null)}>Đóng</Button>
                    )}
                    width={480}
                >
                    {bulkSendProgress.running ? (
                        <div style={{ textAlign: 'center', padding: '24px 0' }}>
                            <Spin size="large" />
                            <div style={{ marginTop: 16, fontSize: 15, fontWeight: 600 }}>
                                Đang gửi {bulkSendProgress.current}/{bulkSendProgress.total}
                            </div>
                            <div style={{ marginTop: 8, color: '#888', fontSize: 13 }}>{bulkSendProgress.currentName}</div>
                        </div>
                    ) : (
                        <div>
                            <div style={{ marginBottom: 16, textAlign: 'center' }}>
                                <Text style={{ fontSize: 15 }}>
                                    Gmail đã tiếp nhận:{' '}
                                    <strong style={{ color: '#52c41a' }}>{bulkSendProgress.results.filter(r => r.success).length}</strong> thư,{' '}
                                    <strong style={{ color: '#ff4d4f' }}>{bulkSendProgress.results.filter(r => !r.success).length}</strong> thất bại
                                </Text>
                                <div style={{ marginTop: 6, color: '#8c8c8c', fontSize: 12 }}>
                                    Thư bị máy chủ người nhận trả lại sẽ xuất hiện sau trong hộp thư Gmail và không thể xác nhận chỉ bằng quyền gửi.
                                </div>
                            </div>
                            <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                                {bulkSendProgress.results.map((r, idx) => (
                                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                                        {r.success
                                            ? <CheckCircleOutlined style={{ color: '#52c41a' }} />
                                            : <MinusCircleOutlined style={{ color: '#ff4d4f' }} />
                                        }
                                        <span style={{ flex: 1 }}>{r.name}</span>
                                        {!r.success && <Text type="danger" style={{ fontSize: 12 }}>{r.error}</Text>}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </Modal>
            )}
        </div>
    );
}
