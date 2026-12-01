import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Dropdown,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal as AntModal,
  Popover,
  QRCode,
  Radio,
  Segmented,
  Select,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import {
  ArrowLeftOutlined,
  EnvironmentOutlined,
  PlusOutlined,
  TagsOutlined,
  InboxOutlined,
  AppstoreOutlined,
  CheckCircleOutlined,
  SwapOutlined,
  EyeOutlined,
  InfoCircleOutlined,
  SearchOutlined,
  UnlockOutlined,
  LockOutlined,
  RightOutlined,
  QrcodeOutlined,
  PrinterOutlined,
  CompassOutlined,
  DeleteOutlined,
  HistoryOutlined,
  ExclamationCircleFilled,
  MoreOutlined,
  UploadOutlined,
  TagOutlined,
  DownOutlined,
  ScissorOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import { Warehouse2DMap } from "../components/Warehouse2DMap";
import Modal from "../components/HandlingUnitModal";
import HandlingUnitPrintLabel from "../components/HandlingUnitPrintLabel";
import { buildHandlingUnitSequenceMap, prepareHandlingUnitPrintUnits } from "../lib/handlingUnitPrintNumbers";
import { packedStockForSku, summarizeHandlingUnitAllocation, summarizePackedInventory, suggestHandlingUnitAllocation, looseRemainderForAllocation } from "../lib/handlingUnitAllocation";
import HandlingUnitPackedStock from "../components/HandlingUnitPackedStock";
import HandlingUnitShiftChecklist, { ShiftFamilySearch } from "../components/HandlingUnitShiftChecklist";
import HandlingUnitShiftHistory from "../components/HandlingUnitShiftHistory";
import { shiftChecksOnDay } from "../lib/handlingUnitShiftHistory";
import HandlingUnitShiftScopeModal, { type ShiftCheckThreshold } from "../components/HandlingUnitShiftScopeModal";
import { identifyShiftCandidates, scopeShiftCandidates, type ShiftIdentity } from "../lib/handlingUnitShiftScope";
import HandlingUnitUnifiedHistory from "../components/HandlingUnitUnifiedHistory";
import { useAuth } from "../contexts/AuthContext";
import { isDedicatedReceivingOperator } from "../lib/permissions";
import { canCreatePackagePacking } from "../lib/packagePackingPermissions";
import { canRecheckHandlingUnit } from "../lib/handlingUnitCheck";
import PrepackManagement from "./PrepackManagement";
import PrepackPlanView from "../components/PrepackPlanView";
import PackedComboHistory from "../components/PackedComboHistory";
import ShiftCheckHistory from "../components/ShiftCheckHistory";
import ShiftComboCheckRows from "../components/ShiftComboCheckRows";
import { usePackedComboCheck } from "../lib/hooks/usePackedComboCheck";
import { COUNT_SHORTAGE_REASONS } from "../lib/packedComboCheck";
import type { PackedComboChecklist, PackingLot } from "../types/packagePacking";
import { compareHandlingUnitPickOrder } from "../../electron/handling-unit-pick-order.mjs";
import sealedSackImage from "../assets/warehouse-sack-sealed.webp";
import openedSackImage from "../assets/warehouse-sack-opened.webp";
import plainCartonImage from "../assets/plain-kraft-carton.webp";
import maskPouchImage from "../assets/unbranded-mask-pouch.webp";
import "./HandlingUnits.css";

type CatalogItem = {
  productId?: number;
  purchaseOrderId?: number;
  purchaseItemId?: number;
  sku: string;
  productGroup: string;
  variantName: string;
  color?: string;
  factory?: string;
  unitName: string;
  stock: number;
  cost?: number;
};
type UnitRow = {
  id: string;
  sequenceNumber?: number;
  sequenceCycle?: number;
  productId?: number;
  purchaseOrderId?: number;
  purchaseItemId?: number;
  productGroup?: string;
  variantName?: string;
  color?: string;
  factory?: string;
  receiptCode?: string;
  skuName: string;
  packageType: string;
  packageLabel?: string;
  unitName: string;
  status: string;
  location?: { zone?: string; rack?: string };
  initialPcs: number;
  currentPcs: number;
  conversionFactor?: number;
  note?: string;
  createdAt?: string;
  updatedAt?: string;
  hasWithdrawalHistory?: boolean;
  returnReference?: string;
  qrPayload?: string;
  parentUnitCode?: string;
  childUnits?: Array<{ code: string; quantity: number }>;
};
type QuickScanLine = {
  id: string;
  qrCode: string;
  source?: "QR" | "MANUAL";
  sku: string;
  productName: string;
  loads: number;
  conversionFactor: number;
  packagingName: string;
  baseUnit: string;
  supplierName: string;
  supplierId?: number | null;
  location?: { zone?: string; rack?: string };
};
type QuickReceiptRow = QuickScanLine & { quantity: number };
type LocationItem = {
  id: number;
  code: string;
  name: string;
  type: string;
  description?: string;
  isActive: boolean;
};
type Workspace = {
  packedInventory: PackingLot[];
  hiddenSkus: string[];
  catalog: CatalogItem[];
  register: UnitRow[];
  packagingSpecs: any[];
  qrLabels: any[];
  suppliers: Array<{ id: number; code?: string; name: string }>;
  locations: LocationItem[];
  recentTransactions: any[];
  shiftCheckPolicy?: {
    date: string;
    effectiveDate: string;
    fineAmount: number;
    assignedTo: string;
    nextAssignedTo: string;
    deadline: string;
    checkOpensAt?: string;
    currentShift?: "midday" | "evening";
    shiftLabel?: string;
    deadlines?: Record<string, string>;
    todayRemaining: number;
    outstanding: Array<{ code: string; requiredAt: string; date: string; requiresPhysicalCheck?: boolean }>;
    trackedCodes: string[];
    checkProductIds?: number[] | null;
    checkShiftMode?: "morning" | "afternoon" | "both";
    checkScopeUpdatedBy?: string;
    checkScopeUpdatedAt?: string;
    checkThresholds?: Record<string, ShiftCheckThreshold>;
    checkThresholdMin?: number;
    exemptCodes?: string[];
    scopeEditors?: string[];
  };
};
type ShiftCheckCandidate = ShiftIdentity & {
  packed?: boolean;
  unit: UnitRow;
  withdrawnQuantity: number;
  withdrawalCount: number;
  lastWithdrawalAt: number;
};
type ShiftCheckDraft = {
  actualQuantity: number | null;
  reason: string;
  note: string;
};

const ALLOCATION_ZONE_CODE_BY_MAP_KEY: Record<string, string> = {
  TOP_1: "A1",
  TOP_2: "A2",
  TOP_3: "A3",
  TOP_4: "A4",
  CENTER: "CENTER",
  PACKING: "Đóng gói",
  OFFICE: "OFFICE",
};

function AllocationZonePicker({
  value,
  onChange,
  units,
}: {
  value?: string;
  onChange?: (value: string) => void;
  units: UnitRow[];
}) {
  return (
    <div className="hu-allocation-zone-picker">
      <Warehouse2DMap
        units={units}
        selectedZoneCode={value}
        selectionMode
        compact
        onSelectZone={(zoneKey) =>
          onChange?.(ALLOCATION_ZONE_CODE_BY_MAP_KEY[zoneKey] || zoneKey)
        }
      />
    </div>
  );
}

export function QrZonePicker({
  id,
  value,
  onChange,
  units,
  locations,
}: {
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
  units: UnitRow[];
  locations: LocationItem[];
}) {
  const [open, setOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(value);
  const activeLocations = locations.filter((location) => location.isActive);
  const selectedLocation = activeLocations.find((location) => location.code === value);
  const draftLocation = activeLocations.find((location) => location.code === draftValue);

  useEffect(() => {
    if (!open) setDraftValue(value);
  }, [open, value]);

  const selectMapZone = (zoneKey: string) => {
    setDraftValue(ALLOCATION_ZONE_CODE_BY_MAP_KEY[zoneKey] || zoneKey);
  };

  return (
    <>
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`hu-qr-zone-trigger ${value ? "is-filled" : ""}`}
        onClick={() => {
          setDraftValue(value);
          setOpen(true);
        }}
      >
        <EnvironmentOutlined className="hu-qr-zone-trigger-icon" />
        <span className="hu-qr-zone-trigger-copy">
          <small>Khu vực lưu kho</small>
          <b>{selectedLocation ? `${selectedLocation.code} · ${selectedLocation.name}` : value ? `${value} · Chọn lại khu vực` : "Chọn khu vực trên sơ đồ"}</b>
        </span>
        <RightOutlined className="hu-qr-zone-trigger-arrow" />
      </button>
      <Modal
        open={open}
        centered
        destroyOnHidden
        width={1120}
        className="hu-qr-zone-modal"
        title={
          <div className="hu-qr-zone-modal-title">
            <EnvironmentOutlined />
            <div>
              <b>Chọn khu vực lưu kho</b>
              <small>Click trực tiếp vào khu vực trên bản đồ để gán vị trí cho tem QR.</small>
            </div>
          </div>
        }
        onCancel={() => setOpen(false)}
        footer={
          <Flex justify="space-between" align="center">
            <Typography.Text type="secondary">
              Đang chọn: <b>{draftLocation ? `${draftLocation.code} · ${draftLocation.name}` : draftValue ? "Khu vực không hoạt động — vui lòng chọn lại" : "Chưa chọn khu vực"}</b>
            </Typography.Text>
            <Flex gap={8}>
              <Button onClick={() => setOpen(false)}>Hủy</Button>
              <Button
                type="primary"
                disabled={!draftLocation}
                onClick={() => {
                  if (!draftLocation) return;
                  onChange?.(draftLocation.code);
                  setOpen(false);
                }}
              >
                Dùng khu vực này
              </Button>
            </Flex>
          </Flex>
        }
      >
        <div className="hu-qr-zone-modal-grid">
          <section className="hu-qr-zone-map-panel">
            <Warehouse2DMap
              units={units}
              selectedZoneCode={draftValue}
              selectionMode
              onSelectZone={selectMapZone}
            />
          </section>
          <aside className="hu-qr-zone-list-panel">
            <div className="hu-qr-zone-list-heading">
              <b>Khu vực đang hoạt động</b>
              <small>Chọn nhanh nếu khu vực chưa có trên sơ đồ.</small>
            </div>
            <div className="hu-qr-zone-list">
              {activeLocations.map((location) => (
                <button
                  type="button"
                  key={location.code}
                  className={`hu-qr-zone-list-item ${draftValue === location.code ? "is-selected" : ""}`}
                  onClick={() => setDraftValue(location.code)}
                >
                  <span className="hu-qr-zone-list-code">{location.code}</span>
                  <span className="hu-qr-zone-list-copy">
                    <b>{location.name}</b>
                    <small>{locationTypeMeta(location.type).label}</small>
                  </span>
                  {draftValue === location.code && <CheckCircleOutlined />}
                </button>
              ))}
            </div>
          </aside>
        </div>
      </Modal>
    </>
  );
}

const fmt = (value: number) =>
  Math.max(0, Number(value || 0)).toLocaleString("vi-VN");
const fmtSigned = (value: number) => {
  const amount = Number(value || 0);
  return `${amount > 0 ? "+" : ""}${amount.toLocaleString("vi-VN")}`;
};

const locationTypeMeta = (type?: string) => {
  switch (type) {
    case "STORAGE":
      return { label: "Lưu trữ chính", color: "blue" };
    case "LOOSE":
      return { label: "Hàng lẻ / Soạn hàng", color: "orange" };
    case "PACKING":
      return { label: "Đóng gói & Xuất", color: "green" };
    case "QUARANTINE":
      return { label: "Kiểm định / Chờ xử lý", color: "red" };
    default:
      return { label: "Khu vực kho", color: "default" };
  }
};
const imageFor = (unit?: UnitRow) => {
  const type = String(unit?.packageType || "").toLocaleLowerCase("vi-VN");
  if (type.includes("tải"))
    return unit?.status === "Đang sử dụng" ? openedSackImage : sealedSackImage;
  if (type.includes("thùng") || type.includes("carton"))
    return plainCartonImage;
  return maskPouchImage;
};
const locationFor = (unit: UnitRow) =>
  [unit.location?.zone, unit.location?.rack].filter(Boolean).join(" · ") ||
  "Chưa phân khu";
const isWithdrawalTransaction = (item: any) =>
  /^(rút hàng|lấy hàng|chuyển đóng gói sẵn|chuyển khu đóng gói|chuyển hàng lẻ|chuyển chờ xuất kho|chuyển khu kiểm hàng)/i.test(String(item?.type || ""));
const statusFor = (status: string) =>
  status === "Nguyên niêm phong" ? (
    <Tag color="green">Đã niêm phong</Tag>
  ) : status === "Đang sử dụng" ? (
    <Tag color="orange">Đang mở</Tag>
  ) : status === "Chờ kiểm" ? (
    <Tag className="hu-pending-status-tag" icon={<ExclamationCircleFilled />}>
      Chờ kiểm
    </Tag>
  ) : status === "Đã tách" ? (
    <Tag color="blue" icon={<ScissorOutlined />}>
      Đã tách
    </Tag>
  ) : (
    <Tag>Đã hết hàng</Tag>
  );

const getPackageCategory = (packageType?: string): "TAI" | "THUNG" | "LE" => {
  const t = (packageType || "").toLowerCase();
  if (t.includes("tải") || t.includes("sack")) return "TAI";
  if (t.includes("thùng") || t.includes("carton") || t.includes("box"))
    return "THUNG";
  return "LE";
};

const normalizeUnitName = (value?: string) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim()
    .toLocaleLowerCase("vi-VN");

// Packages above the 500 limit predate it and were physically capped at 300.
const capacityForUnit = (unit: Pick<UnitRow, "initialPcs" | "conversionFactor">) => {
  const quantity = Math.max(0, Number(unit.initialPcs || unit.conversionFactor || 0));
  return quantity > 500 ? 300 : quantity;
};

const packagingMethodForSpec = (spec?: any): "TAI" | "THUNG" | "LE" =>
  getPackageCategory(spec?.name) === "THUNG"
    ? "THUNG"
    : getPackageCategory(spec?.name) === "TAI"
      ? "TAI"
      : "LE";

const latestPackagingSpec = (specs: any[], sku?: string, method?: string) => {
  const candidates = (Array.isArray(specs) ? specs : [])
    .filter((spec) => spec?.sku === sku && spec?.status !== "retired")
    .filter((spec) => !method || packagingMethodForSpec(spec) === method)
    .sort((left, right) =>
      String(right?.lastUsedAt || right?.createdAt || right?.id || "").localeCompare(
        String(left?.lastUsedAt || left?.createdAt || left?.id || ""),
      ),
    );
  return candidates[0];
};

const getPendingCheckConflict = (
  targetUnit: UnitRow,
  allUnits: UnitRow[],
): UnitRow | null =>
  allUnits.find(
    (unit) =>
      unit.id?.toUpperCase() !== targetUnit.id?.toUpperCase() &&
      unit.skuName?.toUpperCase() === targetUnit.skuName?.toUpperCase() &&
      (unit.status === "Chờ kiểm" || unit.status === "pending_check"),
  ) || null;

const pendingCheckBlockText = (unit: UnitRow, conflict: UnitRow, action: string) =>
  `Không thể ${action}. SKU [${unit.skuName}] đang có kiện [${conflict.id}] chờ kiểm thực tế (tồn theo sổ: ${conflict.currentPcs} ${conflict.unitName}). Vui lòng vào tab Chờ kiểm, nhập số lượng thực tế và chốt kiện này trước.`;

const getConflictingOpenedUnit = (
  targetUnit: UnitRow,
  allUnits: UnitRow[],
): UnitRow | null => {
  const cat = getPackageCategory(targetUnit.packageType);
  const sameSku = (u: UnitRow) =>
    u.id?.toUpperCase() !== targetUnit.id?.toUpperCase() &&
    u.skuName?.toUpperCase() === targetUnit.skuName?.toUpperCase();

  // Kiện đã về 0/chờ kiểm luôn khóa kiện mới cùng SKU, kể cả khác dạng bao bì.
  const pendingCheck = getPendingCheckConflict(targetUnit, allUnits);
  if (pendingCheck) return pendingCheck;

  // Riêng với hàng lẻ: không áp dụng quy tắc chỉ một kiện đang mở.
  if (cat === "LE") return null;

  return (
    allUnits.find((u) => {
      if (!sameSku(u) || u.status !== "Đang sử dụng") return false;
      return getPackageCategory(u.packageType) === cat;
    }) || null
  );
};

const getColorDot = (colorName?: string, sku?: string) => {
  const text = `${colorName || ""} ${sku || ""}`.toLowerCase();
  if (text.includes("đen") || text.includes("den") || text.includes("black")) {
    return { dot: "#18181b", border: "#18181b", label: "Đen" };
  }
  if (text.includes("hồng") || text.includes("hong") || text.includes("pink")) {
    return { dot: "#f43f5e", border: "#f43f5e", label: "Hồng" };
  }
  if (text.includes("xanh") || text.includes("blue")) {
    return { dot: "#0284c7", border: "#0284c7", label: "Xanh" };
  }
  if (text.includes("xám") || text.includes("xam") || text.includes("gray")) {
    return { dot: "#64748b", border: "#64748b", label: "Xám" };
  }
  return { dot: "#ffffff", border: "#cbd5e1", label: "Trắng" };
};

const normalizeSearch = (text: string) =>
  (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .trim();
const isReturnHandlingUnit = (unit?: UnitRow | null) =>
  normalizeSearch(unit?.packageType || "").includes("hang hoan");

const buildSplitQuantities = (total: number, targetSize: number) => {
  const normalizedTotal = Math.floor(Number(total || 0));
  const normalizedTarget = Math.floor(Number(targetSize || 0));
  if (
    normalizedTotal <= 1 ||
    normalizedTarget <= 0 ||
    normalizedTarget >= normalizedTotal
  ) {
    return [];
  }
  const fullUnits = Math.floor(normalizedTotal / normalizedTarget);
  const remainder = normalizedTotal % normalizedTarget;
  return [
    ...Array.from({ length: fullUnits }, () => normalizedTarget),
    ...(remainder > 0 ? [remainder] : []),
  ];
};

const localDayKey = (value: string | number | Date) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
};

const isCompletedCheckTransaction = (item: any) =>
  /kiểm cuối ca|kiểm khớp - chốt hết kiện|kiểm lệch - cập nhật tồn thực tế/i.test(
    String(item?.type || ""),
  );

const SHIFT_CHECK_REASONS: string[] = [...COUNT_SHORTAGE_REASONS];

// Product groups come from the catalog with this generic category prefix.
// Keep it in the stored data, but omit it from the SKU browser label.
const displayProductGroup = (name: string) =>
  name.replace(/^\s*khẩu\s*trang\s*/i, "").trim() || name;

const workspaceLayoutDefaults: Workspace = {
  packedInventory: [],
  hiddenSkus: [],
  catalog: [
    {
      sku: "1-5DUNI-TRANG",
      productGroup: "Khẩu trang 5D UNICARE",
      variantName: "Khẩu trang 5D UNICARE - Trắng",
      color: "Trắng",
      unitName: "Gói",
      stock: 3690,
    },
    {
      sku: "1-5DUNI-DEN",
      productGroup: "Khẩu trang 5D UNICARE",
      variantName: "Khẩu trang 5D UNICARE - Đen",
      color: "Đen",
      unitName: "Gói",
      stock: 3255,
    },
    {
      sku: "1-5DUNI-HONG",
      productGroup: "Khẩu trang 5D UNICARE",
      variantName: "Khẩu trang 5D UNICARE - Hồng",
      color: "Hồng",
      unitName: "Gói",
      stock: 1200,
    },
    {
      sku: "1-UPF-DEN",
      productGroup: "Khẩu trang UNICARE UPF UV",
      variantName: "Khẩu trang UNICARE UPF UV - Đen",
      color: "Đen",
      unitName: "Gói",
      stock: 500,
    },
    {
      sku: "1-5DTP-TRANG",
      productGroup: "Khẩu trang 5D Thịnh Phát",
      variantName: "Khẩu trang 5D Thịnh Phát - Trắng",
      color: "Trắng",
      unitName: "Gói",
      stock: 2400,
    },
    {
      sku: "1-AMI-XANH",
      productGroup: "Khẩu trang AMI Y Tế",
      variantName: "Khẩu trang AMI 4 Lớp - Xanh",
      color: "Xanh",
      unitName: "Hộp",
      stock: 850,
    },
    {
      sku: "1-N95-DUYNGOC",
      productGroup: "Khẩu trang N95 Duy Ngọc",
      variantName: "Khẩu trang N95 Duy Ngọc - Có van",
      color: "Trắng",
      unitName: "Cái",
      stock: 420,
    },
  ],
  register: [
    {
      id: "KN-5DTR-01",
      receiptCode: "PNK-240816-01",
      skuName: "1-5DUNI-TRANG",
      packageType: "Tải dứa",
      packageLabel: "Tải dứa · 1.200 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A1", rack: "Kệ 01" },
      initialPcs: 1200,
      currentPcs: 1200,
      note: "Kiện nguyên nhập theo phiếu PNK-240816-01",
    },
    {
      id: "KN-5DTR-02",
      receiptCode: "PNK-240816-01",
      skuName: "1-5DUNI-TRANG",
      packageType: "Tải dứa",
      packageLabel: "Tải dứa · 1.200 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A1", rack: "Kệ 01" },
      initialPcs: 1200,
      currentPcs: 1200,
      note: "Kiện nguyên nhập theo phiếu PNK-240816-01",
    },
    {
      id: "KN-5DTR-03",
      receiptCode: "PNK-240816-01",
      skuName: "1-5DUNI-TRANG",
      packageType: "Tải dứa",
      packageLabel: "Tải dứa · 1.200 Gói",
      unitName: "Gói",
      status: "Đang sử dụng",
      location: { zone: "A1", rack: "Kệ 02" },
      initialPcs: 1200,
      currentPcs: 610,
      note: "Đang mở để xuất lẻ",
    },
    {
      id: "KN-5DTR-04",
      receiptCode: "PNK-240816-02",
      skuName: "1-5DUNI-TRANG",
      packageType: "Thùng carton",
      packageLabel: "Thùng carton · 250 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A1", rack: "Kệ 04" },
      initialPcs: 250,
      currentPcs: 250,
      note: "Kiện nguyên nhập theo phiếu PNK-240816-02",
    },
    {
      id: "KN-5DTR-05",
      receiptCode: "PNK-240816-02",
      skuName: "1-5DUNI-TRANG",
      packageType: "Túi lẻ",
      packageLabel: "Hàng túi rời · 300 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A1", rack: "Kệ 05" },
      initialPcs: 300,
      currentPcs: 300,
      note: "Hàng lẻ tách kiện chờ xuất",
    },
    {
      id: "KN-5DDEN-01",
      receiptCode: "PNK-240816-03",
      skuName: "1-5DUNI-DEN",
      packageType: "Thùng carton",
      packageLabel: "Thùng carton · 50 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A2", rack: "Kệ 02" },
      initialPcs: 50,
      currentPcs: 50,
      note: "Kiện nguyên nhập theo phiếu PNK-240816-03",
    },
    {
      id: "KN-5DHG-01",
      receiptCode: "PNK-240816-05",
      skuName: "1-5DUNI-HONG",
      packageType: "Tải dứa",
      packageLabel: "Tải dứa · 1.200 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A2", rack: "Kệ 03" },
      initialPcs: 1200,
      currentPcs: 1200,
      note: "Kiện nguyên nhập theo phiếu PNK-240816-05",
    },
    {
      id: "KN-UPFDEN-01",
      receiptCode: "PNK-240816-04",
      skuName: "1-UPF-DEN",
      packageType: "Gói lẻ",
      packageLabel: "Hàng lẻ · 50 Gói",
      unitName: "Gói",
      status: "Đang sử dụng",
      location: { zone: "Hàng lẻ" },
      initialPcs: 50,
      currentPcs: 50,
      note: "Hàng lẻ demo",
    },
    {
      id: "KN-5DTP-01",
      receiptCode: "PNK-240816-06",
      skuName: "1-5DTP-TRANG",
      packageType: "Tải dứa",
      packageLabel: "Tải dứa · 500 Gói",
      unitName: "Gói",
      status: "Nguyên niêm phong",
      location: { zone: "A1", rack: "Kệ 06" },
      initialPcs: 500,
      currentPcs: 500,
      note: "Kiện nguyên xưởng Thịnh Phát",
    },
    {
      id: "KN-AMI-01",
      receiptCode: "PNK-240816-07",
      skuName: "1-AMI-XANH",
      packageType: "Thùng carton",
      packageLabel: "Thùng carton · 50 Hộp",
      unitName: "Hộp",
      status: "Nguyên niêm phong",
      location: { zone: "A2", rack: "Kệ 05" },
      initialPcs: 50,
      currentPcs: 50,
      note: "Kiện AMI y tế",
    },
    {
      id: "KN-N95-01",
      receiptCode: "PNK-240816-08",
      skuName: "1-N95-DUYNGOC",
      packageType: "Thùng carton",
      packageLabel: "Thùng carton · 30 Cái",
      unitName: "Cái",
      status: "Nguyên niêm phong",
      location: { zone: "A2", rack: "Kệ 06" },
      initialPcs: 30,
      currentPcs: 30,
      note: "Khẩu trang N95",
    },
  ],
  packagingSpecs: [
    {
      id: 1,
      sku: "1-5DUNI-TRANG",
      name: "Tải",
      baseUnit: "Gói",
      conversionFactor: 1200,
      version: 1,
      status: "active",
    },
    {
      id: 2,
      sku: "1-5DUNI-DEN",
      name: "Thùng",
      baseUnit: "Gói",
      conversionFactor: 50,
      version: 1,
      status: "active",
    },
  ],
  qrLabels: [],
  suppliers: [],
  locations: [
    {
      id: 1,
      code: "A1",
      name: "Khu chứa hàng 1 (Dãy A1)",
      type: "STORAGE",
      description: "Lưu trữ thùng carton và tải dứa nguyên kiện chuẩn",
      isActive: true,
    },
    {
      id: 2,
      code: "A2",
      name: "Khu chứa hàng 2 (Dãy A2)",
      type: "STORAGE",
      description: "Lưu trữ thùng carton nhỏ và khẩu trang y tế",
      isActive: true,
    },
    {
      id: 3,
      code: "A3",
      name: "Khu chứa hàng 3 (Dãy A3)",
      type: "STORAGE",
      description: "Lưu trữ phụ kiện và hàng dự phòng",
      isActive: true,
    },
    {
      id: 4,
      code: "A4",
      name: "Khu chứa hàng 4 (Dãy A4)",
      type: "STORAGE",
      description: "Lưu trữ hàng hóa lưu kho dài hạn",
      isActive: true,
    },
    {
      id: 5,
      code: "CENTER",
      name: "Khu chứa hàng (Giữa)",
      type: "STORAGE",
      description: "Khu vực lưu trữ trung tâm giữa kho",
      isActive: true,
    },
    {
      id: 6,
      code: "Đóng gói",
      name: "Khu đóng gói hàng & xuất đơn",
      type: "PACKING",
      description:
        "Tập kết kiện hàng đã hoàn tất chuẩn bị giao Shopee / TikTok / POS",
      isActive: true,
    },
    {
      id: 7,
      code: "Hàng lẻ",
      name: "Khu vực soạn hàng & hàng lẻ",
      type: "LOOSE",
      description: "Vị trí bóc tách lấy hàng rời phục vụ đóng gói đơn lẻ",
      isActive: true,
    },
    {
      id: 8,
      code: "Kiểm hàng",
      name: "Khu vực tiếp nhận & kiểm định",
      type: "QUARANTINE",
      description: "Hàng mới nhập kho chờ phân loại và niêm phong kiện",
      isActive: true,
    },
    {
      id: 9,
      code: "OFFICE",
      name: "Phòng làm việc",
      type: "STORAGE",
      description: "Vị trí lưu kiện trong phòng làm việc / văn phòng điều hành",
      isActive: true,
    },
  ],
  recentTransactions: [],
};

// Product and handling-unit records are loaded only through the desktop IPC
// bridge. Locations remain local configuration for the warehouse floor plan.
const emptyWorkspace: Workspace = {
  packedInventory: [],
  hiddenSkus: [],
  ...workspaceLayoutDefaults,
  catalog: [],
  register: [],
  packagingSpecs: [],
  qrLabels: [],
  suppliers: [],
  recentTransactions: [],
};
let handlingUnitsWorkspaceCache: Pick<
  Workspace,
  "catalog" | "register" | "recentTransactions" | "packedInventory" | "hiddenSkus"
> | null = null;

export default function HandlingUnits({ onExit, initialTab = "units" }: { onExit?: () => void; initialTab?: "units" | "prepack" }) {
  const { user, isRolePreview } = useAuth();
  const isAdmin = user?.role === "admin";
  const canManageCatalog = isAdmin || isDedicatedReceivingOperator(user?.username);
  const [activeModuleTab, setActiveModuleTab] = useState<"units" | "prepack" | "targets" | "combo" | "history">(initialTab);
  const moduleContentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    moduleContentRef.current?.scrollTo({ top: 0, left: 0 });
  }, [activeModuleTab]);
  const [historyScope, setHistoryScope] = useState<"units" | "prepack" | "checks">(initialTab);
  const [prepackCreateRequest, setPrepackCreateRequest] = useState(0);
  const [prepackWorkOpen, setPrepackWorkOpen] = useState(false);
  const canCreatePrepack = canCreatePackagePacking(user?.role, false);
  // Daily combo count: badge on its tab and settings for "Cài đặt ca".
  const [comboCheck, setComboCheck] = useState<PackedComboChecklist | null>(null);
  const [comboClock, setComboClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setComboClock(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const comboCheckPending = comboCheck && comboClock >= Date.parse(comboCheck.opensAt)
    ? (Array.isArray(comboCheck.rows) ? comboCheck.rows : []).filter(row => !row.checked).length : 0;
  // create: only the "Tạo đóng gói sẵn" window; otherwise the "Phiếu đóng gói" list.
  const [prepackWorkMode, setPrepackWorkMode] = useState<"create" | "list">("list");
  const openPrepackWork = (create = false) => {
    if (!canCreatePrepack) return;
    setPrepackWorkMode(create ? "create" : "list");
    setPrepackWorkOpen(true);
    if (create) setPrepackCreateRequest(value => value + 1);
  };
  const closePrepackWork = () => {
    setPrepackWorkOpen(false);
    setPrepackCreateRequest(0);
    void loadWorkspace(true);
  };
  const [workspace, setWorkspace] = useState(() =>
    handlingUnitsWorkspaceCache
      ? { ...emptyWorkspace, ...handlingUnitsWorkspaceCache }
      : emptyWorkspace,
  );
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(
    () =>
      Boolean(
        window.electronAPI?.handlingUnits?.getWorkspace &&
          !handlingUnitsWorkspaceCache,
      ),
  );
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void window.electronAPI?.packedComboCheck?.get().then(result => {
      if (!cancelled && result?.success && result.data) setComboCheck(result.data);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [workspace.packedInventory, activeModuleTab]);
  const [selectedSku, setSelectedSku] = useState(
    () => handlingUnitsWorkspaceCache?.catalog[0]?.sku || "",
  );
  const [search, setSearch] = useState("");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [isCatalogManaging, setIsCatalogManaging] = useState(false);
  const [catalogManageView, setCatalogManageView] = useState<"managed" | "hidden">("managed");
  const [catalogSelection, setCatalogSelection] = useState<string[]>([]);
  const [isSavingCatalogVisibility, setIsSavingCatalogVisibility] = useState(false);
  const [detail, setDetail] = useState<UnitRow | null>(null);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printUnits, setPrintUnits] = useState<UnitRow[]>([]);
  const [printLabelSize, setPrintLabelSize] = useState<"A6" | "A7">(() =>
    window.localStorage.getItem("hu-print-label-size") === "A7" ? "A7" : "A6",
  );
  const [isExportingLabelPdf, setIsExportingLabelPdf] = useState(false);

  const updatePrintLabelSize = (value: "A6" | "A7") => {
    setPrintLabelSize(value);
    window.localStorage.setItem("hu-print-label-size", value);
  };

  const handlePrintLabels = (
    units: UnitRow[],
    size: "A6" | "A7",
  ) => {
    if (!units.length || isExportingLabelPdf) return;
    updatePrintLabelSize(size);
    setPrintUnits(prepareHandlingUnitPrintUnits(units));
    setIsExportingLabelPdf(true);
    setShowPrintModal(true);
  };

  useEffect(() => {
    if (!isExportingLabelPdf || !showPrintModal || !printUnits.length) return;

    let cancelled = false;
    let printStyle: HTMLStyleElement | null = null;
    let printRoot: HTMLElement | null = null;
    const cleanup = () => {
      document.body.classList.remove("hu-label-printing");
      printRoot?.remove();
      printStyle?.remove();
    };

    const exportPdf = async () => {
      const isA7 = printLabelSize === "A7";
      const pageWidth = isA7 ? "75mm" : "100mm";
      const pageHeight = isA7 ? "100mm" : "150mm";
      const pagePadding = isA7 ? "3mm" : "4mm";
      printStyle = document.createElement("style");
      printStyle.id = "hu-label-page-size";
      printStyle.textContent = `
        @media screen {
          .hu-print-pdf-root { display: none !important; }
        }
        @page { size: ${pageWidth} ${pageHeight} !important; margin: 0 !important; }
        @media print {
          html, body {
            width: ${pageWidth} !important;
            min-width: ${pageWidth} !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
          }
          body.hu-label-printing > *:not(.hu-print-pdf-root) {
            display: none !important;
          }
          body.hu-label-printing > .hu-print-pdf-root {
            position: static !important;
            display: block !important;
            visibility: visible !important;
            width: ${pageWidth} !important;
            min-width: ${pageWidth} !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
            background: #ffffff !important;
          }
          body.hu-label-printing > .hu-print-pdf-root,
          body.hu-label-printing > .hu-print-pdf-root * {
            visibility: visible !important;
          }
          body.hu-label-printing .hu-print-label {
            width: ${pageWidth} !important;
            min-width: ${pageWidth} !important;
            max-width: ${pageWidth} !important;
            height: ${pageHeight} !important;
            min-height: ${pageHeight} !important;
            max-height: ${pageHeight} !important;
            margin: 0 !important;
            padding: ${pagePadding} !important;
            box-sizing: border-box !important;
            transform: none !important;
          }
        }
      `;
      document.getElementById(printStyle.id)?.remove();
      document.head.appendChild(printStyle);

      try {
        await document.fonts?.ready;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        if (cancelled) return;

        const preview = document.querySelector(
          ".hu-print-modal .hu-print-preview-wrapper",
        );
        if (!preview) {
          throw new Error("Không tìm thấy nội dung tem để tạo PDF.");
        }
        printRoot = preview.cloneNode(true) as HTMLElement;
        printRoot.classList.add("hu-print-pdf-root");
        document.body.appendChild(printRoot);
        document.body.classList.add("hu-label-printing");
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        if (cancelled) return;

        const exportLabelsPdf = window.electronAPI?.handlingUnits?.exportLabelsPdf;
        if (!exportLabelsPdf) {
          throw new Error("Phiên bản ứng dụng hiện tại chưa hỗ trợ xuất PDF tem.");
        }
        const result = await exportLabelsPdf({
          fileName: `DBY-WMS-Tem-${printLabelSize}-${printUnits.length}-tem`,
          labelSize: printLabelSize,
        });
        if (!result?.success) {
          throw new Error(result?.error || "Không thể tạo hoặc mở file PDF tem.");
        }

        const qrCodes = printUnits
          .map((unit) => String(unit.qrPayload || "").trim())
          .filter(Boolean);
        if (qrCodes.length) {
          try {
            setIsMarkingQrLabelsPrinted(true);
            const markResult =
              await window.electronAPI?.handlingUnits?.markQrLabelsPrinted?.(qrCodes);
            if (!markResult?.success) {
              throw new Error(markResult?.error || "Không thể cập nhật trạng thái tem.");
            }
            setIssuedQrLabels((previous) =>
              previous.map((label) =>
                qrCodes.includes(label.code) ? { ...label, status: "printed" } : label,
              ),
            );
            void loadWorkspace(true);
          } catch (error: any) {
            message.warning(
              `PDF đã mở nhưng chưa cập nhật được trạng thái tem: ${error?.message || "Lỗi không xác định"}`,
            );
          } finally {
            setIsMarkingQrLabelsPrinted(false);
          }
        }

        message.success(`Đã tạo và mở PDF ${printLabelSize} ${isA7 ? "75 × 100" : "100 × 150"} mm (${printUnits.length} tem).`);
      } catch (error: any) {
        message.error(error?.message || "Không thể tạo hoặc mở file PDF tem.");
      } finally {
        cleanup();
        if (!cancelled) {
          setIsExportingLabelPdf(false);
          setShowPrintModal(false);
        }
      }
    };

    void exportPdf();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [isExportingLabelPdf, printLabelSize, printUnits, showPrintModal]);

  const [showLocations, setShowLocations] = useState(false);
  const [locationFocusUnit, setLocationFocusUnit] = useState<UnitRow | null>(null);
  const [showAllocation, setShowAllocation] = useState(false);
  const [isAllocating, setIsAllocating] = useState(false);
  const [allocationForm] = Form.useForm();
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [showQrSetup, setShowQrSetup] = useState(false);
  const [qrModalTab, setQrModalTab] = useState<"create" | "ledger">("create");
  const [isIssuingQrLabels, setIsIssuingQrLabels] = useState(false);
  const [isMarkingQrLabelsPrinted, setIsMarkingQrLabelsPrinted] = useState(false);
  const [issuedQrLabels, setIssuedQrLabels] = useState<any[]>([]);
  const [qrSetupForm] = Form.useForm();
  const [quickScanLines, setQuickScanLines] = useState<QuickScanLine[]>([]);
  const [showLegacyQrEntry, setShowLegacyQrEntry] = useState(false);
  const [quickManualSku, setQuickManualSku] = useState<string>();
  const [quickManualQuantity, setQuickManualQuantity] = useState<number>();
  const [quickManualSupplierId, setQuickManualSupplierId] = useState<number>();
  const [quickLastCode, setQuickLastCode] = useState("");
  const [quickScanError, setQuickScanError] = useState("");
  const [quickReceiptFileName, setQuickReceiptFileName] = useState("");
  const [quickReceiptFile, setQuickReceiptFile] = useState<File | null>(null);
  const [quickGoodsCompanies, setQuickGoodsCompanies] = useState<any[]>([]);
  const [quickCompanyIdBySku, setQuickCompanyIdBySku] = useState<Record<string, string>>({});
  const [quickPriceBySku, setQuickPriceBySku] = useState<Record<string, number>>({});
  const [isQuickConfirming, setIsQuickConfirming] = useState(false);
  const quickScanInputRef = useRef<any>(null);
  const quickReceiptInputRef = useRef<HTMLInputElement>(null);
  const quickSuccessSoundRef = useRef<HTMLAudioElement | null>(null);
  const quickFailSoundRef = useRef<HTMLAudioElement | null>(null);
  const quickReceivingOperationKeyRef = useRef("");

  useEffect(() => {
    const successSound = new Audio("./sounds/ting.wav");
    const failSound = new Audio("./sounds/alert_louder.wav");
    successSound.preload = "auto";
    failSound.preload = "auto";
    successSound.volume = 1;
    failSound.volume = 1;
    quickSuccessSoundRef.current = successSound;
    quickFailSoundRef.current = failSound;
    return () => {
      quickSuccessSoundRef.current = null;
      quickFailSoundRef.current = null;
    };
  }, []);

  const playQuickScanSound = (type: "success" | "fail") => {
    const source =
      type === "success"
        ? quickSuccessSoundRef.current
        : quickFailSoundRef.current;
    if (!source) return;
    try {
      const sound = source.cloneNode() as HTMLAudioElement;
      sound.volume = 1;
      sound.currentTime = 0;
      void sound.play().catch((error) => {
        console.warn("Không phát được âm báo quét QR:", error);
      });
    } catch (error) {
      console.warn("Không khởi tạo được âm báo quét QR:", error);
    }
  };

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [visibleUnitLimit, setVisibleUnitLimit] = useState(100);
  const [locModalView, setLocModalView] = useState<"map" | "list">("map");

  const [selectedLocationCode, setSelectedLocationCode] =
    useState<string>("A1");
  const [locationSearch, setLocationSearch] = useState<string>("");
  const [showAddLocationModal, setShowAddLocationModal] = useState(false);
  const [addLocationForm] = Form.useForm();
  const [movingUnit, setMovingUnit] = useState<UnitRow | null>(null);
  const [isMovingUnit, setIsMovingUnit] = useState(false);
  const movingUnitRequestRef = useRef(false);
  const [moveLocationForm] = Form.useForm();
  // Kept for backwards-compatible data repair access; no action button exposes this in the new workflow.
  const [editingUnit, setEditingUnit] = useState<UnitRow | null>(null);
  const [editUnitForm] = Form.useForm();
  const [isSavingUnitEdit, setIsSavingUnitEdit] = useState(false);
  const [splittingUnit, setSplittingUnit] = useState<UnitRow | null>(null);
  const [splitTargetSize, setSplitTargetSize] = useState(500);
  const [isSplittingUnit, setIsSplittingUnit] = useState(false);
  const splitOperationKeyRef = useRef("");

  const showUnitLocation = (unit: UnitRow) => {
    setLocationFocusUnit(unit);
    setSelectedLocationCode(unit.location?.zone || "");
    setLocModalView("map");
    setShowLocations(true);
  };

  const [mergeReturnUnit, setMergeReturnUnit] = useState<UnitRow | null>(null);
  const [mergeTargetCode, setMergeTargetCode] = useState("");
  const [transferPairOnly, setTransferPairOnly] = useState(false);
  const [dragSourceCode, setDragSourceCode] = useState("");
  const [dragOverUnitCode, setDragOverUnitCode] = useState("");
  const [mergeQuantity, setMergeQuantity] = useState<number | null>(null);
  const [isMergingReturnUnit, setIsMergingReturnUnit] = useState(false);
  const mergeReturnOperationKeyRef = useRef("");
  const [deletingUnitCode, setDeletingUnitCode] = useState("");
  const workspaceLoadRequestRef = useRef(0);
  const workspaceLoadInFlightRef = useRef(false);
  const workspaceReloadQueuedRef = useRef(false);
  const workspaceResponseSignatureRef = useRef(
    handlingUnitsWorkspaceCache
      ? JSON.stringify(handlingUnitsWorkspaceCache)
      : "",
  );
  const [showFinalCheckModal, setShowFinalCheckModal] = useState(false);
  const [checkingUnit, setCheckingUnit] = useState<UnitRow | null>(null);
  const [finalCheckForm] = Form.useForm();
  const [isFinalizingCheck, setIsFinalizingCheck] = useState(false);
  const isFinalizingCheckRef = useRef(false);
  const finalPickVerification = Form.useWatch("finalVerification", finalCheckForm);
  const [showShiftCheckModal, setShowShiftCheckModal] = useState(false);
  const [showShiftScopeModal, setShowShiftScopeModal] = useState(false);
  const [shiftCheckScope, setShiftCheckScope] = useState<"all" | "mandatory">("all");
  const [shiftCheckFocusCode, setShiftCheckFocusCode] = useState<string | null>(null);
  const [shiftCheckView, setShiftCheckView] = useState<"pending" | "history">("pending");
  const [shiftCheckKind, setShiftCheckKind] = useState<"all" | "units" | "combo">("all");
  const [shiftCheckSnapshot, setShiftCheckSnapshot] = useState<ShiftCheckCandidate[]>([]);
  const [shiftCheckFamily, setShiftCheckFamily] = useState("all");
  const [shiftCheckDrafts, setShiftCheckDrafts] = useState<
    Record<string, ShiftCheckDraft>
  >({});
  const [isSubmittingShiftCheck, setIsSubmittingShiftCheck] = useState(false);
  const shiftCheckRequestIdRef = useRef("");
  const shiftCheckOpenedAtRef = useRef("");

  const loadWorkspace = async (prioritizeFreshData = false) => {
    if (workspaceLoadInFlightRef.current) {
      if (prioritizeFreshData) {
        workspaceReloadQueuedRef.current = true;
      }
      return;
    }

    workspaceLoadInFlightRef.current = true;
    const requestId = ++workspaceLoadRequestRef.current;
    let loadTimer: ReturnType<typeof setTimeout>;
    let loadFailed = false;
    try {
      if (window.electronAPI?.handlingUnits?.getWorkspace) {
        const timeout = new Promise<never>((_, reject) => {
          loadTimer = setTimeout(() => reject(new Error("Tải dữ liệu kiện hàng quá lâu. Kiểm tra kết nối rồi thử lại.")), 20000);
        });
        const res = await Promise.race([
          window.electronAPI.handlingUnits.getWorkspace(),
          timeout,
        ]);
        if (requestId !== workspaceLoadRequestRef.current) return;
        if (res?.success && res.data) {
          setWorkspaceLoadError(null);
          const catalog = Array.isArray(res.data.catalog) ? res.data.catalog : [];
          const register = Array.isArray(res.data.register) ? res.data.register : [];
          const rawData = res.data as any;
          const recentTransactions = Array.isArray(rawData.recentTransactions)
            ? rawData.recentTransactions
            : [];
          const packagingSpecs = Array.isArray(rawData.packagingSpecs)
            ? rawData.packagingSpecs
            : [];
          const qrLabels = Array.isArray(rawData.qrLabels) ? rawData.qrLabels : [];
          const suppliers = Array.isArray(rawData.suppliers) ? rawData.suppliers : [];
          const shiftCheckPolicy = rawData.shiftCheckPolicy;
          const packedInventory = Array.isArray(rawData.packedInventory) ? rawData.packedInventory : [];
          const hiddenSkus = Array.isArray(rawData.hiddenSkus) ? rawData.hiddenSkus : [];
          // Avoid serializing the whole workspace on every refresh. The old
          // signature copied several hundred history/QR records before React
          // could paint; these revision hints still detect normal mutations
          // while keeping refresh work proportional to the response size.
          const compactSignature = (items: any[]) => items.map((item) => [
            item?.id || item?.code || item?.unitId || item?.sku || item?.name || item?.reference || "",
            item?.updatedAt || item?.createdAt || "",
            item?.status || "",
            item?.remainingQuantity ?? item?.currentPcs ?? item?.quantity ?? "",
            item?.name || item?.packagingName || item?.baseUnit || "",
            item?.location?.zone || item?.location || "",
          ].join("~")).join(";");
          const responseSignature = [
            compactSignature(catalog),
            compactSignature(register),
            compactSignature(recentTransactions),
            compactSignature(packagingSpecs),
            compactSignature(qrLabels),
            compactSignature(suppliers),
            compactSignature(packedInventory),
            JSON.stringify(shiftCheckPolicy || null),
            hiddenSkus.join(","),
          ].join("|");
          handlingUnitsWorkspaceCache = { catalog, register, recentTransactions, packedInventory, hiddenSkus };
          if (responseSignature === workspaceResponseSignatureRef.current) return;
          workspaceResponseSignatureRef.current = responseSignature;
          setWorkspace((prev) => ({
            ...prev,
            catalog,
            register,
            recentTransactions,
            packagingSpecs,
            qrLabels,
            suppliers,
            shiftCheckPolicy,
            packedInventory,
            hiddenSkus,
          }));
          setSelectedSku((current) =>
            catalog.some((item) => item.sku === current)
              ? current
              : catalog[0]?.sku || "",
          );
          setDetail((current) =>
            current
              ? register.find((unit) => unit.id?.toUpperCase() === current.id?.toUpperCase()) || null
              : null,
          );
        } else {
          throw new Error(res?.error || "Không tải được dữ liệu kiện hàng.");
        }
      }
    } catch (err) {
      loadFailed = true;
      console.warn("Load handling units error:", err);
      if (requestId === workspaceLoadRequestRef.current) {
        setWorkspaceLoadError(err instanceof Error ? err.message : "Không tải được dữ liệu kiện hàng.");
      }
    } finally {
      clearTimeout(loadTimer);
      workspaceLoadInFlightRef.current = false;
      setIsWorkspaceLoading(false);
      if (workspaceReloadQueuedRef.current) {
        workspaceReloadQueuedRef.current = false;
        if (!loadFailed) void loadWorkspace();
      }
    }
  };

  useEffect(() => {
    void loadWorkspace();
    const intervalTimer = setInterval(() => {
      if (document.visibilityState === "visible") void loadWorkspace();
    }, 120000);
    const unsub = window.electronAPI?.handlingUnits?.onChanged?.(() => {
      void loadWorkspace(true);
    });
    const unsubStock = window.electronAPI?.products?.onStockChanged?.(() => {
      void loadWorkspace(true);
    });
    return () => {
      clearInterval(intervalTimer);
      unsub?.();
      unsubStock?.();
    };
  }, []);

  useEffect(() => {
    if (isWorkspaceLoading) return;
    handlingUnitsWorkspaceCache = {
      catalog: workspace.catalog,
      register: workspace.register,
      recentTransactions: workspace.recentTransactions,
      packedInventory: workspace.packedInventory,
      hiddenSkus: workspace.hiddenSkus,
    };
  }, [
    isWorkspaceLoading,
    workspace.catalog,
    workspace.register,
    workspace.recentTransactions,
    workspace.packedInventory,
    workspace.hiddenSkus,
  ]);

  const handleUnsealUnit = async (unit: UnitRow): Promise<boolean> => {
    try {
      const conflict = getConflictingOpenedUnit(unit, workspace.register);
      if (conflict) {
        if (conflict.status === "Chờ kiểm" || conflict.status === "pending_check") {
          message.warning(pendingCheckBlockText(unit, conflict, "khui kiện mới"), 8);
          return false;
        }
        const catLabel =
          getPackageCategory(unit.packageType) === "TAI" ? "Tải" : "Thùng";
        message.warning(
          `⚠️ Không thể khui! SKU [${unit.skuName}] đang có kiện ${catLabel} [${conflict.id}] đang mở (còn ${fmt(conflict.currentPcs)} ${conflict.unitName}). Vui lòng dùng hết kiện cũ trước khi khui kiện ${catLabel} mới!`,
          6,
        );
        return false;
      }

      if (window.electronAPI?.handlingUnits?.unsealUnit) {
        const res = await window.electronAPI.handlingUnits.unsealUnit({
          code: unit.id,
        });
        if (!res.success)
          throw new Error(res.error || "Không thể mở niêm phong.");
      }
      setWorkspace((prev) => ({
        ...prev,
        register: prev.register.map((u) =>
          u.id === unit.id ? { ...u, status: "Đang sử dụng" } : u,
        ),
        recentTransactions: [
          {
            id: `TR-${Date.now()}`,
            unitId: unit.id,
            sku: unit.skuName,
            createdAt: new Date().toISOString(),
            type: "Khui kiện",
            quantity: 0,
            remaining: unit.currentPcs,
            actor: user?.username || "Hệ thống",
            note: "Đã khui",
          },
          ...prev.recentTransactions,
        ],
      }));
      if (detail && detail.id === unit.id) {
        setDetail({ ...detail, status: "Đang sử dụng" });
      }
      message.success(
        `Đã khui kiện ${unit.id} thành công (chuyển sang Đang sử dụng)!`,
      );
      return true;
    } catch (err: any) {
      message.error(err?.message || "Lỗi khui kiện");
      return false;
    }
  };

  const openSplitUnit = (unit: UnitRow) => {
    if (
      !["Nguyên niêm phong", "Đang sử dụng"].includes(unit.status) ||
      unit.currentPcs <= 1 ||
      isReturnHandlingUnit(unit)
    ) {
      message.warning("Kiện này không ở trạng thái có thể tách.");
      return;
    }
    const defaultTarget =
      unit.currentPcs > 500
        ? 500
        : Math.max(1, Math.floor(unit.currentPcs / 2));
    setSplitTargetSize(defaultTarget);
    splitOperationKeyRef.current = `split-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setSplittingUnit(unit);
  };

  const handleSplitUnit = async () => {
    if (!splittingUnit || isSplittingUnit) return;
    const childQuantities = buildSplitQuantities(
      splittingUnit.currentPcs,
      splitTargetSize,
    );
    if (childQuantities.length < 2) {
      message.warning("Kích thước kiện con phải nhỏ hơn tồn hiện tại.");
      return;
    }
    if (childQuantities.length > 20) {
      message.warning(
        "Một lần chỉ tách tối đa 20 kiện con. Hãy tăng kích thước mỗi kiện.",
      );
      return;
    }

    setIsSplittingUnit(true);
    try {
      const splitUnit = window.electronAPI?.handlingUnits?.splitUnit;
      if (!splitUnit) {
        throw new Error("Phiên bản ứng dụng hiện tại chưa hỗ trợ tách kiện.");
      }
      const result = await splitUnit({
        code: splittingUnit.id,
        childQuantities,
        packagingName: splittingUnit.packageType,
        location: splittingUnit.location,
        expectedRemainingQuantity: splittingUnit.currentPcs,
        idempotencyKey: splitOperationKeyRef.current,
      });
      if (!result?.success || !result.data) {
        throw new Error(result?.error || "Không thể tách kiện.");
      }

      const createdChildren: UnitRow[] = (result.data.children || []).map(
        (child: any) => {
          let location = splittingUnit.location;
          try {
            location = JSON.parse(child.zone || "{}");
          } catch {}
          return {
            id: child.code,
            sequenceNumber: child.sequenceNumber,
            productId: child.productId,
            purchaseOrderId: child.purchaseOrderId,
            purchaseItemId: child.purchaseItemId,
            productGroup: splittingUnit.productGroup,
            variantName: splittingUnit.variantName,
            color: child.color || splittingUnit.color,
            factory: splittingUnit.factory,
            receiptCode: splittingUnit.receiptCode,
            skuName: child.sku || splittingUnit.skuName,
            packageType: child.packagingName || splittingUnit.packageType,
            packageLabel: `1 ${child.packagingName || splittingUnit.packageType} (${fmt(child.initialQuantity)} ${child.baseUnit || splittingUnit.unitName})`,
            unitName: child.baseUnit || splittingUnit.unitName,
            status: "Nguyên niêm phong",
            location,
            initialPcs: Number(child.initialQuantity || 0),
            currentPcs: Number(child.remainingQuantity || 0),
            parentUnitCode: splittingUnit.id,
            updatedAt: child.updatedAt,
          };
        },
      );

      setDetail(null);
      setSplittingUnit(null);
      await loadWorkspace(true);
      message.success(
        `Đã tách ${splittingUnit.id} thành ${createdChildren.length} kiện con. Tổng tồn SKU không thay đổi.`,
      );
      if (createdChildren.length) {
        handlePrintLabels(createdChildren, printLabelSize);
      }
    } catch (error: any) {
      message.error(error?.message || "Không thể tách kiện.");
    } finally {
      setIsSplittingUnit(false);
    }
  };

  const unitHasWithdrawalHistory = (unit: UnitRow) =>
    Boolean(unit.hasWithdrawalHistory) || workspace.recentTransactions.some(
      (item) =>
        String(item?.unitId || "").toUpperCase() === unit.id.toUpperCase() &&
        isWithdrawalTransaction(item),
    );

  const handleDeleteUnit = (unit: UnitRow) => {
    if (!isAdmin) return;
    const hasQuantityChanges = unit.currentPcs !== unit.initialPcs;
    const hasWithdrawalHistory = unitHasWithdrawalHistory(unit);
    const lockedForNonAdmin = !isAdmin && hasWithdrawalHistory;
    AntModal.confirm({
      title: `Xóa kiện ${unit.id}?`,
      icon: <DeleteOutlined style={{ color: "#dc2626" }} />,
      content: lockedForNonAdmin
        ? "Kiện đã có lịch sử rút hàng. Chỉ tài khoản admin mới có quyền xóa kiện này."
        : hasQuantityChanges
        ? "Kiện đã phát sinh biến động số lượng nên không thể xóa. Hãy giữ kiện để bảo toàn lịch sử kho."
        : "Kiện sẽ bị xóa khỏi danh sách quản lý. Thao tác này vẫn được ghi lại trong lịch sử hệ thống.",
      okText: "Xóa kiện",
      okButtonProps: { danger: true, disabled: hasQuantityChanges || lockedForNonAdmin },
      cancelText: "Hủy",
      centered: true,
      async onOk() {
        if (hasQuantityChanges || lockedForNonAdmin) return;
        setDeletingUnitCode(unit.id);
        try {
          const result = await window.electronAPI?.handlingUnits?.deleteUnit({
            code: unit.id,
            reason: "Xóa kiện tạo nhầm từ màn Quản lý kiện hàng",
          });
          if (!result?.success) {
            throw new Error(result?.error || "Không thể xóa kiện.");
          }
          setWorkspace((previous) => ({
            ...previous,
            register: previous.register.filter((item) => item.id !== unit.id),
          }));
          setDetail((current) => (current?.id === unit.id ? null : current));
          message.success(`Đã xóa kiện ${unit.id}.`);
        } catch (error: any) {
          message.error(error?.message || "Không thể xóa kiện.");
          throw error;
        } finally {
          setDeletingUnitCode("");
        }
      },
    });
  };

  const getTransferCandidates = (source: UnitRow) => workspace.register.filter(unit =>
    unit.skuName.trim().toUpperCase() === source.skuName.trim().toUpperCase()
    && !isReturnHandlingUnit(unit)
    && normalizeUnitName(unit.unitName) === normalizeUnitName(source.unitName)
    && (unit.status === "Đang sử dụng" || (unit.status === "Nguyên niêm phong" && getPackageCategory(unit.packageType) === "LE"))
  );

  const canTransferUnit = (unit: UnitRow) =>
    Number(unit.currentPcs || 0) > 0
    && !isReturnHandlingUnit(unit)
    && (unit.status === "Đang sử dụng"
      || (unit.status === "Nguyên niêm phong" && getPackageCategory(unit.packageType) === "LE"));

  const transferCapacityForUnit = (unit: UnitRow) =>
    getPackageCategory(unit.packageType) === "LE" && !isReturnHandlingUnit(unit) ? 500 : capacityForUnit(unit);

  const getReturnMergeTargets = (source: UnitRow) =>
    workspace.register.filter((candidate) =>
      candidate.id.trim().toUpperCase() !== source.id.trim().toUpperCase()
      && candidate.skuName.trim().toUpperCase() === source.skuName.trim().toUpperCase()
      && (candidate.status === "Đang sử dụng" || (candidate.status === "Nguyên niêm phong" && getPackageCategory(candidate.packageType) === "LE"))
      && !isReturnHandlingUnit(candidate)
      && normalizeUnitName(candidate.unitName) === normalizeUnitName(source.unitName)
      && transferCapacityForUnit(candidate) > Number(candidate.currentPcs || 0)
    );

  const getTransferMaximumQuantity = (source: UnitRow | null, targetCode: string) => {
    if (!source || !targetCode) return 0;
    const target = getReturnMergeTargets(source).find(unit => unit.id === targetCode);
    return target
      ? Math.min(Number(source.currentPcs), Math.max(0, transferCapacityForUnit(target) - Number(target.currentPcs)))
      : 0;
  };

  const openMergeReturnUnit = (source: UnitRow, preferredTargetCode?: string) => {
    const pendingConflict = getPendingCheckConflict(source, workspace.register);
    if (pendingConflict) {
      message.warning(pendingCheckBlockText(source, pendingConflict, "chuyển kiện"), 8);
      return;
    }
    const targets = getReturnMergeTargets(source);
    const candidates = getTransferCandidates(source);
    if (!targets.length && candidates.length !== 2) {
      const sameSkuOpened = workspace.register.some((candidate) =>
        candidate.id.trim().toUpperCase() !== source.id.trim().toUpperCase()
        && candidate.skuName.trim().toUpperCase() === source.skuName.trim().toUpperCase()
        && (candidate.status === "Đang sử dụng" || (candidate.status === "Nguyên niêm phong" && getPackageCategory(candidate.packageType) === "LE"))
        && !isReturnHandlingUnit(candidate)
      );
      message.warning(
        sameSkuOpened
          ? `SKU ${source.skuName} có kiện đang khui nhưng khác đơn vị ${source.unitName} hoặc đã hết sức chứa. Hãy chọn kiện đích phù hợp rồi thử chuyển lại.`
          : `SKU ${source.skuName} chưa có kiện lẻ hoặc kiện đã khui còn sức chứa. Kiện nguyên phải khui trước; kiện lẻ gom thủ công tối đa 500.`,
      );
      return;
    }
    setMergeReturnUnit(source);
    const targetCode = preferredTargetCode || (candidates.length === 2 ? candidates.find(unit => unit.id !== source.id)?.id || "" : "");
    setMergeTargetCode(targetCode);
    setTransferPairOnly(Boolean(preferredTargetCode));
    setMergeQuantity(preferredTargetCode ? getTransferMaximumQuantity(source, targetCode) : null);
    mergeReturnOperationKeyRef.current = `merge-return-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  };

  const dragSource = dragSourceCode ? workspace.register.find(unit => unit.id === dragSourceCode) : undefined;
  const canDropTransfer = (target: UnitRow) => Boolean(dragSource
    && (isAdmin || user?.role === "manager")
    && canTransferUnit(dragSource)
    && !getPendingCheckConflict(dragSource, workspace.register)
    && getTransferMaximumQuantity(dragSource, target.id) > 0);

  const handleMergeReturnUnit = async () => {
    if (!mergeReturnUnit || !mergeTargetCode || !Number.isSafeInteger(mergeQuantity) || !mergeQuantity || isMergingReturnUnit) return;
    const target = getReturnMergeTargets(mergeReturnUnit).find(unit => unit.id === mergeTargetCode);
    if (!target) {
      message.warning("Kiện đích không còn hợp lệ. Vui lòng chọn lại.");
      return;
    }
    if (mergeQuantity > getTransferMaximumQuantity(mergeReturnUnit, mergeTargetCode)) {
      message.warning("Số lượng chuyển vượt tồn kiện nguồn hoặc sức chứa kiện nhận.");
      return;
    }
    setIsMergingReturnUnit(true);
    try {
      const result = await window.electronAPI?.handlingUnits?.mergeReturnUnit?.({
        sourceCode: mergeReturnUnit.id,
        targetCode: target.id,
        quantity: mergeQuantity,
        allowLooseRepack: getPackageCategory(target.packageType) === "LE",
        idempotencyKey: mergeReturnOperationKeyRef.current,
      });
      if (!result?.success) throw new Error(result?.error || "Không thể chuyển kiện.");

      message.success(`Đã chuyển ${fmt(mergeQuantity)} ${mergeReturnUnit.unitName} từ ${mergeReturnUnit.id} sang ${target.id}.`);
      setMergeReturnUnit(null);
      setMergeTargetCode("");
      setMergeQuantity(null);
      setDetail(null);
      await loadWorkspace(true);
    } catch (error: any) {
      message.error(error?.message || "Không thể chuyển kiện.");
    } finally {
      setIsMergingReturnUnit(false);
    }
  };

  const openFinalCheck = (unit: UnitRow) => {
    setCheckingUnit(unit);
    finalCheckForm.resetFields();
    finalCheckForm.setFieldsValue({ finalVerification: "MATCH" });
    setShowFinalCheckModal(true);
  };

  const handleFinalCheckSubmit = async () => {
    if (isFinalizingCheckRef.current || !checkingUnit) return;
    isFinalizingCheckRef.current = true;
    setIsFinalizingCheck(true);
    try {
      const values = await finalCheckForm.validateFields();
      const isMatched = values.finalVerification === "MATCH";
      const actualQuantity = isMatched
        ? 0
        : Number(values.actualQuantity);
      if (!isMatched && actualQuantity <= 0) {
        throw new Error("Nếu thực tế còn 0, hãy chọn Khớp để chốt hết kiện.");
      }
      const res = await window.electronAPI?.handlingUnits?.finalizePick({
        code: checkingUnit.id,
        actualQuantity,
        destination: "PACKING",
        note: values.note,
        idempotencyKey: `HU-FINAL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      if (!res?.success) throw new Error(res?.error || "Không thể chốt kiểm kiện.");
      setWorkspace((prev) => ({
        ...prev,
        register: prev.register.map((unit) =>
          unit.id === checkingUnit.id
            ? {
                ...unit,
                currentPcs: actualQuantity,
                status: actualQuantity > 0 ? "Đang sử dụng" : "Đã hết",
              }
            : unit,
        ),
      }));
      setDetail((current) =>
        current?.id === checkingUnit.id
          ? {
              ...current,
              currentPcs: actualQuantity,
              status: actualQuantity > 0 ? "Đang sử dụng" : "Đã hết",
            }
          : current,
      );
      message.success(
        actualQuantity > 0
          ? `Đã cập nhật kiện ${checkingUnit.id} còn thực tế ${fmt(actualQuantity)} ${checkingUnit.unitName}.`
          : `Đã kiểm và chốt hết kiện ${checkingUnit.id}.`,
      );
      setShowFinalCheckModal(false);
      setCheckingUnit(null);
    } catch (err: any) {
      if (!err?.errorFields) message.error(err?.message || "Không thể chốt kiểm kiện.");
    } finally {
      isFinalizingCheckRef.current = false;
      setIsFinalizingCheck(false);
    }
  };

  const filteredLocations = useMemo(() => {
    const term = locationSearch.trim().toLowerCase();
    if (!term) return workspace.locations;
    return workspace.locations.filter(
      (l) =>
        l.code.toLowerCase().includes(term) ||
        l.name.toLowerCase().includes(term) ||
        (l.description && l.description.toLowerCase().includes(term)),
    );
  }, [workspace.locations, locationSearch]);

  const activeLocation = useMemo(() => {
    return (
      workspace.locations.find((l) => l.code === selectedLocationCode) ||
      workspace.locations[0]
    );
  }, [workspace.locations, selectedLocationCode]);

  const unitsInActiveLocation = useMemo(() => {
    if (!activeLocation) return [];
    return workspace.register.filter(
      (u) => u.location?.zone === activeLocation.code,
    );
  }, [workspace.register, activeLocation]);

  const totalPcsInActiveLocation = useMemo(() => {
    return unitsInActiveLocation.reduce((sum, u) => sum + u.currentPcs, 0);
  }, [unitsInActiveLocation]);

  const skusInActiveLocation = useMemo(() => {
    const skuSet = new Set(unitsInActiveLocation.map((u) => u.skuName));
    return Array.from(skuSet);
  }, [unitsInActiveLocation]);

  const handleAddLocation = async () => {
    try {
      const values = await addLocationForm.validateFields();
      const code = String(values.code || "")
        .trim()
        .toUpperCase();
      const name = String(values.name || "").trim();
      if (workspace.locations.some((l) => l.code.toUpperCase() === code)) {
        throw new Error(`Mã khu vực "${code}" đã tồn tại trong danh sách.`);
      }
      const newLoc: LocationItem = {
        id: Date.now(),
        code,
        name,
        type: values.type || "STORAGE",
        description: values.description || "",
        isActive: true,
      };
      setWorkspace((prev) => ({
        ...prev,
        locations: [...prev.locations, newLoc],
      }));
      message.success(`Đã thêm khu vực ${code} (${name}) thành công!`);
      addLocationForm.resetFields();
      setShowAddLocationModal(false);
      setSelectedLocationCode(code);
    } catch (err: any) {
      if (!err?.errorFields) {
        message.error(err?.message || "Không thể tạo khu vực.");
      }
    }
  };

  const handleMoveUnitSubmit = async () => {
    if (!movingUnit || movingUnitRequestRef.current) return;
    movingUnitRequestRef.current = true;
    setIsMovingUnit(true);
    try {
      const values = await moveLocationForm.validateFields();
      const targetZone = values.targetZone;
      const targetRack = values.targetRack || "";
      const moveUnit = window.electronAPI?.handlingUnits?.moveUnit;
      if (!moveUnit) throw new Error("Phiên bản ứng dụng chưa hỗ trợ lưu vị trí kiện.");
      const result = await moveUnit({
        code: movingUnit.id,
        location: { zone: targetZone, rack: targetRack },
      });
      if (!result?.success) throw new Error(result?.error || "Không thể lưu vị trí kiện.");
      await loadWorkspace(true);

      message.success(
        `Đã chuyển kiện ${movingUnit.id} sang khu vực ${targetZone}!`,
      );
      setMovingUnit(null);
      moveLocationForm.resetFields();
    } catch (err: any) {
      if (!err?.errorFields) {
        message.error(err?.message || "Không thể chuyển vị trí kiện.");
      }
    } finally {
      movingUnitRequestRef.current = false;
      setIsMovingUnit(false);
    }
  };

  const openEditUnit = (unit: UnitRow) => {
    setEditingUnit(unit);
    editUnitForm.setFieldsValue({
      packagingName: unit.packageType,
      initialQuantity: unit.initialPcs,
      remainingQuantity: unit.currentPcs,
      zone: unit.location?.zone || "A1",
      rack: unit.location?.rack || "",
      note: "",
    });
  };

  const handleEditUnitSubmit = async () => {
    if (!editingUnit || isSavingUnitEdit) return;
    setIsSavingUnitEdit(true);
    try {
      const values = await editUnitForm.validateFields();
      const result = await window.electronAPI?.handlingUnits?.updateUnit({
        code: editingUnit.id,
        packagingName: values.packagingName,
        initialQuantity: Number(values.initialQuantity),
        remainingQuantity: Number(values.remainingQuantity),
        location: { zone: values.zone, rack: values.rack || "" },
        note: values.note,
      });
      if (!result?.success) throw new Error(result?.error || "Không thể cập nhật kiện.");

      const remaining = Number(values.remainingQuantity);
      let nextStatus = editingUnit.status;
      if (remaining === 0 && nextStatus !== "Chờ kiểm") nextStatus = "Đã hết";
      if (remaining > 0 && (nextStatus === "Đã hết" || nextStatus === "Chờ kiểm")) nextStatus = "Đang sử dụng";
      const updatedUnit: UnitRow = {
        ...editingUnit,
        packageType: values.packagingName,
        packageLabel: `1 ${values.packagingName} (${fmt(Number(values.initialQuantity))} ${editingUnit.unitName})`,
        initialPcs: Number(values.initialQuantity),
        currentPcs: remaining,
        status: nextStatus,
        location: { zone: values.zone, rack: values.rack || undefined },
      };

      setWorkspace((previous) => ({
        ...previous,
        register: previous.register.map((unit) => unit.id === updatedUnit.id ? updatedUnit : unit),
      }));
      setDetail(updatedUnit);
      setEditingUnit(null);
      editUnitForm.resetFields();
      message.success(`Đã cập nhật kiện ${updatedUnit.id}.`);
    } catch (error: any) {
      if (!error?.errorFields) message.error(error?.message || "Không thể cập nhật kiện.");
    } finally {
      setIsSavingUnitEdit(false);
    }
  };

  const unitsBySku = useMemo(() => {
    const index = new Map<string, UnitRow[]>();
    workspace.register.forEach((unit) => {
      const items = index.get(unit.skuName);
      if (items) items.push(unit);
      else index.set(unit.skuName, [unit]);
    });
    return index;
  }, [workspace.register]);

  const activeUnitCountBySku = useMemo(() => new Map(
    [...unitsBySku].map(([sku, units]) => [sku, units.filter(
      unit => unit.status !== "Đã hết" && unit.status !== "Đã tách",
    ).length]),
  ), [unitsBySku]);

  const packedSummary = useMemo(() => summarizePackedInventory(workspace.packedInventory), [workspace.packedInventory]);
  const packedBySku = packedSummary.quantityBySku;
  const packedComboBySku = packedSummary.comboCountBySku;
  // Out-of-stock SKUs leave the catalog automatically. Either way a SKU holding
  // units returns by itself, so stock being managed can never be out of sight.
  const skuHoldsStock = useCallback(
    (sku: string) => (activeUnitCountBySku.get(sku) || 0) > 0 || (packedBySku.get(sku) || 0) > 0,
    [activeUnitCountBySku, packedBySku],
  );
  const { managedCatalog, hiddenCatalog } = useMemo(() => {
    const hiddenSet = new Set(workspace.hiddenSkus);
    const managedCatalog: CatalogItem[] = [];
    const hiddenCatalog: CatalogItem[] = [];
    workspace.catalog.forEach((item) => {
      if (skuHoldsStock(item.sku)) managedCatalog.push(item);
      else if (Number(item.stock || 0) <= 0) return;
      else if (hiddenSet.has(item.sku)) hiddenCatalog.push(item);
      else managedCatalog.push(item);
    });
    return { managedCatalog, hiddenCatalog };
  }, [workspace.catalog, workspace.hiddenSkus, skuHoldsStock]);
  const filterCatalog = useCallback((items: CatalogItem[]) => {
    const term = normalizeSearch(search);
    if (!term) return items;
    return items.filter((item) => {
      const skuNorm = normalizeSearch(item.sku);
      const nameNorm = normalizeSearch(item.variantName);
      const groupNorm = normalizeSearch(item.productGroup);
      const colorNorm = normalizeSearch(item.color || "");
      return (
        skuNorm.includes(term) ||
        nameNorm.includes(term) ||
        groupNorm.includes(term) ||
        colorNorm.includes(term)
      );
    });
  }, [search]);
  const matchingSkus = useMemo(() => filterCatalog(managedCatalog), [filterCatalog, managedCatalog]);
  const isViewingHiddenCatalog = isCatalogManaging && catalogManageView === "hidden";
  const listedSkus = useMemo(
    () => (isViewingHiddenCatalog ? filterCatalog(hiddenCatalog) : matchingSkus),
    [isViewingHiddenCatalog, filterCatalog, hiddenCatalog, matchingSkus],
  );
  const allocationGaps = useMemo(() =>
    managedCatalog
      .map((item) => {
        const allocation = summarizeHandlingUnitAllocation(
          Number(item.stock || 0), unitsBySku.get(item.sku) || [], packedBySku.get(item.sku) || 0,
        );
        return {
          ...item,
          missingQuantity: allocation.unallocatedQuantity,
        };
      })
      .filter((item) => item.missingQuantity > 0)
      .sort((a, b) => b.missingQuantity - a.missingQuantity),
  [managedCatalog, unitsBySku, packedBySku]);
  const allocationGapBySku = useMemo(
    () => new Map(allocationGaps.map((item) => [item.sku, item.missingQuantity])),
    [allocationGaps],
  );
  const unitsByLocation = useMemo(() => {
    const index = new Map<string, UnitRow[]>();
    workspace.register.forEach((unit) => {
      const code = unit.location?.zone || "";
      const items = index.get(code);
      if (items) items.push(unit);
      else index.set(code, [unit]);
    });
    return index;
  }, [workspace.register]);

  const openedUnitBySkuAndCategory = useMemo(() => {
    const index = new Map<string, UnitRow>();
    workspace.register.forEach((unit) => {
      if (unit.status !== "Đang sử dụng" && unit.status !== "Chờ kiểm") return;
      const category = getPackageCategory(unit.packageType);
      if (category === "LE") return;
      const key = `${unit.skuName.toUpperCase()}::${category}`;
      if (!index.has(key)) index.set(key, unit);
    });
    return index;
  }, [workspace.register]);

  const getIndexedConflict = (unit: UnitRow) => {
    const pendingConflict = workspace.register.find((candidate) =>
      candidate.id.toUpperCase() !== unit.id.toUpperCase()
      && candidate.skuName.toUpperCase() === unit.skuName.toUpperCase()
      && candidate.status === "Chờ kiểm",
    );
    if (pendingConflict) return pendingConflict;
    const category = getPackageCategory(unit.packageType);
    if (category === "LE") return null;
    const conflict = openedUnitBySkuAndCategory.get(
      `${unit.skuName.toUpperCase()}::${category}`,
    );
    return conflict && conflict.id.toUpperCase() !== unit.id.toUpperCase()
      ? conflict
      : null;
  };

  // Nhóm SKU theo productGroup: Cha → Con (màu)
  const skuGroups = useMemo(() => {
    const groups: Array<{
      groupName: string;
      children: typeof listedSkus;
      withdrawnQuantity: number;
      lastWithdrawalAt: number;
    }> = [];
    const skuByUnitCode = new Map(
      workspace.register.map((unit) => [
        unit.id.trim().toUpperCase(),
        unit.skuName,
      ]),
    );
    const withdrawnBySku = new Map<string, number>();
    const lastWithdrawalBySku = new Map<string, number>();
    workspace.recentTransactions.forEach((transaction) => {
      if (!isWithdrawalTransaction(transaction)) return;
      const sku = String(
        transaction?.sku ||
          skuByUnitCode.get(
            String(transaction?.unitId || "").trim().toUpperCase(),
          ) ||
          "",
      ).trim();
      if (!sku) return;
      withdrawnBySku.set(
        sku,
        (withdrawnBySku.get(sku) || 0) +
          Math.abs(Number(transaction?.quantity || 0)),
      );
      lastWithdrawalBySku.set(
        sku,
        Math.max(
          lastWithdrawalBySku.get(sku) || 0,
          new Date(transaction?.createdAt || 0).getTime() || 0,
        ),
      );
    });
    const map = new Map<string, typeof listedSkus>();
    listedSkus.forEach((item) => {
      const key = item.productGroup || "Khác";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    });
    map.forEach((children, groupName) => {
      const sortedChildren = [...children].sort((a, b) => {
        const quantityDifference =
          (withdrawnBySku.get(b.sku) || 0) -
          (withdrawnBySku.get(a.sku) || 0);
        if (quantityDifference !== 0) return quantityDifference;
        const recencyDifference =
          (lastWithdrawalBySku.get(b.sku) || 0) -
          (lastWithdrawalBySku.get(a.sku) || 0);
        if (recencyDifference !== 0) return recencyDifference;
        return a.sku.localeCompare(b.sku, "vi", { numeric: true, sensitivity: "base" });
      });
      groups.push({
        groupName,
        children: sortedChildren,
        withdrawnQuantity: sortedChildren.reduce(
          (total, item) => total + (withdrawnBySku.get(item.sku) || 0),
          0,
        ),
        lastWithdrawalAt: sortedChildren.reduce(
          (latest, item) => Math.max(latest, lastWithdrawalBySku.get(item.sku) || 0),
          0,
        ),
      });
    });
    return groups.sort((a, b) => {
      const quantityDifference = b.withdrawnQuantity - a.withdrawnQuantity;
      if (quantityDifference !== 0) return quantityDifference;
      const recencyDifference = b.lastWithdrawalAt - a.lastWithdrawalAt;
      if (recencyDifference !== 0) return recencyDifference;
      return a.groupName.localeCompare(b.groupName, "vi", { numeric: true, sensitivity: "base" });
    });
  }, [listedSkus, workspace.register, workspace.recentTransactions]);

  const closeCatalogManaging = () => {
    setIsCatalogManaging(false);
    setCatalogManageView("managed");
    setCatalogSelection([]);
  };

  const toggleCatalogSelection = (groupName: string) => {
    setCatalogSelection((prev) => (prev.includes(groupName)
      ? prev.filter((name) => name !== groupName)
      : [...prev, groupName]));
  };

  // A row stands for the whole product, even when search narrows its colors.
  const submitCatalogVisibility = async () => {
    const hidden = catalogManageView === "managed";
    const source = hidden ? managedCatalog : hiddenCatalog;
    const skus = source
      .filter((item) => catalogSelection.includes(item.productGroup || "Khác"))
      .map((item) => item.sku);
    if (skus.length === 0) return;
    setIsSavingCatalogVisibility(true);
    try {
      const res = await window.electronAPI.handlingUnits.setHiddenSkus({ skus, hidden });
      if (!res?.success || !res.data) throw new Error(res?.error || "Không lưu được danh mục SKU.");
      const hiddenSkus = res.data.hiddenSkus;
      setWorkspace((prev) => ({ ...prev, hiddenSkus }));
      setCatalogSelection([]);
      message.success(hidden ? `Đã ẩn ${skus.length} SKU khỏi quản lý kiện.` : `Đã khôi phục ${skus.length} SKU.`);
    } catch (error: any) {
      message.error(error?.message || "Không lưu được danh mục SKU.");
    } finally {
      setIsSavingCatalogVisibility(false);
    }
  };

  const toggleGroup = (groupName: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupName]: !prev[groupName] }));
  };

  const chooseSku = (sku: string) => {
    setSelectedSku(sku);
    // Tự mở nhóm cha khi chọn SKU
    const parentGroup = workspace.catalog.find(
      (c) => c.sku === sku,
    )?.productGroup;
    if (parentGroup) {
      setOpenGroups((prev) => ({ ...prev, [parentGroup]: true }));
    }
  };

  const selected = useMemo(() => {
    if (matchingSkus.length === 0) return null;
    const found = matchingSkus.find((item) => item.sku === selectedSku);
    return found || matchingSkus[0];
  }, [matchingSkus, selectedSku]);
  const selectedUnits = useMemo(
    () => (selected ? unitsBySku.get(selected.sku) || [] : []),
    [selected, unitsBySku],
  );
  const orderedSelectedUnits = useMemo(() => {
    const pickView = (unit: UnitRow) => ({ code: unit.id, quantity: unit.currentPcs, createdAt: unit.createdAt,
      status: unit.status === "Đang sử dụng" ? "opened" : unit.status === "Nguyên niêm phong" ? "sealed" : unit.status });
    return [...selectedUnits].sort((a, b) => compareHandlingUnitPickOrder(pickView(a), pickView(b)));
  }, [selectedUnits]);
  const activeSelectedUnits = useMemo(
    () => orderedSelectedUnits.filter(
      (unit) => unit.status !== "Đã hết" && unit.status !== "Đã tách",
    ),
    [orderedSelectedUnits],
  );
  const displaySequenceByUnitId = useMemo(() => {
    // Keep physical identities across depletion, filters and pick reordering.
    // Include completed packages so their history keeps the same label number.
    return buildHandlingUnitSequenceMap(workspace.register);
  }, [workspace.register]);
  const selectedStats = useMemo(
    () =>
      selectedUnits.reduce(
        (stats, unit) => {
          stats.allocated += unit.currentPcs;
          if (unit.status === "Nguyên niêm phong") stats.sealed += 1;
          else if (unit.status === "Đang sử dụng") stats.opened += 1;
          else if (unit.status === "Chờ kiểm") stats.pendingCheck += 1;
          else if (unit.status === "Đã hết") stats.empty += 1;
          else if (unit.status === "Đã tách") stats.split += 1;
          return stats;
        },
        { allocated: 0, sealed: 0, opened: 0, pendingCheck: 0, empty: 0, split: 0 },
      ),
    [selectedUnits],
  );
  const sealedCount = selectedStats.sealed;
  const openedCount = selectedStats.opened;
  const pendingCheckCount = selectedStats.pendingCheck;
  const emptyCount = selectedStats.empty;
  const splitCount = selectedStats.split;
  const activeSequenceCount = activeSelectedUnits.length;
  const selectedAllocation = useMemo(() => summarizeHandlingUnitAllocation(
    Number(selected?.stock || 0), selectedUnits, packedBySku.get(selected?.sku || "") || 0,
  ), [selected, selectedUnits, packedBySku]);
  const selectedPackedStock = useMemo(() => packedStockForSku(workspace.packedInventory, selected?.sku || ""),
    [workspace.packedInventory, selected?.sku]);
  const selectedPackedComboCount = selected ? Number(packedComboBySku.get(selected.sku) || 0) : 0;

  const displayedUnits = useMemo(() => {
    if (statusFilter === "all")
      return activeSelectedUnits;
    return orderedSelectedUnits.filter((u) => u.status === statusFilter);
  }, [orderedSelectedUnits, activeSelectedUnits, statusFilter]);

  useEffect(() => {
    setVisibleUnitLimit(100);
  }, [selected?.sku, statusFilter]);

  const visibleUnits = useMemo(
    () => displayedUnits.slice(0, visibleUnitLimit),
    [displayedUnits, visibleUnitLimit],
  );

  // Index history once instead of re-scanning every transaction for every
  // handling unit when calculating the end-of-shift checklist.
  const transactionsByUnitId = useMemo(() => {
    const index = new Map<string, any[]>();
    workspace.recentTransactions.forEach((transaction) => {
      const code = String(transaction?.unitId || "").trim().toUpperCase();
      if (!code) return;
      const entries = index.get(code);
      if (entries) entries.push(transaction);
      else index.set(code, [transaction]);
    });
    return index;
  }, [workspace.recentTransactions]);

  const shiftCheckCandidates = useMemo<ShiftCheckCandidate[]>(() => {
    const todayKey = workspace.shiftCheckPolicy?.date || localDayKey(new Date());
    const outstanding = new Map((workspace.shiftCheckPolicy?.outstanding || []).map((entry) => [entry.code, entry]));
    // Admin may limit the count to selected products; null keeps every product.
    const scopeIds = workspace.shiftCheckPolicy?.checkProductIds;
    const checkScope = Array.isArray(scopeIds) ? new Set(scopeIds.map(Number)) : null;
    const exemptCodes = new Set(workspace.shiftCheckPolicy?.exemptCodes || []);
    const packedCandidates: ShiftCheckCandidate[] = workspace.packedInventory.flatMap(lot => {
      const code = `PACKED:${lot.assignmentId}`.toUpperCase();
      const duty = outstanding.get(code);
      if (!duty) return [];
      return [{ packed: true, unit: { id: code, skuName: lot.components.map(component => `${component.quantity} ${component.sku}`).join(' + '), variantName: lot.code, packageType: 'Combo đóng sẵn', unitName: 'combo', status: 'Đóng sẵn', initialPcs: 100000, currentPcs: Math.max(0, lot.packedQty - (lot.issuedQty || 0)), updatedAt: lot.updatedAt }, withdrawalCount: 0, withdrawnQuantity: 0, lastWithdrawalAt: new Date(duty.requiredAt).getTime() }];
    });
    return workspace.register
      .map((unit) => {
        if (!["Đang sử dụng", "opened", "Chờ kiểm", "pending_check"].includes(unit.status)) return null;
        if (checkScope && unit.productId != null && !checkScope.has(Number(unit.productId))) return null;
        const code = unit.id.trim().toUpperCase();
        const obligation = outstanding.get(code);
        const history = transactionsByUnitId.get(unit.id.trim().toUpperCase()) || [];
        const isPendingCheck = unit.status === "Chờ kiểm" || unit.status === "pending_check";
        // Still above the level set for this product: no count due yet.
        if (!isPendingCheck && exemptCodes.has(code)) return null;
        const latestCompletedCheck = history
          .filter(item => isCompletedCheckTransaction(item))
          .reduce(
            (latest, item) =>
              Math.max(latest, new Date(item.createdAt || 0).getTime() || 0),
            0,
          );
        const withdrawals = history.filter((item) => {
          const createdAt = new Date(item.createdAt || 0).getTime() || 0;
          return (
            isWithdrawalTransaction(item) &&
            createdAt > latestCompletedCheck &&
            (isPendingCheck || localDayKey(item.createdAt) === todayKey)
          );
        });
        const transferAfterCheck = history.some(item =>
          /^(gộp kiện - chuyển đi|gộp hàng hoàn - chuyển đi|nhận gộp kiện|nhận gộp hàng hoàn)/i.test(String(item.type || ""))
          && new Date(item.createdAt || 0).getTime() > latestCompletedCheck
          && localDayKey(item.createdAt) === todayKey,
        );
        // Only an opened physical package or an explicit pending final count
        // belongs here. Historic duties never bring sealed/empty rows back.
        // Opened status alone never creates a daily check. A later movement
        // reopens the check; explicit pending and durable real duties remain.
        const initialQuantity = isReturnHandlingUnit(unit)
          ? Number(unit.initialPcs) : capacityForUnit(unit);
        const currentQuantity = Number(unit.currentPcs);
        const hasReducedBalance = Number.isFinite(initialQuantity) && Number.isFinite(currentQuantity)
          ? currentQuantity < initialQuantity
          : true;
        // A full-capacity row can retain the legacy "opened" status after a
        // sync. It is not the physical bag currently being used, so only a
        // reduced opened bag (or an explicit pending check) enters this list.
        if (!isPendingCheck && !hasReducedBalance && !obligation?.requiresPhysicalCheck && !transferAfterCheck) return null;
        if (!isPendingCheck && !obligation && withdrawals.length === 0 && !transferAfterCheck) return null;
        if (!isPendingCheck && latestCompletedCheck > 0
            && (!obligation || latestCompletedCheck >= Date.parse(obligation.requiredAt))
            && withdrawals.length === 0 && !transferAfterCheck) return null;
        return {
          unit,
          withdrawalCount: withdrawals.length,
          withdrawnQuantity: withdrawals.reduce(
            (total, item) => total + Math.abs(Number(item.quantity || 0)),
            0,
          ),
          lastWithdrawalAt: withdrawals.reduce(
            (latest, item) =>
              Math.max(latest, new Date(item.createdAt || 0).getTime() || 0),
            obligation ? new Date(obligation.requiredAt).getTime() : isPendingCheck ? new Date(unit.updatedAt || 0).getTime() || 0 : 0,
          ),
        };
      })
      .filter((item): item is ShiftCheckCandidate => Boolean(item))
      .concat(packedCandidates)
      .sort((a, b) => b.lastWithdrawalAt - a.lastWithdrawalAt);
  }, [workspace.register, workspace.packedInventory, workspace.shiftCheckPolicy, transactionsByUnitId]);

  const shiftScopeProducts = useMemo(() => {
    const products = new Map<number, { productId: number; name: string; openedCount: number; packageSize?: number }>();
    managedCatalog.forEach((item) => {
      if (item.productId != null && !products.has(item.productId)) {
        products.set(item.productId, { productId: item.productId, name: item.productGroup, openedCount: 0 });
      }
    });
    workspace.register.forEach((unit) => {
      const product = unit.productId != null ? products.get(unit.productId) : undefined;
      if (product && ["Đang sử dụng", "opened", "Chờ kiểm", "pending_check"].includes(unit.status)) {
        product.openedCount += 1;
        const size = isReturnHandlingUnit(unit) ? Number(unit.initialPcs) : capacityForUnit(unit);
        if (Number.isFinite(size) && size > (product.packageSize || 0)) product.packageSize = size;
      }
    });
    return [...products.values()].sort((a, b) => b.openedCount - a.openedCount || a.name.localeCompare(b.name, "vi"));
  }, [managedCatalog, workspace.register]);

  const mandatoryShiftCheckCandidates = useMemo(
    () => shiftCheckCandidates.filter(({ unit }) => unit.status === "Chờ kiểm" || unit.status === "pending_check"),
    [shiftCheckCandidates],
  );

  // Keep the reference count/revision captured when opening the form. A live
  // workspace refresh must not silently change what the employee is counting.
  const identifiedShiftCheckCandidates = useMemo(() => identifyShiftCandidates(
    shiftCheckCandidates, workspace.register, workspace.catalog,
  ), [shiftCheckCandidates, workspace.register, workspace.catalog]);
  // Count across all products, at most 100 per request (the IPC limit).
  // View filters never reduce the batch that must be counted and submitted.
  const allShiftCheckCandidates = scopeShiftCandidates(identifiedShiftCheckCandidates, "all");
  const shiftCheckBatchCandidates = shiftCheckFocusCode
    ? shiftCheckSnapshot
    : scopeShiftCandidates(showShiftCheckModal ? shiftCheckSnapshot : identifiedShiftCheckCandidates, "all").slice(0, 100);
  const shiftCheckFamilies = [...new Set([
    ...(shiftCheckFamily === "all" ? [] : [shiftCheckFamily]),
    ...shiftCheckBatchCandidates.flatMap(item => item.productGroup ? [item.productGroup] : []),
  ])].sort();
  const visibleShiftCheckCandidates = shiftCheckFocusCode
    ? shiftCheckBatchCandidates
    : scopeShiftCandidates(shiftCheckBatchCandidates, shiftCheckFamily);
  const canEditShiftScope = isAdmin || (workspace.shiftCheckPolicy?.scopeEditors || []).includes(String(user?.username || "").trim().toLowerCase());
  const canPerformUnitCheck = isAdmin || user?.role === 'manager' || (user?.role === 'staff' && user.username === workspace.shiftCheckPolicy?.assignedTo);
  // Staff and managers count only from the opening time; the server enforces the same rule.
  const shiftCheckOpensAt = workspace.shiftCheckPolicy?.checkOpensAt;
  const [shiftCheckClock, setShiftCheckClock] = useState(() => Date.now());
  useEffect(() => {
    const wait = shiftCheckOpensAt ? Date.parse(shiftCheckOpensAt) - Date.now() : 0;
    if (!(wait > 0)) return;
    const timer = window.setTimeout(() => setShiftCheckClock(Date.now()), wait + 500);
    return () => window.clearTimeout(timer);
  }, [shiftCheckOpensAt]);
  const isShiftCheckWindowOpen = isAdmin || !shiftCheckOpensAt || shiftCheckClock >= Date.parse(shiftCheckOpensAt);
  // Besides packages, the evening end-of-shift check holds the day's 5 random
  // pre-packed combos (any packer). Only that day's checker and managers count
  // them (same rule as the backend); a miss is fined with the shift.
  const countsAllCombos = isAdmin || user?.role === "manager" || (user?.role === "staff" && user.username === workspace.shiftCheckPolicy?.assignedTo);
  const comboShift = usePackedComboCheck({
    enabled: Boolean(user?.username) && countsAllCombos && workspace.shiftCheckPolicy?.currentShift !== "midday",
    refreshToken: workspace.packedInventory,
  });
  const comboShiftCount = comboShift.rows.length;
  const shiftCheckClosedMessage = () => message.info(`Chưa đến giờ kiểm cuối ca. Mở kiểm lúc ${new Date(shiftCheckOpensAt || Date.now()).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" })}.`);

  const shiftCheckEnteredCount = shiftCheckBatchCandidates.filter(({ unit }) => {
    const actual = shiftCheckDrafts[unit.id]?.actualQuantity;
    return actual !== null && actual !== undefined;
  }).length;
  const canSubmitShiftCheck = canPerformUnitCheck && shiftCheckBatchCandidates.length > 0 && shiftCheckBatchCandidates.every(({ unit }) => {
    const draft = shiftCheckDrafts[unit.id];
    const actual = draft?.actualQuantity;
    if (actual === null || actual === undefined || !Number.isSafeInteger(actual) || actual < 0 || actual > unit.initialPcs) return false;
    if (actual !== unit.currentPcs && (!draft.reason || (draft.reason === "Khác" && !draft.note.trim()))) return false;
    return true;
  });

  const openShiftCheck = (scope: "all" | "mandatory" = "all") => {
    const withCombos = scope === "all" && comboShiftCount > 0;
    // Only combos to count (no units, outside the unit window, or not the unit assignee).
    const openCombosOnly = () => {
      setShiftCheckScope("all");
      setShiftCheckFocusCode(null);
      setShiftCheckSnapshot([]);
      setShiftCheckDrafts({});
      setShiftCheckFamily("all");
      setShiftCheckKind("all");
      setShiftCheckView("pending");
      setShowShiftCheckModal(true);
    };
    if (scope === "all" && !isShiftCheckWindowOpen) {
      if (withCombos) openCombosOnly(); else shiftCheckClosedMessage();
      return;
    }
    // Nothing to count, or not the assignee: show today's completed counts instead.
    const openHistory = () => {
      setShiftCheckScope("all");
      setShiftCheckFocusCode(null);
      setShiftCheckSnapshot([]);
      setShiftCheckDrafts({});
      setShiftCheckView("history");
      setShowShiftCheckModal(true);
    };
    if (!canPerformUnitCheck) {
      if (withCombos) openCombosOnly();
      else if (scope === "all") openHistory();
      else message.info('Chỉ người được phân công hôm nay hoặc quản lý được chốt kiểm kiện.');
      return;
    }
    const candidates = scope === "mandatory"
      ? mandatoryShiftCheckCandidates
      : shiftCheckCandidates;
    const identified = identifyShiftCandidates(candidates, workspace.register, workspace.catalog);
    if (scopeShiftCandidates(identified, "all").length === 0) {
      if (withCombos) { openCombosOnly(); return; }
      if (scope === "all") { openHistory(); return; }
      message.info(
        scope === "mandatory"
          ? "Không có kiện nào đang chờ kiểm."
          : "Không có biến động mới hoặc kiện chờ kiểm cần đối chiếu.",
      );
      return;
    }
    setShiftCheckScope(scope);
    setShiftCheckFocusCode(null);
    setShiftCheckKind("all");
    setShiftCheckView("pending");
    // The end-of-shift modal is a cross-product review.  It must always open
    // on the complete list instead of inheriting the product family currently
    // selected behind the modal (which could silently leave it on e.g. Decor).
    const initialFamily = "all";
    setShiftCheckFamily(initialFamily);
    setShiftCheckSnapshot(identified);
    setShiftCheckDrafts(
      Object.fromEntries(
        candidates.map(({ unit }) => [
          unit.id,
          // The expected balance is reference-only. Never prefill the physical count.
          { actualQuantity: null, reason: "", note: "" },
        ]),
      ),
    );
    shiftCheckRequestIdRef.current = `HU-SHIFT-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    shiftCheckOpenedAtRef.current = new Date().toISOString();
    setShowShiftCheckModal(true);
  };

  const todayShiftChecks = useMemo(
    () => shiftChecksOnDay(workspace.recentTransactions, workspace.shiftCheckPolicy?.date || localDayKey(new Date())),
    [workspace.recentTransactions, workspace.shiftCheckPolicy?.date],
  );
  const describeShiftHistoryUnit = (code: string) => {
    if (code.startsWith("PACKED:")) return { name: "Combo đóng gói sẵn", unitName: "combo" };
    const unit = workspace.register.find((item) => item.id.trim().toUpperCase() === code);
    const product = unit ? workspace.catalog.find((item) => item.sku === unit.skuName) : undefined;
    return { name: product?.variantName || unit?.skuName || "", unitName: unit?.unitName || "gói" };
  };

  const openShiftCheckForUnit = (unit: UnitRow) => {
    if (!canPerformUnitCheck) { message.info('Chỉ người được phân công hôm nay hoặc quản lý được chốt kiểm kiện.'); return; }
    // A package waiting for its final count may be closed out at any time.
    if (!isShiftCheckWindowOpen && unit.status !== "Chờ kiểm" && unit.status !== "pending_check") { shiftCheckClosedMessage(); return; }
    if (!canRecheckHandlingUnit(unit.status)) {
      message.info("Kiện này đã hết hoặc đã tách, không còn hoạt động để kiểm lại.");
      return;
    }
    const candidate = shiftCheckCandidates.find((entry) => entry.unit.id === unit.id) || { unit, withdrawalCount: 0, withdrawnQuantity: 0, lastWithdrawalAt: 0 };
    setShiftCheckScope("all");
    setShiftCheckFocusCode(unit.id);
    setShiftCheckView("pending");
    setShiftCheckSnapshot(identifyShiftCandidates([{ ...candidate, unit: { ...unit } }], workspace.register, workspace.catalog));
    shiftCheckRequestIdRef.current = `HU-SHIFT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setShiftCheckDrafts({
      // Require the assignee to count this package instead of confirming the software balance.
      [unit.id]: { actualQuantity: null, reason: "", note: "" },
    });
    setShowShiftCheckModal(true);
  };

  const updateShiftCheckDraft = (
    code: string,
    patch: Partial<ShiftCheckDraft>,
  ) => {
    setShiftCheckDrafts((previous) => ({
      ...previous,
      [code]: { ...previous[code], ...patch },
    }));
  };

  const submitShiftCheck = async ({ keepOpen = false }: { keepOpen?: boolean } = {}) => {
    if (isSubmittingShiftCheck || !canPerformUnitCheck || shiftCheckBatchCandidates.length === 0) return false;
    try {
      const items = shiftCheckBatchCandidates.map(({ unit }) => {
        const draft = shiftCheckDrafts[unit.id];
        if (draft?.actualQuantity === null || draft?.actualQuantity === undefined) {
          throw new Error(`Hãy nhập tồn thực tế của kiện ${unit.id}.`);
        }
        const actualQuantity = Number(draft?.actualQuantity);
        if (!Number.isSafeInteger(actualQuantity) || actualQuantity < 0) {
          throw new Error(`Hãy nhập tồn thực tế của kiện ${unit.id}.`);
        }
        if (actualQuantity > unit.initialPcs) {
          throw new Error(
            `Tồn thực tế kiện ${unit.id} không thể lớn hơn ${fmt(unit.initialPcs)}.`,
          );
        }
        const variance = actualQuantity - unit.currentPcs;
        if (variance !== 0 && !draft?.reason) {
          throw new Error(`Hãy chọn lý do chênh lệch của kiện ${unit.id}.`);
        }
        if (variance !== 0 && draft.reason === "Khác" && !draft.note.trim()) {
          throw new Error(`Hãy nhập ghi chú cho kiện ${unit.id}.`);
        }
        return {
          code: unit.id,
          expectedQuantity: unit.currentPcs,
          expectedUpdatedAt: unit.updatedAt,
          actualQuantity,
          reason: draft?.reason || "",
          note: draft?.note || "",
        };
      });

      setIsSubmittingShiftCheck(true);
      const response = await window.electronAPI?.handlingUnits?.finalizeShiftCheck({
        items,
        shift: workspace.shiftCheckPolicy?.currentShift,
        idempotencyKey: shiftCheckRequestIdRef.current,
        // Completing the whole list closes this shift for the day.
        fullChecklist: !shiftCheckFocusCode && shiftCheckScope === "all",
        snapshotAt: shiftCheckOpenedAtRef.current,
      });
      if (!response?.success) {
        throw new Error(response?.error || "Không thể hoàn tất kiểm cuối ca.");
      }
      const resultByCode = new Map(
        (response.data?.items || []).map((item: any) => [item.code, item]),
      );
      setWorkspace((previous) => ({
        ...previous,
        register: previous.register.map((unit) => {
          const result: any = resultByCode.get(unit.id);
          if (!result) return unit;
          return {
            ...unit,
            currentPcs: result.actualQuantity,
            status: result.status === 'sealed' ? 'Nguyên niêm phong' : result.actualQuantity === 0 ? "Đã hết" : "Đang sử dụng",
          };
        }),
      }));
      const varianceCount = items.filter(
        (item) => item.actualQuantity !== item.expectedQuantity,
      ).length;
      message.success(
        varianceCount > 0
          ? `Đã kiểm ${items.length} mục; chênh lệch đã cập nhật vào tồn phần mềm.`
          : `Đã kiểm khớp ${items.length} kiện cuối ca.`,
      );
      if (!keepOpen) setShowShiftCheckModal(false);
      setShiftCheckDrafts({});
      setShiftCheckFocusCode(null);
      setShiftCheckSnapshot([]);
      void loadWorkspace(true);
      return true;
    } catch (error: any) {
      message.error(error?.message || "Không thể hoàn tất kiểm cuối ca.");
      return false;
    } finally {
      setIsSubmittingShiftCheck(false);
    }
  };
  const shiftCheckIncludesCombos = !shiftCheckFocusCode && shiftCheckScope === "all" && comboShiftCount > 0;
  const shiftCheckTotal = shiftCheckBatchCandidates.length + (shiftCheckIncludesCombos ? comboShift.summary.total : 0);
  const shiftCheckEnteredTotal = shiftCheckEnteredCount + (shiftCheckIncludesCombos ? comboShift.summary.entered : 0);
  const canSubmitCombinedCheck = shiftCheckTotal > 0
    && (shiftCheckBatchCandidates.length === 0 || canSubmitShiftCheck)
    && (!shiftCheckIncludesCombos || comboShift.summary.canSubmit);
  // One "Hoàn tất kiểm": units first (existing finalize), then each packer's combos.
  const submitCombinedCheck = async () => {
    if (!shiftCheckIncludesCombos) { await submitShiftCheck(); return; }
    if (!canSubmitCombinedCheck || isSubmittingShiftCheck) return;
    if (shiftCheckBatchCandidates.length > 0 && !(await submitShiftCheck({ keepOpen: true }))) return;
    setIsSubmittingShiftCheck(true);
    try {
      const result = await comboShift.submitAll();
      if (result.errors.length) {
        message.error({ content: <div>{result.sent ? `Đã nộp ${result.sent} combo. ` : ""}Chưa nộp được:<br />{result.errors.map(line => <span key={line}>{line}<br /></span>)}</div>, duration: 8 });
        return;
      }
      message.success(`Đã nộp kiểm ${result.sent} combo đóng sẵn ngẫu nhiên.`);
      setShowShiftCheckModal(false);
      void loadWorkspace(true);
    } finally {
      setIsSubmittingShiftCheck(false);
    }
  };

  const watchAllocSku = Form.useWatch("sku", allocationForm);
  const watchAllocMethod =
    Form.useWatch("packageMethod", allocationForm) || "TAI";
  const watchAllocCount = Form.useWatch("packageCount", allocationForm) ?? 1;
  const watchAllocFactor =
    Form.useWatch("conversionFactor", allocationForm) ?? 1200;
  const watchAllocLooseQty = Form.useWatch("looseQty", allocationForm) ?? 50;
  const watchAllocRemainder = Form.useWatch("includeLooseRemainder", allocationForm) === true;

  const currentAllocProduct = useMemo(() => {
    const targetSku = watchAllocSku || selected?.sku;
    return (
      workspace.catalog.find((c) => c.sku === targetSku) ||
      selected ||
      workspace.catalog[0]
    );
  }, [workspace.catalog, watchAllocSku, selected]);

  const currentAllocSpec = useMemo(
    () => latestPackagingSpec(
      workspace.packagingSpecs,
      currentAllocProduct?.sku,
      watchAllocMethod,
    ),
    [workspace.packagingSpecs, currentAllocProduct?.sku, watchAllocMethod],
  );
  const currentAllocUnitName = String(
    normalizeUnitName(currentAllocProduct?.unitName).includes("hop")
      ? currentAllocProduct?.unitName
      : currentAllocSpec?.baseUnit || currentAllocProduct?.unitName || "Gói",
  ).trim() || "Gói";

  const currentAllocAllocated = useMemo(() => {
    if (!currentAllocProduct) return 0;
    return summarizeHandlingUnitAllocation(
      Number(currentAllocProduct.stock || 0), unitsBySku.get(currentAllocProduct.sku) || [],
      packedBySku.get(currentAllocProduct.sku) || 0,
    ).allocatedQuantity;
  }, [currentAllocProduct, unitsBySku, packedBySku]);

  const currentAllocDifference = useMemo(() => {
    if (!currentAllocProduct) return 0;
    return currentAllocAllocated - Number(currentAllocProduct.stock || 0);
  }, [currentAllocProduct, currentAllocAllocated]);
  const currentAllocAvailable = Math.max(0, -currentAllocDifference);

  const baseCalculatedQuantity = useMemo(() => {
    if (watchAllocMethod === "LE") {
      return Math.max(1, Number(watchAllocLooseQty || 0));
    }
    return (
      Math.max(1, Number(watchAllocCount || 0)) *
      Math.max(1, Number(watchAllocFactor || 0))
    );
  }, [watchAllocMethod, watchAllocCount, watchAllocFactor, watchAllocLooseQty]);
  const availableLooseRemainder = watchAllocMethod === "LE" ? 0
    : looseRemainderForAllocation(currentAllocAvailable, baseCalculatedQuantity, Number(watchAllocFactor), true);
  const includedLooseRemainder = watchAllocRemainder ? availableLooseRemainder : 0;
  const totalCalculatedQuantity = baseCalculatedQuantity + includedLooseRemainder;

  const allocateUnits = async () => {
    try {
      if (isAllocating) return;
      setIsAllocating(true);
      const values = await allocationForm.validateFields();
      const targetSku =
        workspace.catalog.find((c) => c.sku === values.sku) || selected;
      if (!targetSku) throw new Error("Vui lòng chọn mã SKU / sản phẩm.");

      const method = values.packageMethod || "TAI";
      const spec = latestPackagingSpec(workspace.packagingSpecs, targetSku.sku, method);
      const unitName = String(
        normalizeUnitName(targetSku.unitName).includes("hop")
          ? targetSku.unitName
          : spec?.baseUnit || targetSku.unitName || "Gói",
      ).trim() || "Gói";
      const zone = values.zone || "A1";
      const rack = values.rack ? String(values.rack).trim() : "";
      const receiptCode = values.receiptCode
        ? String(values.receiptCode).trim()
        : `PNK-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}`;
      const note = values.note ? String(values.note).trim() : "";

      let created: UnitRow[] = [];
      const unitIdentity = {
        productId: targetSku.productId,
        purchaseOrderId: targetSku.purchaseOrderId,
        purchaseItemId: targetSku.purchaseItemId,
        productGroup: targetSku.productGroup,
        variantName: targetSku.variantName,
        color: targetSku.color,
        factory: targetSku.factory,
      };
      const skuPrefix =
        targetSku.sku
          .replace(/[^A-Za-z0-9]/g, "")
          .slice(2, 6)
          .toUpperCase() || "KN";
      const codePrefix = `KN-${skuPrefix}-`;
      const usedCodes = new Set(
        workspace.register.map((unit) => unit.id.trim().toUpperCase()),
      );
      let nextSequence = 1;
      const nextUnitCode = () => {
        let code = "";
        do {
          code = `${codePrefix}${String(nextSequence).padStart(2, "0")}`;
          nextSequence += 1;
        } while (usedCodes.has(code));
        usedCodes.add(code);
        return code;
      };

      if (method === "TAI") {
        const count = Math.max(1, Number(values.packageCount || 1));
        const factor = Math.max(1, Number(values.conversionFactor || spec?.conversionFactor || 1200));
        created = Array.from({ length: count }, () => {
          return {
            ...unitIdentity,
            id: nextUnitCode(),
            receiptCode,
            skuName: targetSku.sku,
            packageType: "Tải dứa",
            packageLabel: `Tải dứa · ${fmt(factor)} ${unitName}`,
            unitName,
            status: "Nguyên niêm phong",
            location: { zone, rack: rack || undefined },
            initialPcs: factor,
            currentPcs: factor,
            note: note || `Tạo kiện tải từ phiếu ${receiptCode}`,
          };
        });
      } else if (method === "THUNG") {
        const count = Math.max(1, Number(values.packageCount || 1));
        const factor = Math.max(1, Number(values.conversionFactor || spec?.conversionFactor || 50));
        created = Array.from({ length: count }, () => {
          return {
            ...unitIdentity,
            id: nextUnitCode(),
            receiptCode,
            skuName: targetSku.sku,
            packageType: "Thùng carton",
            packageLabel: `Thùng carton · ${fmt(factor)} ${unitName}`,
            unitName,
            status: "Nguyên niêm phong",
            location: { zone, rack: rack || undefined },
            initialPcs: factor,
            currentPcs: factor,
            note: note || `Tạo kiện thùng từ phiếu ${receiptCode}`,
          };
        });
      } else {
        // Hàng lẻ
        const qty = Math.max(1, Number(values.looseQty || 1));
        created = [
          {
            ...unitIdentity,
            id: nextUnitCode(),
            receiptCode,
            skuName: targetSku.sku,
            packageType: "Túi lẻ",
            packageLabel: `Hàng túi lẻ · ${fmt(qty)} ${unitName}`,
            unitName,
            status: "Nguyên niêm phong",
            location: { zone: zone || "Hàng lẻ", rack: rack || undefined },
            initialPcs: qty,
            currentPcs: qty,
            note: note || `Túi hàng lẻ từ phiếu ${receiptCode}`,
          },
        ];
      }

      const available = summarizeHandlingUnitAllocation(
        Number(targetSku.stock || 0), unitsBySku.get(targetSku.sku) || [], packedBySku.get(targetSku.sku) || 0,
      ).unallocatedQuantity;
      const remainder = method === "LE" ? 0 : looseRemainderForAllocation(available,
        created.reduce((sum, unit) => sum + unit.currentPcs, 0), Number(values.conversionFactor || spec?.conversionFactor),
        values.includeLooseRemainder === true);
      if (remainder > 0) created.push({
        ...unitIdentity, id: nextUnitCode(), receiptCode, skuName: targetSku.sku,
        packageType: "Túi lẻ", packageLabel: `Hàng túi lẻ · ${fmt(remainder)} ${unitName}`,
        unitName, status: "Nguyên niêm phong", location: { zone, rack: rack || undefined },
        initialPcs: remainder, currentPcs: remainder,
        note: note || `Phân phần dư từ phiếu ${receiptCode}`,
      });
      const totalPcs = created.reduce((s, u) => s + u.currentPcs, 0);
      if (totalPcs > available) {
        throw new Error(`Chỉ còn ${fmt(available)} ${unitName} chưa phân kiện; không thể tạo thêm ${fmt(totalPcs)} ${unitName}. Nếu số kiểm thực tế cao hơn tồn phần mềm, hãy đối chiếu kiểm kho trước.`);
      }
      const nextRegister = [...workspace.register, ...created];

      const createUnits = window.electronAPI?.handlingUnits?.createUnits;
      const saveRegister = window.electronAPI?.handlingUnits?.saveRegister;
      if (!createUnits && !saveRegister) {
        throw new Error("Không kết nối được dịch vụ lưu dữ liệu kiện hàng.");
      }
      const usesIncrementalCreate = Boolean(createUnits);
      const saveResult = createUnits
        ? await createUnits(created)
        : await saveRegister!(nextRegister);
      if (!saveResult?.success) {
        throw new Error(saveResult?.error || "Supabase không lưu được kiện mới.");
      }

      setWorkspace((previous) => ({
        ...previous,
        register: nextRegister,
        recentTransactions: usesIncrementalCreate
          ? previous.recentTransactions
          : [
              ...created.map((u) => ({
                id: `TR-${Date.now()}-${u.id}`,
                unitId: u.id,
                createdAt: new Date().toISOString(),
                type: "Nhập kiện",
                quantity: u.initialPcs,
                note: `Tạo kiện mới ${u.id} (${u.packageLabel}) tại ${zone}`,
              })),
              ...previous.recentTransactions,
            ],
      }));

      message.success(
        `Đã tạo thành công ${created.length} kiện (quy đổi tổng ${fmt(totalPcs)} ${unitName})!`,
      );
      setShowAllocation(false);
      allocationForm.resetFields();
      setPrintUnits(Array.isArray(saveResult.data) ? saveResult.data as UnitRow[] : created);
      void loadWorkspace(true);
    } catch (error: any) {
      if (!error?.errorFields)
        message.error(error?.message || "Không tạo được kiện.");
    } finally {
      setIsAllocating(false);
    }
  };

  const openCreatePackageModal = (targetSku?: string, useAvailable = false) => {
    const skuToUse = targetSku || selected?.sku || workspace.catalog[0]?.sku;
    const product = workspace.catalog.find((item) => item.sku === skuToUse);
    const spec = latestPackagingSpec(workspace.packagingSpecs, skuToUse);
    let method = normalizeUnitName(product?.unitName).includes("hop")
      ? "THUNG"
      : spec
        ? packagingMethodForSpec(spec)
        : "TAI";
    const methodSpec = latestPackagingSpec(workspace.packagingSpecs, skuToUse, method);
    const available = summarizeHandlingUnitAllocation(
      Number(product?.stock || 0), unitsBySku.get(skuToUse || "") || [], packedBySku.get(skuToUse || "") || 0,
    ).unallocatedQuantity;
    const suggestion = suggestHandlingUnitAllocation(available, methodSpec?.conversionFactor || (method === "THUNG" ? 50 : 300));
    if (useAvailable && suggestion.fullPackages === 0) method = "LE";

    allocationForm.setFieldsValue({
      sku: skuToUse,
      packageMethod: method,
      packageCount: useAvailable ? Math.max(1, suggestion.fullPackages) : 1,
      conversionFactor: suggestion.size,
      looseQty: useAvailable && method === "LE" ? Math.min(500, available) : undefined,
      includeLooseRemainder: useAvailable,
      zone: "A1",
    });
    setShowAllocation(true);
  };

  const openQuickCreate = () => {
    // Quét QR là luồng nhập kiện chính; vẫn giữ thêm thủ công cho kiện lẻ.
    setShowLegacyQrEntry(true);
    quickReceivingOperationKeyRef.current = `quick-receive-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setQuickScanLines([]);
    setQuickManualSku(undefined);
    setQuickManualQuantity(undefined);
    setQuickManualSupplierId(undefined);
    setQuickLastCode("");
    setQuickScanError("");
    setQuickReceiptFileName("");
    setQuickReceiptFile(null);
    setQuickCompanyIdBySku({});
    setQuickPriceBySku({});
    void window.electronAPI?.goodsCompanies?.getAll?.().then((result) => {
      if (result?.success) setQuickGoodsCompanies(result.data || []);
    });
    setShowQuickCreate(true);
  };

  const latestQrSuggestion = (sku?: string) => {
    const matches = workspace.packagingSpecs
      .filter((spec) => spec?.sku === sku && spec?.status !== "retired")
      .sort((left, right) => String(left?.lastUsedAt || left?.createdAt || left?.id || "").localeCompare(String(right?.lastUsedAt || right?.createdAt || right?.id || "")));
    return matches[matches.length - 1];
  };

  const openQrSetup = () => {
    void loadWorkspace(true);
    const initialSku = selected?.sku || workspace.catalog[0]?.sku;
    const existingSpec = latestQrSuggestion(initialSku);
    qrSetupForm.setFieldsValue({
      sku: initialSku,
      packagingName: existingSpec?.name || undefined,
      baseUnit: existingSpec?.baseUnit || selected?.unitName || "Gói",
      conversionFactor: existingSpec?.conversionFactor || undefined,
      quantity: 1,
      supplierId: existingSpec?.supplierId || undefined,
      zone: existingSpec?.location?.zone || undefined,
    });
    setIssuedQrLabels([]);
    setQrModalTab("create");
    setShowQrSetup(true);
  };

  const qrLabelLocation = (label: any) => {
    const labelZone = String(label?.location?.zone || "").trim();
    if (labelZone && labelZone !== "Chưa phân khu") return label.location;
    const spec = [...workspace.packagingSpecs]
      .reverse()
      .find((candidate) =>
        Number(candidate?.id) === Number(label?.packagingSpecId) ||
        (candidate?.sku === label?.sku &&
          candidate?.name === label?.packagingName &&
          candidate?.baseUnit === label?.baseUnit &&
          Number(candidate?.conversionFactor) === Number(label?.conversionFactor)),
      );
    const specZone = String(spec?.location?.zone || "").trim();
    return specZone && specZone !== "Chưa phân khu" ? spec.location : label?.location;
  };

  const openQrLabelPrint = (label: any, size: "A6" | "A7") => {
    handlePrintLabels([{
      id: label.code,
      sequenceNumber: label.sequenceNumber,
      skuName: label.sku,
      color: label.color,
      packageType: label.packagingName,
      packageLabel: `${label.packagingName} · ${fmt(Number(label.conversionFactor))} ${label.baseUnit}`,
      unitName: label.baseUnit,
      status: "Chờ in",
      initialPcs: Number(label.conversionFactor),
      currentPcs: Number(label.conversionFactor),
      location: qrLabelLocation(label),
      qrPayload: label.code,
    }], size);
  };

  const issueQrLabels = async () => {
    try {
      if (isIssuingQrLabels) return;
      setIsIssuingQrLabels(true);
      const values = await qrSetupForm.validateFields();
      const result = await window.electronAPI?.handlingUnits?.issueQrLabels?.({
        sku: values.sku,
        packagingName: String(values.packagingName || "").trim(),
        baseUnit: String(values.baseUnit || "").trim(),
        conversionFactor: Number(values.conversionFactor),
        quantity: Number(values.quantity),
        supplierId: values.supplierId ? Number(values.supplierId) : undefined,
        location: { zone: String(values.zone || "").trim() },
      });
      if (!result?.success || !result.data) {
        throw new Error(result?.error || "Không thể phát hành tem QR.");
      }
      const labels = result.data.labels || [];
      setIssuedQrLabels(labels);
      setPrintUnits(
        labels.map((label: any) => ({
          id: label.code,
          sequenceNumber: label.sequenceNumber,
          skuName: label.sku,
          color: label.color,
          packageType: label.packagingName,
          packageLabel: `${label.packagingName} · ${fmt(label.conversionFactor)} ${label.baseUnit}`,
          unitName: label.baseUnit,
          status: "Chưa nhập kho",
          initialPcs: Number(label.conversionFactor),
          currentPcs: Number(label.conversionFactor),
          location: qrLabelLocation(label),
          qrPayload: label.code,
        })),
      );
      message.success(`Đã phát hành ${labels.length} tem QR trong lô ${result.data.batchCode}.`);
      void loadWorkspace(true);
    } catch (error: any) {
      if (!error?.errorFields) message.error(error?.message || "Không thể phát hành tem QR.");
    } finally {
      setIsIssuingQrLabels(false);
    }
  };

  const quickQrRegistry = useMemo(
    () => new Map(
      workspace.qrLabels.map((label) => [String(label?.code || "").trim().toUpperCase(), label]),
    ),
    [workspace.qrLabels],
  );

  const clearQuickScanInput = () => {
    const input = quickScanInputRef.current?.input as HTMLInputElement | undefined;
    if (input) input.value = "";
  };

  const addQuickScan = (rawCode?: string) => {
    const input = quickScanInputRef.current?.input as HTMLInputElement | undefined;
    const scannedValue = String(rawCode ?? input?.value ?? "").trim();
    const telegramPayload = scannedValue.match(/[?&]start=khui[_-]([^&]+)/i)?.[1];
    let code = scannedValue;
    if (telegramPayload) {
      try {
        code = decodeURIComponent(telegramPayload).replace(/_/g, "-");
      } catch {}
    }
    if (!code) return;
    if (quickScanLines.some((line) => line.qrCode.toLowerCase() === code.toLowerCase())) {
      setQuickScanError("Mã QR này đã có trong danh sách tạm.");
      playQuickScanSound("fail");
      clearQuickScanInput();
      quickScanInputRef.current?.focus?.();
      return;
    }
    const label = quickQrRegistry.get(code.toUpperCase());
    if (!label) {
      const existingUnit = workspace.register.find(
        (unit) => unit.id.toUpperCase() === code.toUpperCase(),
      );
      setQuickScanError(existingUnit?.status === "Đã tách"
        ? `Kiện ${existingUnit.id} đã được tách thành ${existingUnit.childUnits?.map((child) => child.code).join(", ") || "các kiện nhỏ"}. Mã QR cũ không thể dùng lại.`
        : existingUnit
          ? `Mã QR ${existingUnit.id} đã gắn với kiện trong kho, không thể nhập lại.`
          : `Mã QR “${code}” không hợp lệ, đã dùng hoặc chưa được phát hành.`);
      playQuickScanSound("fail");
      setQuickLastCode("");
      clearQuickScanInput();
      quickScanInputRef.current?.focus?.();
      return;
    }
    const product = workspace.catalog.find((item) => item.sku === label.sku);
    const factor = Math.floor(Number(label.conversionFactor || 0));
    if (!product || !Number.isFinite(factor) || factor <= 0) {
      setQuickScanError(`Mã QR ${label.code} thiếu SKU hoặc quy cách hợp lệ.`);
      playQuickScanSound("fail");
      return;
    }
    if (factor > 500 && label.packagingName !== "Lẻ") {
      setQuickScanError(`Kiện ${label.code} có ${factor} ${label.baseUnit}; tối đa 500. Hãy tách kiện trước khi nhập.`);
      playQuickScanSound("fail");
      return;
    }
    setQuickScanLines((previous) => [
      ...previous,
      {
        id: `${label.code}-${Date.now()}`,
        qrCode: label.code,
        source: "QR",
        sku: product.sku,
        productName: product.variantName,
        loads: 1,
        conversionFactor: factor,
        packagingName: label.packagingName,
        baseUnit: label.baseUnit,
        supplierName: label.supplierName || "",
        supplierId: label.supplierId || null,
        location: label.location,
      },
    ]);
    setQuickPriceBySku((previous) => (
      previous[product.sku] !== undefined
        ? previous
        : { ...previous, [product.sku]: Number(product.cost || 0) }
    ));
    setQuickScanError("");
    setQuickLastCode(label.code);
    clearQuickScanInput();
    playQuickScanSound("success");
    window.setTimeout(() => quickScanInputRef.current?.focus?.(), 0);
  };

  const addQuickManualLine = () => {
    const product = workspace.catalog.find((item) => item.sku === quickManualSku);
    const supplier = workspace.suppliers.find(
      (item: any) => Number(item.id) === Number(quickManualSupplierId),
    );
    const quantity = Math.floor(Number(quickManualQuantity || 0));
    if (!product) {
      message.error("Vui lòng chọn SKU hàng nhập thủ công.");
      return;
    }
    if (quantity <= 0) {
      message.error("Số lượng hàng thủ công phải lớn hơn 0.");
      return;
    }
    if (quantity > 500) {
      message.error("Mỗi kiện tối đa 500. Hãy tách thực tế và thêm riêng từng kiện (ví dụ 500, 500, 500, 100).");
      return;
    }
    if (!supplier) {
      message.error("Vui lòng chọn nhà cung cấp cho hàng nhập thủ công.");
      return;
    }
    setQuickScanLines((previous) => [
      ...previous,
      {
        id: `MANUAL-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        qrCode: "",
        source: "MANUAL",
        sku: product.sku,
        productName: product.variantName,
        loads: 1,
        conversionFactor: quantity,
        packagingName: "Hàng lẻ",
        baseUnit: product.unitName || "đơn vị",
        supplierName: supplier.name,
        supplierId: Number(supplier.id),
      },
    ]);
    setQuickPriceBySku((previous) =>
      previous[product.sku] !== undefined
        ? previous
        : { ...previous, [product.sku]: Number(product.cost || 0) },
    );
    setQuickManualSku(undefined);
    setQuickManualQuantity(undefined);
    message.success(`Đã thêm ${fmt(quantity)} ${product.unitName || "đơn vị"} ${product.variantName}.`);
  };

  const quickQrLines = quickScanLines.filter((line) => line.source !== "MANUAL");
  const quickManualLines = quickScanLines.filter((line) => line.source === "MANUAL");
  const quickLineQuantity = (line: QuickScanLine) => line.loads * line.conversionFactor;
  const quickLoadTotal = quickScanLines.reduce((total, line) => total + line.loads, 0);
  const quickPieceTotal = quickScanLines.reduce(
    (total, line) => total + quickLineQuantity(line),
    0,
  );
  const quickManualSummary = Array.from(
    quickManualLines.reduce((map, line) => {
      map.set(line.baseUnit, (map.get(line.baseUnit) || 0) + quickLineQuantity(line));
      return map;
    }, new Map<string, number>()),
  ).map(([unitName, quantity]) => `${fmt(quantity)} ${unitName}`).join(" + ");
  const quickReceiptRows = Array.from(
    quickScanLines.reduce((map, line) => {
      const key = `${line.supplierId || "none"}:${line.sku}`;
      const current = map.get(key);
      if (current) current.quantity += quickLineQuantity(line);
      else map.set(key, { ...line, quantity: quickLineQuantity(line) });
      return map;
    }, new Map<string, QuickReceiptRow>()).values(),
  );
  const quickSupplierNames = Array.from(
    new Set(quickScanLines.map((line) => line.supplierName).filter(Boolean)),
  );
  const quickBaseUnit =
    Array.from(new Set(quickScanLines.map((line) => line.baseUnit).filter(Boolean))).length === 1
      ? quickScanLines[0]?.baseUnit || "đơn vị cơ sở"
      : "đơn vị cơ sở";

  const quickCompanyForSku = (sku: string) => {
    const productId = workspace.catalog.find((item) => item.sku === sku)?.productId;
    const selectedCompanyId = quickCompanyIdBySku[sku];
    const selectedCompany = selectedCompanyId
      ? quickGoodsCompanies.find((company) => String(company.id) === selectedCompanyId)
      : null;
    if (selectedCompany) return selectedCompany.name;
    return quickGoodsCompanies.find((company) =>
      Array.isArray(company?.productIds) && company.productIds.map(Number).includes(Number(productId)),
    )?.name || "";
  };
  const quickCompanyIdForSku = (sku: string) => {
    if (quickCompanyIdBySku[sku]) return quickCompanyIdBySku[sku];
    const productId = workspace.catalog.find((item) => item.sku === sku)?.productId;
    return String(quickGoodsCompanies.find((company) =>
      Array.isArray(company?.productIds) && company.productIds.map(Number).includes(Number(productId)),
    )?.id || "");
  };
  const quickReceiptCompanyGroups = Array.from(
    quickReceiptRows.reduce((groups, line) => {
      const companyName = quickCompanyForSku(line.sku) || "Chưa gán công ty";
      const rows = groups.get(companyName) || [];
      rows.push(line);
      groups.set(companyName, rows);
      return groups;
    }, new Map<string, QuickReceiptRow[]>()),
  )
    .map(([companyName, rows]) => ({
      companyName,
      rows,
      total: rows.reduce(
        (sum, line) => sum + line.quantity * Number(quickPriceBySku[line.sku] || 0),
        0,
      ),
    }))
    .sort((left, right) => {
      if (left.companyName === "Chưa gán công ty") return 1;
      if (right.companyName === "Chưa gán công ty") return -1;
      return left.companyName.localeCompare(right.companyName, "vi");
    });
  const changeQuickSkuCompany = async (sku: string, companyId: string) => {
    const previousCompanyId = quickCompanyIdForSku(sku);
    setQuickCompanyIdBySku((previous) => ({ ...previous, [sku]: companyId }));
    const productId = workspace.catalog.find((item) => item.sku === sku)?.productId;
    if (!productId) return;
    try {
      const result = await window.electronAPI?.goodsCompanies?.setProductCompany?.({
        productId,
        companyId,
      });
      if (!result?.success) throw new Error(result?.error || "Không thể lưu công ty hàng hóa.");
      const refreshed = await window.electronAPI?.goodsCompanies?.getAll?.();
      if (refreshed?.success) setQuickGoodsCompanies(refreshed.data || []);
      const selectedCompany = quickGoodsCompanies.find(
        (company) => String(company.id) === String(companyId),
      );
      message.success(
        `Đã ghi nhớ công ty ${selectedCompany?.name || "hàng hóa"} cho SKU ${sku}.`,
      );
    } catch (error: any) {
      setQuickCompanyIdBySku((previous) => ({ ...previous, [sku]: previousCompanyId }));
      message.error(error?.message || "Không thể lưu công ty hàng hóa.");
    }
  };
  const quickReceiptTotal = quickReceiptRows.reduce(
    (total, line) => total + line.quantity * Number(quickPriceBySku[line.sku] || 0),
    0,
  );
  const quickFileToBase64 = (file: File) => new Promise<{ fileBase64: string; fileName: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ fileBase64: String(reader.result || "").split(",")[1] || "", fileName: file.name });
    reader.onerror = () => reject(new Error("Không thể đọc file."));
    reader.readAsDataURL(file);
  });

  const confirmQuickReceiving = async () => {
    if (!quickScanLines.length || !quickReceiptFile) {
      message.error("Cần thêm ít nhất một mặt hàng và tải Phiếu nhập kho.");
      return;
    }
    const missingCompany = quickReceiptRows.find((line) => !quickCompanyForSku(line.sku));
    if (missingCompany) {
      message.error(`SKU ${missingCompany.sku} chưa được gán công ty hàng hóa.`);
      return;
    }
    const missingPrice = quickReceiptRows.find((line) => Number(quickPriceBySku[line.sku] || 0) <= 0);
    if (missingPrice) {
      message.error(`Cần kiểm tra giá nhập cho SKU ${missingPrice.sku} trước khi tạo phiếu.`);
      return;
    }
    const supplierGroups = new Map<number, QuickScanLine[]>();
    for (const line of quickScanLines) {
      if (!line.supplierId) {
        message.error(
          line.source === "MANUAL"
            ? `Hàng thủ công ${line.sku} chưa chọn nhà cung cấp.`
            : `Kiện ${line.qrCode} chưa có nhà cung cấp từ QR.`,
        );
        return;
      }
      const group = supplierGroups.get(line.supplierId) || [];
      group.push(line);
      supplierGroups.set(line.supplierId, group);
    }
    try {
      setIsQuickConfirming(true);
      const receiptFile = await quickFileToBase64(quickReceiptFile);
      const operationBaseKey = quickReceivingOperationKeyRef.current
        || `quick-receive-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      quickReceivingOperationKeyRef.current = operationBaseKey;
      const result = await window.electronAPI?.handlingUnits?.quickReceive?.({
        idempotencyKey: operationBaseKey,
        receiptFile,
        lines: quickScanLines.map((line) => ({
          source: line.source,
          qrCode: line.qrCode,
          sku: line.sku,
          supplierId: line.supplierId,
          quantity: quickLineQuantity(line),
          unitPrice: Number(quickPriceBySku[line.sku]),
          companyGroup: quickCompanyForSku(line.sku),
          packagingName: line.packagingName,
          baseUnit: line.baseUnit,
          conversionFactor: line.conversionFactor,
          location: line.location,
        })),
      });
      if (!result?.success || !result.data) {
        throw new Error(result?.error || "Không thể hoàn tất nhập nhanh.");
      }
      const purchaseCount = result.data.purchases?.length || 0;
      const unitCount = result.data.unitCodes?.length || 0;
      message.success(
        `Đã tạo ${purchaseCount} Phiếu nhập kho${unitCount ? `, ${unitCount} kiện` : ""}${quickManualLines.length ? ` và ${quickManualLines.length} dòng hàng thủ công` : ""}; chứng từ đã lưu trên Cloudflare R2.`,
      );
      setShowQuickCreate(false);
      void loadWorkspace(true);
      const receivedUnits = (result.data as any).units;
      if (Array.isArray(receivedUnits) && receivedUnits.length) {
        handlePrintLabels(receivedUnits.map((unit: any) => ({
          id: unit.code, sequenceNumber: unit.sequenceNumber, skuName: unit.sku,
          color: unit.color,
          packageType: unit.packagingName, unitName: unit.baseUnit,
          initialPcs: unit.initialQuantity, currentPcs: unit.remainingQuantity,
          status: "Nguyên niêm phong",
        })), "A6");
      }
    } catch (error: any) {
      message.error(error?.message || "Không thể xác nhận nhập kho.");
    } finally {
      setIsQuickConfirming(false);
    }
  };

  if (isWorkspaceLoading && !workspaceLoadError) {
    return (
      <main className="hu-home">
        <div className="hu-workspace-loading">
          <img
            className="hu-workspace-loading-logo"
            src="./logo_splash.png"
            alt="DBY Software"
          />
          <span>Đang tải dữ liệu kiện hàng...</span>
          <div className="hu-workspace-loading-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        </div>
      </main>
    );
  }

  if (workspaceLoadError && !workspace.catalog.length && !workspace.register.length) {
    return (
      <main className="hu-home">
        <div className="hu-workspace-loading">
          <img className="hu-workspace-loading-logo" src="./logo_splash.png" alt="DBY Software" />
          <span>{workspaceLoadError}</span>
          <Button type="primary" onClick={() => { setWorkspaceLoadError(null); setIsWorkspaceLoading(true); void loadWorkspace(true); }}>
            Thử lại
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className="hu-home">
      {workspaceLoadError && <Alert type="warning" showIcon message={workspaceLoadError} description="Đang hiển thị dữ liệu đã tải trước đó." action={<Button onClick={() => void loadWorkspace(true)}>Thử lại</Button>} />}
      <nav className="hu-module-nav" aria-label="Điều hướng quản lý kiện hàng">
        <Flex align="center" gap={8}>
          {onExit ? (
            <Button
              type="text"
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={onExit}
            >
              Quản lý kho
            </Button>
          ) : null}
          <span>/</span>
          <b>Quản lý kiện hàng</b>
        </Flex>
        <Flex align="center" gap={8}>
          {workspace.shiftCheckPolicy && (
            <Popover
              trigger="click"
              placement="bottomRight"
              title="Phân công kiểm cuối ca"
              zIndex={10050}
              content={
                <div style={{ maxWidth: "min(300px, calc(100vw - 48px))" }}>
                  <p><b>Hôm nay:</b> {workspace.shiftCheckPolicy.assignedTo}</p>
                  <p><b>Ngày mai:</b> {workspace.shiftCheckPolicy.nextAssignedTo}</p>
                  <p><b>Ca hiện tại:</b> {workspace.shiftCheckPolicy.shiftLabel || "ca chiều"} · hạn <b>{new Date(workspace.shiftCheckPolicy.deadline).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" })}</b>.</p>
                  <p>Ca trưa: <b>12:30</b> · Ca chiều: <b>20:00</b> (giờ Việt Nam).</p>
                  <p>Chưa nhập số đếm sau hạn sẽ phạt <b>{fmt(workspace.shiftCheckPolicy.fineAmount)}đ/ca</b>.</p>
                  <Typography.Paragraph type="secondary">
                    Kiện chưa kiểm chuyển sang ngày tiếp theo. Kết quả độc lập với Kiểm hàng trong Quản lý kho.
                  </Typography.Paragraph>
                </div>
              }
            >
              <button
                type="button"
                className="hu-shift-assignee"
                aria-label={`Người phụ trách kiểm cuối ca hôm nay: ${workspace.shiftCheckPolicy.assignedTo}`}
              >
                <span className="hu-shift-assignee-avatar" aria-hidden="true">
                  {workspace.shiftCheckPolicy.assignedTo.trim().charAt(0).toUpperCase()}
                </span>
                <span className="hu-shift-assignee-text">
                  <span className="hu-shift-assignee-label">Phụ trách kiểm</span>
                  <span className="hu-shift-assignee-name">{workspace.shiftCheckPolicy.assignedTo}</span>
                  <span className="hu-shift-assignee-fine">
                    {workspace.shiftCheckPolicy.shiftLabel || "Ca đang đến"} · hạn {new Date(workspace.shiftCheckPolicy.deadline).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" })} · phạt {fmt(workspace.shiftCheckPolicy.fineAmount)}đ
                  </span>
                </span>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="hu-shift-assignee-chevron" aria-hidden="true">
                  <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </Popover>
          )}
          {((workspace.shiftCheckPolicy && isShiftCheckWindowOpen) || comboShiftCount > 0) && (
            <Tooltip title={(canPerformUnitCheck ? allShiftCheckCandidates.length : 0) + comboShiftCount > 0
              ? `${canPerformUnitCheck ? allShiftCheckCandidates.length : 0} kiện và ${comboShiftCount} combo đóng sẵn cần kiểm.`
              : "Xem các lần kiểm cuối ca hôm nay."}>
              <Button size="small" icon={<CheckCircleOutlined />} className="hu-shift-settings-btn hu-shift-top-check-btn"
                onClick={() => openShiftCheck("all")}>
                Kiểm cuối ca
                {allShiftCheckCandidates.length + comboShiftCount > 0 && <span className="hu-shift-check-count">{allShiftCheckCandidates.length + comboShiftCount}</span>}
              </Button>
            </Tooltip>
          )}
          {workspace.shiftCheckPolicy && (
            <Tooltip title={canEditShiftScope ?"Cài đặt buổi kiểm, phạm vi sản phẩm và mức cần kiểm" : "Cài đặt mức cần kiểm của từng sản phẩm"}>
              <Button size="small" icon={<SettingOutlined />} className="hu-shift-settings-btn" onClick={() => setShowShiftScopeModal(true)}>
                Cài đặt ca
                {canEditShiftScope && (
                  <span className="hu-shift-settings-count">
                    {Array.isArray(workspace.shiftCheckPolicy.checkProductIds)
                      ? `${workspace.shiftCheckPolicy.checkProductIds.length} SP`
                      : "Tất cả SP"}
                  </span>
                )}
              </Button>
            </Tooltip>
          )}
          <Tooltip title="Sơ đồ 2D & quản lý vị trí khu vực kho">
            <Button
              size="small"
              icon={<EnvironmentOutlined style={{ color: "#059669", fontSize: 15 }} />}
              className="hu-nav-btn-location"
              onClick={() => setShowLocations(true)}
            />
          </Tooltip>
        </Flex>
      </nav>
      <section className="hu-browser">
        <aside className="hu-sku-panel">
          <Flex
            justify="space-between"
            align="center"
            className="hu-panel-heading"
          >
            <div>
              <Typography.Title level={5}>Danh mục SKU</Typography.Title>
              <Typography.Text type="secondary">
                {search.trim()
                  ? `Tìm thấy: ${listedSkus.length}/${isViewingHiddenCatalog ? hiddenCatalog.length : managedCatalog.length} SKU`
                  : `Tổng: ${managedCatalog.length} SKU`}
              </Typography.Text>
            </div>
            {canManageCatalog ? (
              <Button
                size="small"
                className={`hu-catalog-manage-toggle ${isCatalogManaging ? "is-active" : ""}`}
                onClick={() => (isCatalogManaging ? closeCatalogManaging() : setIsCatalogManaging(true))}
              >
                Quản lý
              </Button>
            ) : <TagsOutlined />}
          </Flex>
          {isCatalogManaging && (
            <div className="hu-catalog-views" role="tablist" aria-label="Danh mục SKU">
              {([
                ["managed", "Đang quản lý", managedCatalog.length],
                ["hidden", "Đã ẩn", hiddenCatalog.length],
              ] as const).map(([view, label, count]) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={catalogManageView === view}
                  className={`hu-catalog-view ${catalogManageView === view ? "is-active" : ""}`}
                  key={view}
                  onClick={() => {
                    setCatalogManageView(view);
                    setCatalogSelection([]);
                  }}
                >
                  {label}
                  <span className="hu-catalog-view-count">{count}</span>
                </button>
              ))}
            </div>
          )}
          <Input.Search
            className="hu-catalog-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onSearch={(value) => setSearch(value)}
            allowClear
            placeholder="Tìm theo tên, mã SKU, màu sắc..."
          />
          <div className="hu-sku-list">
            {skuGroups.length > 0 ? (
              skuGroups.map((group) => {
                const isOpen =
                  openGroups[group.groupName] ??
                  group.children.some((c) => c.sku === selected?.sku);
                const groupUnitsCount = group.children.reduce(
                  (acc, c) =>
                    acc +
                    (activeUnitCountBySku.get(c.sku) || 0),
                  0,
                );
                const groupUnallocatedCount = group.children.filter(
                  (item) => Number(allocationGapBySku.get(item.sku) || 0) > 0,
                ).length;
                if (isCatalogManaging) {
                  const groupItems = (isViewingHiddenCatalog ? hiddenCatalog : managedCatalog)
                    .filter((item) => (item.productGroup || "Khác") === group.groupName);
                  const isBlocked = !isViewingHiddenCatalog && groupItems.some((item) => skuHoldsStock(item.sku));
                  const isChecked = catalogSelection.includes(group.groupName);
                  const row = (
                    <button
                      type="button"
                      className={`hu-sku-group-header hu-sku-group-manage ${isChecked ? "is-checked" : ""}`}
                      disabled={isBlocked}
                      aria-pressed={isChecked}
                      onClick={() => toggleCatalogSelection(group.groupName)}
                    >
                      <Checkbox checked={isChecked} disabled={isBlocked} tabIndex={-1} className="hu-sku-group-check" />
                      <span className="hu-sku-group-label">
                        {displayProductGroup(group.groupName)}
                      </span>
                      <span className="hu-sku-group-count">
                        {groupItems.length} màu · {groupUnitsCount} kiện
                      </span>
                    </button>
                  );
                  return (
                    <div className="hu-sku-group" key={group.groupName}>
                      {isBlocked ? <Tooltip title="Còn kiện hoặc combo đóng sẵn, chưa thể ẩn"><span>{row}</span></Tooltip> : row}
                    </div>
                  );
                }
                return (
                  <div className="hu-sku-group" key={group.groupName}>
                    <button
                      type="button"
                      className={`hu-sku-group-header ${isOpen ? "is-open" : ""} ${group.children.some(item => item.sku === selected?.sku) ? "is-selected" : ""}`}
                      onClick={() => {
                        toggleGroup(group.groupName);
                      }}
                    >
                      <RightOutlined className="hu-sku-group-arrow" />
                      <span className="hu-sku-group-label">
                        {displayProductGroup(group.groupName)}
                      </span>
                      <span className="hu-sku-group-count">
                        {group.children.length} màu · {groupUnitsCount} kiện
                        {groupUnallocatedCount > 0 && (
                          <Tooltip title={`${groupUnallocatedCount} SKU trong nhóm còn hàng chưa phân kiện`}>
                            <ExclamationCircleFilled className="hu-unallocated-icon" />
                          </Tooltip>
                        )}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="hu-sku-group-children">
                        {group.children.map((item) => {
                          const unitCount = activeUnitCountBySku.get(item.sku) || 0;
                          const colorInfo = getColorDot(item.color, item.sku);
                          const missingQuantity = Number(allocationGapBySku.get(item.sku) || 0);
                          const packedQuantity = Number(packedBySku.get(item.sku) || 0);
                          const packedComboCount = Number(packedComboBySku.get(item.sku) || 0);
                          // Each variant is identified by its actual SKU in the catalog.
                          const shortName = item.sku;
                          return (
                            <button
                              type="button"
                              className={`hu-sku-item ${selected?.sku === item.sku ? "is-active" : ""}`}
                              key={item.sku}
                              onClick={() => chooseSku(item.sku)}
                            >
                              <span
                                className="hu-sku-dot"
                                style={{
                                  backgroundColor: colorInfo.dot,
                                  borderColor: colorInfo.border,
                                }}
                              />
                              <div className="hu-sku-content">
                                <div className="hu-sku-name">
                                  <span className="hu-sku-name-text">{shortName}</span>
                                  {missingQuantity > 0 && (
                                    <Tooltip title={`Chưa phân ${fmt(missingQuantity)} ${item.unitName} vào kiện`}>
                                      <ExclamationCircleFilled className="hu-unallocated-icon hu-unallocated-icon-sku" />
                                    </Tooltip>
                                  )}
                                </div>
                                <div className="hu-sku-meta">
                                  <span className="hu-sku-stock">
                                    <b>{fmt(item.stock)}</b> {item.unitName} ·{" "}
                                    {unitCount} kiện
                                  </span>
                                  {missingQuantity > 0 && <span className="hu-sku-unallocated">Còn {fmt(missingQuantity)} {item.unitName} chưa phân kiện</span>}
                                  {packedComboCount > 0 && <span className="hu-sku-prepacked">Đóng sẵn: {fmt(packedComboCount)} combo · {fmt(packedQuantity)} {item.unitName}</span>}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="hu-sku-search-empty">
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={search.trim() ? (
                    <span>
                      Không tìm thấy SKU nào cho "<b>{search}</b>"
                    </span>
                  ) : "Chưa có SKU nào trong mục này"}
                >
                  {search.trim() && (
                    <Button size="small" onClick={() => setSearch("")}>
                      Xóa tìm kiếm
                    </Button>
                  )}
                </Empty>
              </div>
            )}
          </div>
          {isCatalogManaging && (
            <div className="hu-catalog-manage-footer">
              <span className="hu-catalog-manage-summary">Đã chọn {catalogSelection.length} nhóm</span>
              <Button onClick={closeCatalogManaging}>Hủy</Button>
              <Button
                type="primary"
                disabled={catalogSelection.length === 0}
                loading={isSavingCatalogVisibility}
                onClick={() => void submitCatalogVisibility()}
              >
                {isViewingHiddenCatalog ? "Khôi phục" : "Ẩn khỏi quản lý kiện"}
              </Button>
            </div>
          )}
        </aside>
        <section className={`hu-selected-panel hu-selected-panel--${activeModuleTab}`}>
          <div className="hu-module-tabs" role="tablist" aria-label="Phân hệ quản lý kiện hàng">
            <button type="button" role="tab" id="hu-tab-units" aria-controls="hu-module-content" aria-selected={activeModuleTab === "units"} className={`hu-module-tab ${activeModuleTab === "units" ? "is-active" : ""}`} onClick={() => { setActiveModuleTab("units"); setHistoryScope("units"); }}>Kiện hàng</button>
            <button type="button" role="tab" id="hu-tab-prepack" aria-controls="hu-module-content" aria-selected={activeModuleTab === "prepack"} className={`hu-module-tab ${activeModuleTab === "prepack" ? "is-active" : ""}`} onClick={() => { setActiveModuleTab("prepack"); setHistoryScope("prepack"); }}>Đóng gói sẵn</button>
            <button type="button" role="tab" id="hu-tab-targets" aria-controls="hu-module-content" aria-selected={activeModuleTab === "targets"} className={`hu-module-tab ${activeModuleTab === "targets" ? "is-active" : ""}`} onClick={() => setActiveModuleTab("targets")}>Gợi ý đóng gói</button>
            <button type="button" role="tab" id="hu-tab-history" aria-controls="hu-module-content" aria-selected={activeModuleTab === "history"} className={`hu-module-tab ${activeModuleTab === "history" ? "is-active" : ""}`} onClick={() => setActiveModuleTab("history")}>Lịch sử</button>
          </div>
          <div ref={moduleContentRef} className="hu-tab-content" id="hu-module-content" role="tabpanel" aria-labelledby={`hu-tab-${activeModuleTab}`}>
          {activeModuleTab === "history" && <div className="hu-history-scope"><Segmented value={historyScope} onChange={value => setHistoryScope(value as "units" | "prepack" | "checks")} options={[{ value: "units", label: "Kiện hàng" }, { value: "prepack", label: "Đóng gói sẵn" }, { value: "checks", label: "Kiểm cuối ca" }]} /></div>}
          {prepackWorkOpen && canCreatePrepack && prepackWorkMode === "create" && <div hidden>
            <PrepackManagement embedded view="report" createRequest={prepackCreateRequest} onCreateHandled={() => setPrepackCreateRequest(0)} onCreateClosed={closePrepackWork} sourceUnits={workspace.register.map(unit => ({ id: unit.id, skuName: unit.skuName, unitName: unit.unitName, status: unit.status, currentPcs: unit.currentPcs, packageType: unit.packageType }))} />
          </div>}
          <Modal title="Phiếu đóng gói sẵn" open={prepackWorkOpen && canCreatePrepack && prepackWorkMode === "list"} onCancel={closePrepackWork} footer={null} width={1200} destroyOnHidden>
            {prepackWorkOpen && canCreatePrepack && prepackWorkMode === "list" && <PrepackManagement embedded view="report" createRequest={0} sourceUnits={workspace.register.map(unit => ({ id: unit.id, skuName: unit.skuName, unitName: unit.unitName, status: unit.status, currentPcs: unit.currentPcs, packageType: unit.packageType }))} />}
          </Modal>
          {activeModuleTab === "targets" ? (
            <PrepackManagement view="report" sourceUnits={workspace.register.map(unit => ({ id: unit.id, skuName: unit.skuName, unitName: unit.unitName, status: unit.status, currentPcs: unit.currentPcs, packageType: unit.packageType }))} />
          ) : activeModuleTab === "history" && historyScope === "checks" ? (
            <ShiftCheckHistory units={workspace.register} currentNumbers={displaySequenceByUnitId} />
          ) : (activeModuleTab === "prepack" || (activeModuleTab === "history" && historyScope === "prepack")) ? (
            activeModuleTab === "history" ? <PackedComboHistory workHistory={<PrepackManagement view="history" sourceUnits={workspace.register.map(unit => ({ id: unit.id, skuName: unit.skuName, unitName: unit.unitName, status: unit.status, currentPcs: unit.currentPcs, packageType: unit.packageType }))} />} /> : <PrepackPlanView lots={workspace.packedInventory} catalog={workspace.catalog} canCount={Boolean(user?.username)} onCounted={() => void loadWorkspace(true)} canEditPlan={isAdmin && !isRolePreview} canCreate={canCreatePrepack && (isAdmin || user?.role === "manager")} onCreate={() => openPrepackWork(true)} refreshToken={workspace.packedInventory} />
          ) : selected ? (
            <>
              <header className="hu-selected-header">
                <div className="hu-header-left">
                  <span
                    className="hu-header-color-dot"
                    style={{
                      backgroundColor: getColorDot(selected.color, selected.sku)
                        .dot,
                      borderColor: getColorDot(selected.color, selected.sku)
                        .border,
                    }}
                  />
                  <div className="hu-header-info">
                    <div className="hu-header-title-row">
                      <Typography.Title level={3} className="hu-product-name">
                        {selected.variantName}
                      </Typography.Title>
                      <span className="hu-sku-badge">
                        SKU: <strong>{selected.sku}</strong>
                      </span>
                    </div>
                    <div className="hu-header-metric-chips">
                      <Tooltip title="Số tồn duy nhất dùng cho bán hàng, lấy từ tồn SKU trên phần mềm; xuất TMDT sẽ cập nhật số này một lần.">
                        <div className="hu-metric-chip hu-chip-allocated">
                          <span className="hu-chip-label">Tồn kho:</span>
                          <span className="hu-chip-val">
                            <strong>{fmt(selected.stock)} {selected.unitName}</strong>
                          </span>
                        </div>
                      </Tooltip>
                      {activeModuleTab === "units" && <>
                        <div className="hu-metric-chip">
                          <span className="hu-chip-label">Trong kiện:</span>
                          <span className="hu-chip-val"><strong>{fmt(selectedAllocation.packagedQuantity)} {selected.unitName}</strong></span>
                        </div>
                        {selectedAllocation.packedQuantity > 0 && <div className="hu-metric-chip">
                          <span className="hu-chip-label">Đóng sẵn:</span>
                          <span className="hu-chip-val"><strong>{fmt(selectedPackedComboCount)} combo · {fmt(selectedAllocation.packedQuantity)} {selected.unitName}</strong></span>
                        </div>}
                      </>}
                    </div>
                  </div>
                </div>
                <div className="hu-header-right hu-selected-actions">
                  {(isAdmin || user?.role === "manager") && (
                    <Button
                      icon={<PrinterOutlined />}
                      className="hu-btn-secondary hu-btn-qr-setup"
                      onClick={openQrSetup}
                    >
                      Tạo mã QR
                    </Button>
                  )}
                  <Dropdown.Button
                    type="primary"
                    icon={<DownOutlined />}
                    className="hu-btn-split-create"
                    onClick={openQuickCreate}
                    menu={{
                      items: [
                        {
                          key: "standard-create",
                          icon: <PlusOutlined style={{ fontSize: 16, color: "#00b96b" }} />,
                          label: (
                            <div className="hu-split-menu-item">
                              <span className="hu-split-menu-title">Tạo kiện thông thường</span>
                              <span className="hu-split-menu-desc">Tạo từng kiện thủ công / chi tiết</span>
                            </div>
                          ),
                          onClick: () => openCreatePackageModal(),
                        },
                      ],
                    }}
                  >
                    <QrcodeOutlined /> Tạo kiện nhanh
                  </Dropdown.Button>
                </div>
              </header>
              {activeModuleTab === "units" && <HandlingUnitPackedStock rows={selectedPackedStock} unitName={selected.unitName}
                onOpen={() => { setActiveModuleTab("prepack"); void loadWorkspace(true); }} />}
              {activeModuleTab === "units" && (selectedAllocation.unallocatedQuantity > 0 || selectedAllocation.excessQuantity > 0) && (
                <div className="hu-allocation-notice">
                  <Alert showIcon type="warning"
                    title={selectedAllocation.unallocatedQuantity > 0
                      ? `Còn ${fmt(selectedAllocation.unallocatedQuantity)} ${selected.unitName} chưa phân kiện`
                      : `Tổng đã phân vượt tồn phần mềm ${fmt(selectedAllocation.excessQuantity)} ${selected.unitName}`}
                    description={selectedAllocation.unallocatedQuantity > 0
                      ? `${activeSelectedUnits.length} kiện đang hoạt động chứa ${fmt(selectedAllocation.packagedQuantity)} ${selected.unitName}${selectedAllocation.packedQuantity > 0 ? `; hàng đóng sẵn dùng ${fmt(selectedAllocation.packedQuantity)} ${selected.unitName}` : ""}. Phần còn lại chưa có mã kiện. Tạo kiện theo số đếm thực tế; nếu khác tồn phần mềm, cần đối chiếu kiểm kho.`
                      : "Kiểm tra tồn trong kiện và hàng đóng sẵn trước khi tạo thêm kiện."}
                    action={selectedAllocation.unallocatedQuantity > 0 ? <Button size="small" onClick={() => openCreatePackageModal(selected.sku, true)}>
                      {selectedAllocation.unallocatedQuantity < 500 ? `Phân ${fmt(selectedAllocation.unallocatedQuantity)} ${selected.unitName} còn lại` : "Phân phần tồn còn lại"}
                    </Button> : undefined}
                  />
                </div>
              )}
              <div className="hu-physical-toolbar">
                <div className="hu-toolbar-left">
                  <span className="hu-toolbar-title">
                    <b>{activeSelectedUnits.length}</b> kiện đang hoạt động
                  </span>
                  <div className="hu-filter-tabs">
                    <button
                      type="button"
                      className={`hu-filter-tab ${statusFilter === "all" ? "active" : ""}`}
                      onClick={() => setStatusFilter("all")}
                    >
                      Tất cả ({activeSelectedUnits.length})
                    </button>
                    <button
                      type="button"
                      className={`hu-filter-tab ${statusFilter === "Nguyên niêm phong" ? "active" : ""}`}
                      onClick={() => setStatusFilter("Nguyên niêm phong")}
                    >
                      🟢 Nguyên niêm phong ({sealedCount})
                    </button>
                    <button
                      type="button"
                      className={`hu-filter-tab ${statusFilter === "Đang sử dụng" ? "active" : ""}`}
                      onClick={() => setStatusFilter("Đang sử dụng")}
                    >
                      🟠 Đang mở ({openedCount})
                    </button>
                    {pendingCheckCount > 0 && (
                      <button
                        type="button"
                        className={`hu-filter-tab pending-check ${statusFilter === "Chờ kiểm" ? "active" : ""}`}
                        onClick={() => setStatusFilter("Chờ kiểm")}
                      >
                        <ExclamationCircleFilled /> Chờ kiểm
                        <span className="hu-pending-count">{pendingCheckCount}</span>
                      </button>
                    )}
                    {emptyCount > 0 && (
                      <button
                        type="button"
                        className={`hu-filter-tab ${statusFilter === "Đã hết" ? "active" : ""}`}
                        onClick={() => setStatusFilter("Đã hết")}
                      >
                        ⚪ Đã hết ({emptyCount})
                      </button>
                    )}
                    {splitCount > 0 && (
                      <button
                        type="button"
                        className={`hu-filter-tab ${statusFilter === "Đã tách" ? "active" : ""}`}
                        onClick={() => setStatusFilter("Đã tách")}
                      >
                        🔵 Đã tách ({splitCount})
                      </button>
                    )}
                  </div>
                </div>
                <div className="hu-toolbar-right">
                  {activeModuleTab === "units" && (isAdmin || user?.role === "manager") && (
                    <Button size="small" icon={<SwapOutlined />}
                      disabled={!selectedUnits.some(canTransferUnit)}
                      onClick={() => {
                        const source = selectedUnits.filter(canTransferUnit).sort((a, b) => a.currentPcs - b.currentPcs)[0];
                        if (source) openMergeReturnUnit(source);
                      }}>
                      Chuyển kiện
                    </Button>
                  )}
                  {(isAdmin || user?.role === "manager") && activeSelectedUnits.length > 0 && (
                    <Tooltip title={`In toàn bộ ${activeSelectedUnits.length} kiện đang hoạt động của SKU này · mỗi kiện một trang PDF ${printLabelSize}`}>
                      <Button
                        size="small"
                        icon={<PrinterOutlined />}
                        className="hu-btn-bulk-print"
                        loading={isExportingLabelPdf}
                        disabled={isExportingLabelPdf}
                        onClick={() => handlePrintLabels(activeSelectedUnits, printLabelSize)}
                      >
                        In hàng loạt ({activeSelectedUnits.length})
                      </Button>
                    </Tooltip>
                  )}
                  {activeSequenceCount > 0 && (
                    <span className="hu-sequence-order" title="Thứ tự lấy hàng: kiện đang mở, ít hàng trước; bằng số lượng thì lấy kiện cũ trước. Số thứ tự lấy hàng thay đổi theo tồn, số tem giữ nguyên.">
                      <LockOutlined /> <b>Ít hàng trước</b> · {activeSequenceCount} kiện đang hoạt động
                    </span>
                  )}
                  {activeModuleTab === "units" && (isAdmin || user?.role === "manager") && activeSelectedUnits.length > 1 && (
                    <span className="hu-drag-hint">Kéo kiện sang kiện nhận → xác nhận</span>
                  )}
                </div>
              </div>
              <div
                className={`hu-package-grid ${displayedUnits.length <= 2 ? "is-sparse" : ""}`}
              >
                  {visibleUnits.map((unit) => {
                    const deleteLocked = unit.status === "Đã tách" || isReturnHandlingUnit(unit) || (!isAdmin && unitHasWithdrawalHistory(unit));
                    return (
                    <article
                      className={`hu-package-card ${unit.status === "Đang sử dụng" ? "opened" : ""} ${unit.status === "Chờ kiểm" ? "pending-check" : ""} ${unit.status === "Đã hết" ? "empty" : ""} ${unit.status === "Đã tách" ? "split" : ""} ${dragSourceCode === unit.id ? "hu-is-dragging" : ""} ${dragSourceCode && canDropTransfer(unit) ? "hu-can-drop" : ""} ${dragOverUnitCode === unit.id ? "hu-drag-over" : ""}`}
                      draggable={(isAdmin || user?.role === "manager") && canTransferUnit(unit) && !isMergingReturnUnit && !getPendingCheckConflict(unit, workspace.register)}
                      onDragStart={(event) => {
                        if ((event.target as HTMLElement).closest("button, input, a") || !canTransferUnit(unit)) {
                          event.preventDefault(); return;
                        }
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("application/x-dby-handling-unit", unit.id);
                        setDragSourceCode(unit.id);
                      }}
                      onDragOver={(event) => {
                        if (!canDropTransfer(unit)) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        setDragOverUnitCode(unit.id);
                      }}
                      onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOverUnitCode("");
                      }}
                      onDragEnd={() => { setDragSourceCode(""); setDragOverUnitCode(""); }}
                      onDrop={(event) => {
                        event.preventDefault(); event.stopPropagation();
                        if (dragSource && canDropTransfer(unit)) openMergeReturnUnit(dragSource, unit.id);
                        setDragSourceCode(""); setDragOverUnitCode("");
                      }}
                      key={unit.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setDetail(unit)}
                      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setDetail(unit); } }}
                    >
                      <header>
                        <div className="hu-card-heading">
                          <span className="hu-sequence-badge" title={unit.sequenceCycle && unit.sequenceCycle > 1 ? `Số kiện cố định theo tem · Đợt ${unit.sequenceCycle}` : "Số kiện cố định theo tem"}>{displaySequenceByUnitId.get(unit.id) || "—"}</span>
                          <div className="hu-card-title-group">
                            <b className="hu-unit-code" title={unit.id}>{unit.id}</b>
                            <span className="hu-unit-spec-tag">
                              {unit.packageType}
                            </span>
                            {isReturnHandlingUnit(unit) && unit.returnReference && (
                              <span className="hu-return-reference" title={`Mã vận đơn: ${unit.returnReference}`}>
                                Mã vận đơn: {unit.returnReference}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="hu-card-header-actions">
                          {statusFor(unit.status)}
                          {isAdmin && unit.status !== "Đã tách" && (
                            <Tooltip title={unit.status === "Đã tách" ? "Kiện cha đã tách phải được giữ lại để tra cứu lịch sử và QR cũ" : isReturnHandlingUnit(unit) ? "Kiện hàng hoàn phải chuyển sang kiện khác để bảo toàn tồn kho, không được xóa" : deleteLocked ? "Kiện đã có lịch sử rút hàng — chỉ admin được xóa" : "Xóa kiện"}>
                              <button
                                type="button"
                                className="hu-card-delete-icon"
                                disabled={deletingUnitCode === unit.id || deleteLocked}
                                aria-label={`Xóa kiện ${unit.id}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleDeleteUnit(unit);
                                }}
                              >
                                <DeleteOutlined />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </header>
                      {unit.status !== "Đã tách" && <img src={imageFor(unit)} draggable={false} alt={`Minh hoạ ${unit.id}`} />}
                      <div className="hu-package-number">
                        <small>{unit.status === "Đã tách" ? "Đã chuyển sang kiện con" : `${unit.unitName} còn lại`}</small>
                        <strong>{unit.status === "Đã tách" ? `${unit.childUnits?.length || 0} kiện` : `${fmt(unit.currentPcs)} ${unit.unitName}`}</strong>
                      </div>
                      {unit.status === "Đã tách" && (
                        <>
                          <p className="hu-split-card-note">Kiện cha chỉ để tra cứu, không kéo chuyển. Chọn kiện con còn hàng để thao tác.</p>
                          <div className="hu-split-children">
                            {unit.childUnits?.map((child) => {
                              const childUnit = workspace.register.find(candidate => candidate.id === child.code);
                              return (
                                <button type="button" className="hu-split-child" key={child.code}
                                  disabled={!childUnit} title={child.code}
                                  onClick={(event) => { event.stopPropagation(); if (childUnit) setDetail(childUnit); }}>
                                  <span>Kiện {displaySequenceByUnitId.get(child.code) || child.code}</span>
                                  <b>{childUnit ? `${fmt(childUnit.currentPcs)} ${childUnit.unitName}` : "Chưa tải"} ›</b>
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}
                      <div className="hu-package-meta">
                        <div className="hu-meta-row">
                          <span>Vị trí</span>
                          <b>{locationFor(unit)}</b>
                        </div>
                        {unit.receiptCode && (
                          <div className="hu-meta-row">
                            <span>Phiếu nhập</span>
                            <span className="hu-receipt-badge">
                              {unit.receiptCode}
                            </span>
                          </div>
                        )}
                        {unit.parentUnitCode && (
                          <div className="hu-meta-row">
                            <span>Tách từ kiện</span>
                            <b title={unit.parentUnitCode}>{displaySequenceByUnitId.has(unit.parentUnitCode) ? `Kiện ${displaySequenceByUnitId.get(unit.parentUnitCode)}` : unit.parentUnitCode}</b>
                          </div>
                        )}
                      </div>
                      <footer>
                        <span className="hu-card-detail-link">
                          Chi tiết & lịch sử ›
                        </span>
                        {(unit.status === "Nguyên niêm phong" ||
                          unit.status === "Đang sử dụng" ||
                          unit.status === "Chờ kiểm") && (
                          <div
                            className="hu-card-actions-bar"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {unit.status === "Nguyên niêm phong" &&
                              (() => {
                                const conflict = getIndexedConflict(unit);
                                if (conflict) {
                                  const catLabel =
                                    getPackageCategory(unit.packageType) ===
                                    "TAI"
                                      ? "tải"
                                      : "thùng";
                                  return (
                                    <Tooltip
                                      title={conflict.status === "Chờ kiểm"
                                        ? pendingCheckBlockText(unit, conflict, "khui kiện mới")
                                        : `Đang có ${catLabel} [${conflict.id}] cùng SKU đang mở (còn ${fmt(conflict.currentPcs)} gói). Vui lòng dùng hết kiện cũ trước khi khui ${catLabel} mới.`}
                                    >
                                      <button
                                        className="hu-action-btn unseal"
                                        style={{
                                          opacity: 0.65,
                                          cursor: "not-allowed",
                                          background: "#f0f0f0",
                                          color: "#8c8c8c",
                                          borderColor: "#d9d9d9",
                                        }}
                                         onClick={() =>
                                          message.warning(
                                            conflict.status === "Chờ kiểm"
                                              ? pendingCheckBlockText(unit, conflict, "khui kiện mới")
                                              : `⚠️ SKU này đang có ${catLabel} [${conflict.id}] mở sẵn. Vui lòng dùng hết kiện cũ trước khi khui thêm ${catLabel}!`,
                                            8,
                                          )
                                        }
                                      >
                                        <LockOutlined /> Khóa khui
                                      </button>
                                    </Tooltip>
                                  );
                                }
                                return (
                                  <button
                                    className="hu-action-btn unseal"
                                    onClick={() => handleUnsealUnit(unit)}
                                  >
                                    <UnlockOutlined /> Khui kiện
                                  </button>
                                );
                              })()}
                            {canRecheckHandlingUnit(unit.status) && (
                              <button
                                className="hu-action-btn pick"
                                disabled={!canPerformUnitCheck}
                                title={!canPerformUnitCheck ? 'Chỉ người được phân công hôm nay hoặc quản lý được chốt kiểm kiện.' : 'Đếm thực tế và cập nhật chênh lệch vào tồn phần mềm'}
                                onClick={() => openShiftCheckForUnit(unit)}
                              >
                                <CheckCircleOutlined /> Kiểm kiện
                              </button>
                            )}
                            {["Nguyên niêm phong", "Đang sử dụng"].includes(unit.status) &&
                              unit.currentPcs > 1 &&
                              !isReturnHandlingUnit(unit) && (
                                <button
                                  className="hu-action-btn split"
                                  onClick={() => openSplitUnit(unit)}
                                >
                                  <ScissorOutlined /> Tách kiện
                                </button>
                              )}
                            {(isAdmin || user?.role === "manager") && canTransferUnit(unit) && (
                              <button
                                className="hu-action-btn transfer"
                                title="Chuyển một phần tồn sang kiện cùng SKU còn sức chứa"
                                onClick={() => openMergeReturnUnit(unit)}
                              >
                                <SwapOutlined /> Chuyển kiện
                              </button>
                            )}
                          </div>
                        )}
                        {unit.status !== "Đã tách" && <button
                          type="button"
                          className="hu-card-location-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            showUnitLocation(unit);
                          }}
                        >
                          <EnvironmentOutlined /> Xem vị trí trên sơ đồ
                        </button>}
                      </footer>
                    </article>
                    );
                  })}
              </div>
              {activeModuleTab === "units" && visibleUnits.length < displayedUnits.length && (
                <Flex justify="center" style={{ padding: "0 0 18px" }}>
                  <Button
                    onClick={() => setVisibleUnitLimit((limit) => limit + 100)}
                  >
                    Xem thêm{" "}
                    {Math.min(100, displayedUnits.length - visibleUnits.length)} kiện
                  </Button>
                </Flex>
              )}
              {activeModuleTab === "history" && (
                <HandlingUnitUnifiedHistory
                  key={`history-${selected.sku}`}
                  sku={selected.sku}
                  entries={workspace.recentTransactions}
                  units={workspace.register}
                  currentNumbers={displaySequenceByUnitId}
                  packedLots={workspace.packedInventory}
                  onReloadSources={() => loadWorkspace(true)}
                />
              )}
            </>
          ) : (
            <Empty description="Không tìm thấy SKU demo" />
          )}
          </div>
        </section>
      </section>
      <Modal
        className="hu-unit-detail-modal"
        title={detail ? `Chi tiết kiện hàng · ${detail.id}` : "Chi tiết kiện"}
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={<Button onClick={() => setDetail(null)}>Đóng</Button>}
        width={1180}
        destroyOnHidden
      >
        {detail && (
          <div className="hu-detail-modal">
            <div className="hu-detail-top">
              <img src={imageFor(detail)} alt="Minh hoạ kiện" />
              <div className="hu-detail-main-info">
                <Flex gap={6} align="center" wrap="wrap">
                  <Tag color="blue">{detail.packageType}</Tag>
                  {detail.receiptCode && (
                    <Tag color="cyan">Phiếu nhập: {detail.receiptCode}</Tag>
                  )}
                  {detail.skuName && (
                    <Tag color="purple">SKU: {detail.skuName}</Tag>
                  )}
                  {isReturnHandlingUnit(detail) && detail.returnReference && (
                    <Tag color="gold">Mã vận đơn: {detail.returnReference}</Tag>
                  )}
                </Flex>
                <Typography.Title level={3} style={{ margin: "6px 0 2px" }}>
                  {detail.id}
                </Typography.Title>
                <Typography.Text type="secondary">
                  {detail.packageLabel || detail.packageType}
                </Typography.Text>
                <p>{detail.note || "Kiện hàng vật lý lưu trữ trong kho"}</p>
              </div>
              <div className="hu-detail-qr-box">
                <div className="hu-qr-canvas-wrap">
                  <QRCode
                    value={`https://t.me/quanlykienhang_bot?start=khui_${detail.id.replace(/[^A-Za-z0-9]/g, "_")}`}
                    size={115}
                    bordered={false}
                    color="#0f172a"
                  />
                </div>
                <code className="hu-qr-code-text">{detail.id}</code>
                {detail.status === "Đã tách" && (
                  <Typography.Text type="secondary" className="hu-split-old-qr-note">
                    QR cũ chỉ dùng tra cứu. Hãy sử dụng QR mới trên từng kiện con.
                  </Typography.Text>
                )}
                <div className="hu-label-direct-actions">
                  <Button
                    type="primary"
                    icon={<PrinterOutlined />}
                    size="middle"
                    loading={isExportingLabelPdf}
                    disabled={detail.status === "Đã tách"}
                    onClick={() => handlePrintLabels([detail], "A6")}
                    className="hu-btn-open-print"
                  >
                    PDF A6 · 100×150 mm
                  </Button>
                  <Button
                    icon={<PrinterOutlined />}
                    size="middle"
                    loading={isExportingLabelPdf}
                    disabled={detail.status === "Đã tách"}
                    onClick={() => handlePrintLabels([detail], "A7")}
                    className="hu-btn-open-print hu-btn-open-print-a7"
                  >
                    PDF A7 · 75×100 mm
                  </Button>
                </div>
              </div>
            </div>
            {detail.parentUnitCode && (
              <Alert
                type="info"
                showIcon
                icon={<ScissorOutlined />}
                message={`Kiện con được tách từ ${detail.parentUnitCode}`}
                style={{ marginBottom: 12 }}
              />
            )}
            {detail.status === "Đã tách" && detail.childUnits?.length ? (
              <Alert
                type="info"
                showIcon
                icon={<ScissorOutlined />}
                message={`Kiện cha đã tách thành ${detail.childUnits.length} kiện nhỏ`}
                description={
                  <Flex wrap gap={6} style={{ marginTop: 8 }}>
                    {detail.childUnits.map((child) => (
                      <Button
                        key={child.code}
                        size="small"
                        onClick={() => {
                          const childUnit = workspace.register.find(
                            (unit) => unit.id === child.code,
                          );
                          if (childUnit) setDetail(childUnit);
                        }}
                      >
                        Kiện {displaySequenceByUnitId.get(child.code) || child.code} · {fmt(workspace.register.find(unit => unit.id === child.code)?.currentPcs ?? child.quantity)} {detail.unitName}
                      </Button>
                    ))}
                  </Flex>
                }
                style={{ marginBottom: 12 }}
              />
            ) : null}
            <div className="hu-detail-stats">
              <div>
                <small>CÒN LẠI</small>
                <b>
                  {fmt(detail.currentPcs)} {detail.unitName}
                </b>
              </div>
              <div>
                <small>BAN ĐẦU</small>
                <b>
                  {fmt(detail.initialPcs)} {detail.unitName}
                </b>
              </div>
              <div>
                <small>VỊ TRÍ</small>
                <b>{locationFor(detail)}</b>
              </div>
              <div>
                <small>TRẠNG THÁI</small>
                {statusFor(detail.status)}
              </div>
            </div>
            <div className="hu-detail-actions-row">
              {detail.status === "Đã tách" || detail.status === "Chờ kiểm" || isReturnHandlingUnit(detail) ? (
                <Typography.Text type="secondary" className="hu-detail-action-note">
                  {isReturnHandlingUnit(detail)
                    ? "Hàng hoàn tự động gộp vào kiện đang khui cùng SKU khi còn sức chứa và không có kiện chờ kiểm."
                    : detail.status === "Đã tách"
                      ? "Kiện cha đã khóa sau khi tách; theo dõi ở các kiện con."
                      : "Kiện đang chờ kiểm; bấm Kiểm kiện và nhập số đếm thực tế."}
                </Typography.Text>
              ) : null}
              {detail.status === "Nguyên niêm phong" &&
                (() => {
                  const conflict = getIndexedConflict(detail);
                  if (conflict) {
                    const catLabel =
                      getPackageCategory(detail.packageType) === "TAI"
                        ? "tải"
                        : "thùng";
                    return (
                      <Tooltip
                        title={conflict.status === "Chờ kiểm"
                          ? pendingCheckBlockText(detail, conflict, "khui kiện mới")
                          : `SKU này đang có ${catLabel} [${conflict.id}] đang mở (còn ${fmt(conflict.currentPcs)} ${detail.unitName}). Hãy dùng hết kiện cũ trước.`}
                      >
                        <Button disabled icon={<LockOutlined />} size="middle">
                          {conflict.status === "Chờ kiểm"
                            ? `Khóa khui — cần kiểm ${conflict.id}`
                            : `Khóa khui (Chờ kiện ${conflict.id})`}
                        </Button>
                      </Tooltip>
                    );
                  }
                  return (
                    <Button
                      type="primary"
                      icon={<UnlockOutlined />}
                      size="middle"
                      style={{ background: "#00b96b", borderColor: "#00b96b" }}
                      onClick={() => handleUnsealUnit(detail)}
                    >
                      Khui kiện ngay (Mở niêm phong)
                    </Button>
                  );
                })()}
              {canRecheckHandlingUnit(detail.status) && (
                <Button
                  type="primary"
                  disabled={!canPerformUnitCheck}
                  icon={<CheckCircleOutlined />}
                  size="middle"
                  style={{ background: "#d48806", borderColor: "#d48806" }}
                  onClick={() => openShiftCheckForUnit(detail)}
                >
                  Kiểm kiện
                </Button>
              )}
              {["Nguyên niêm phong", "Đang sử dụng"].includes(detail.status) &&
                detail.currentPcs > 1 &&
                !isReturnHandlingUnit(detail) && (
                  <Button
                    icon={<ScissorOutlined />}
                    size="middle"
                    onClick={() => openSplitUnit(detail)}
                  >
                    Tách thành kiện nhỏ
                  </Button>
                )}
              {detail.status !== "Đã tách" && (
                <Dropdown
                  trigger={["click"]}
                  menu={{
                    items: [
                      ...(detail.currentPcs > 0 && !isReturnHandlingUnit(detail) &&
                        (detail.status === "Đang sử dụng" ||
                          (detail.status === "Nguyên niêm phong" && getPackageCategory(detail.packageType) === "LE"))
                        ? [{ key: "transfer", icon: <SwapOutlined />, label: "Chuyển kiện", onClick: () => openMergeReturnUnit(detail) }]
                        : []),
                      { key: "location", icon: <EnvironmentOutlined />, label: "Chuyển vị trí", onClick: () => {
                        setMovingUnit(detail);
                        moveLocationForm.setFieldsValue({
                          targetZone: detail.location?.zone || workspace.locations[0]?.code,
                          targetRack: detail.location?.rack || "",
                        });
                      } },
                    ],
                  }}
                >
                  <Button icon={<MoreOutlined />}>Thao tác khác</Button>
                </Dropdown>
              )}
            </div>
            <HandlingUnitUnifiedHistory key={detail.id} sku={detail.skuName} unitCode={detail.id} entries={workspace.recentTransactions} units={workspace.register} currentNumbers={displaySequenceByUnitId} packedLots={workspace.packedInventory} onReloadSources={() => loadWorkspace(true)} />
          </div>
        )}
      </Modal>
      <Modal
        title={
          <div className="hu-loc-modal-header">
            <div className="hu-loc-modal-title">
              <EnvironmentOutlined style={{ color: "#0f172a", fontSize: 18 }} />
              <div>
                <b>Khu vực & Vị trí lưu trữ kho</b>
                <Typography.Text
                  type="secondary"
                  style={{ display: "block", fontSize: 12 }}
                >
                  Tổng {workspace.locations.length} phân khu ·{" "}
                  {workspace.register.length} kiện hàng đang quản lý
                </Typography.Text>
              </div>
            </div>
            <Flex gap={12} align="center">
              <Segmented
                value={locModalView}
                onChange={(val) => setLocModalView(val as "map" | "list")}
                options={[
                  {
                    label: "Sơ đồ 2D trực quan",
                    value: "map",
                    icon: <CompassOutlined />,
                  },
                  {
                    label: "Danh sách quản lý",
                    value: "list",
                    icon: <AppstoreOutlined />,
                  },
                ]}
              />
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => setShowAddLocationModal(true)}
                style={{ background: "#0f172a", borderColor: "#0f172a" }}
              >
                Thêm khu vực
              </Button>
            </Flex>
          </div>
        }
        open={showLocations}
        onCancel={() => {
          setShowLocations(false);
          setLocationFocusUnit(null);
        }}
        footer={
          <Button
            onClick={() => {
              setShowLocations(false);
              setLocationFocusUnit(null);
            }}
          >
            Đóng
          </Button>
        }
        width={1060}
        destroyOnHidden
        className="hu-locations-manager-modal"
      >
        {locModalView === "map" ? (
          <div style={{ padding: "4px 0" }}>
            {locationFocusUnit && (
              <Alert
                type="success"
                showIcon
                style={{ marginBottom: 12 }}
                message={`Đang định vị kiện ${locationFocusUnit.id}`}
                description={`Kiện này hiện nằm tại ${locationFor(locationFocusUnit)}. Khu tương ứng được tô nổi bật trên sơ đồ.`}
              />
            )}
            <Warehouse2DMap
              units={workspace.register}
              onSelectUnit={(u) => setDetail(u as UnitRow)}
              onUnsealUnit={(u) => handleUnsealUnit(u as UnitRow)}
              selectedZoneCode={selectedLocationCode}
              highlightedUnitId={locationFocusUnit?.id}
              onOpenZoneManager={(zoneCode) => {
                setSelectedLocationCode(zoneCode);
                setLocModalView("list");
              }}
            />
          </div>
        ) : (
          <div className="hu-locations-manager">
            <aside className="hu-locations-sidebar">
              <Input
                className="hu-loc-search"
                placeholder="Tìm khu vực..."
                prefix={<SearchOutlined />}
                value={locationSearch}
                onChange={(e) => setLocationSearch(e.target.value)}
                allowClear
              />
              <div className="hu-locations-list">
                {filteredLocations.map((loc) => {
                  const unitsInLoc = unitsByLocation.get(loc.code) || [];
                  const totalPcs = unitsInLoc.reduce(
                    (s, u) => s + u.currentPcs,
                    0,
                  );
                  const typeMeta = locationTypeMeta(loc.type);
                  const isSelected = activeLocation?.code === loc.code;

                  return (
                    <div
                      key={loc.id}
                      className={`hu-loc-item ${isSelected ? "is-active" : ""}`}
                      onClick={() => setSelectedLocationCode(loc.code)}
                    >
                      <div className="hu-loc-item-header">
                        <div className="hu-loc-item-code">
                          <b>{loc.code}</b>
                          <Tag color={typeMeta.color} style={{ margin: 0 }}>
                            {typeMeta.label}
                          </Tag>
                        </div>
                        <span
                          className={`hu-loc-badge ${unitsInLoc.length > 0 ? "has-units" : "is-empty"}`}
                        >
                          {unitsInLoc.length} kiện
                        </span>
                      </div>
                      <div className="hu-loc-item-name">{loc.name}</div>
                      <div className="hu-loc-item-meta">
                        <span>{fmt(totalPcs)} sản phẩm tồn</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>

            <section className="hu-locations-content">
              {activeLocation ? (
                <>
                  <div className="hu-loc-detail-banner">
                    <div className="hu-loc-detail-title">
                      <div>
                        <Flex gap={8} align="center">
                          <Tag
                            color="blue"
                            style={{ fontSize: 13, padding: "2px 8px" }}
                          >
                            Mã: {activeLocation.code}
                          </Tag>
                          <Tag
                            color={locationTypeMeta(activeLocation.type).color}
                          >
                            {locationTypeMeta(activeLocation.type).label}
                          </Tag>
                        </Flex>
                        <Typography.Title
                          level={4}
                          style={{ margin: "6px 0 2px" }}
                        >
                          {activeLocation.name}
                        </Typography.Title>
                        <Typography.Text type="secondary">
                          {activeLocation.description ||
                            "Chưa có mô tả chi tiết."}
                        </Typography.Text>
                      </div>
                    </div>

                    <div className="hu-loc-summary-grid">
                      <div className="hu-loc-summary-box">
                        <small>SỐ KIỆN ĐANG LƯU</small>
                        <b>{unitsInActiveLocation.length} kiện</b>
                      </div>
                      <div className="hu-loc-summary-box">
                        <small>TỔNG SẢN PHẨM TỒN</small>
                        <b>{fmt(totalPcsInActiveLocation)} đơn vị</b>
                      </div>
                      <div className="hu-loc-summary-box">
                        <small>SỐ SKU HIỆN DIỆN</small>
                        <b>{skusInActiveLocation.length} SKU</b>
                      </div>
                    </div>
                  </div>

                  <div className="hu-loc-units-section">
                    <Flex
                      justify="space-between"
                      align="center"
                      style={{ marginBottom: 10 }}
                    >
                      <Typography.Title level={5} style={{ margin: 0 }}>
                        Danh sách kiện hàng tại {activeLocation.code} (
                        {unitsInActiveLocation.length})
                      </Typography.Title>
                    </Flex>

                    {unitsInActiveLocation.length > 0 ? (
                      <div className="hu-loc-units-list">
                        {unitsInActiveLocation.map((unit) => (
                          <div key={unit.id} className="hu-loc-unit-card">
                            <div className="hu-loc-unit-left">
                              <div className="hu-loc-unit-code-row">
                                <b>{unit.id}</b>
                                {statusFor(unit.status)}
                                {unit.receiptCode && (
                                  <span className="hu-receipt-badge">
                                    {unit.receiptCode}
                                  </span>
                                )}
                              </div>
                              <div className="hu-loc-unit-sku">
                                <strong>{unit.skuName}</strong> ·{" "}
                                {unit.packageLabel || unit.packageType}
                              </div>
                              <div className="hu-loc-unit-note">
                                {unit.location?.rack
                                  ? `Kệ / Ngăn: ${unit.location.rack}`
                                  : "Chưa gắn kệ cụ thể"}
                                {unit.note ? ` · ${unit.note}` : ""}
                              </div>
                            </div>
                            <div className="hu-loc-unit-right">
                              <div className="hu-loc-unit-qty">
                                <small>Còn lại</small>
                                <strong>{fmt(unit.currentPcs)}</strong>
                                <small>{unit.unitName}</small>
                              </div>
                              <Flex gap={6} align="center">
                                <Button
                                  size="small"
                                  icon={<SwapOutlined />}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMovingUnit(unit);
                                    moveLocationForm.setFieldsValue({
                                      targetZone:
                                        unit.location?.zone ||
                                        workspace.locations[0]?.code,
                                      targetRack: unit.location?.rack || "",
                                    });
                                  }}
                                >
                                  Chuyển vị trí
                                </Button>
                                <Button
                                  size="small"
                                  type="primary"
                                  ghost
                                  icon={<EyeOutlined />}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDetail(unit);
                                  }}
                                >
                                  Chi tiết
                                </Button>
                              </Flex>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="Khu vực này hiện chưa có kiện hàng nào."
                      />
                    )}
                  </div>
                </>
              ) : (
                <Empty description="Chọn khu vực lưu trữ để xem chi tiết." />
              )}
            </section>
          </div>
        )}
      </Modal>

      <Modal
        title="Thêm khu vực lưu trữ mới"
        open={showAddLocationModal}
        onCancel={() => {
          addLocationForm.resetFields();
          setShowAddLocationModal(false);
        }}
        onOk={handleAddLocation}
        okText="Thêm khu vực"
        destroyOnHidden
      >
        <Form
          form={addLocationForm}
          layout="vertical"
          initialValues={{ type: "STORAGE" }}
        >
          <Form.Item
            name="code"
            label="Mã khu vực (Zone Code)"
            rules={[
              {
                required: true,
                message: "Nhập mã khu vực (ví dụ: A3, B1, LE-01)",
              },
            ]}
          >
            <Input placeholder="Ví dụ: A3, B1, KE-02" />
          </Form.Item>
          <Form.Item
            name="name"
            label="Tên khu vực"
            rules={[
              {
                required: true,
                message: "Nhập tên khu vực (ví dụ: Khu A3 - Kệ cao tầng 3)",
              },
            ]}
          >
            <Input placeholder="Ví dụ: Khu A3 - Kệ cao tầng 3" />
          </Form.Item>
          <Form.Item
            name="type"
            label="Loại khu vực"
            rules={[{ required: true }]}
          >
            <Select
              options={[
                { value: "STORAGE", label: "Khu lưu trữ chính (Storage Zone)" },
                {
                  value: "LOOSE",
                  label: "Khu hàng lẻ / Soạn hàng (Loose / Picking)",
                },
                {
                  value: "PACKING",
                  label: "Khu đóng gói & xuất hàng (Packing / Staging)",
                },
                {
                  value: "QUARANTINE",
                  label: "Khu kiểm định / Chờ xử lý (Quarantine)",
                },
              ]}
            />
          </Form.Item>
          <Form.Item name="description" label="Mô tả / Ghi chú">
            <Input.TextArea
              rows={3}
              placeholder="Mô tả công năng và vị trí của khu vực..."
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={
          editingUnit ? `Sửa thông tin kiện · ${editingUnit.id}` : "Sửa kiện"
        }
        open={!!editingUnit}
        onCancel={() => {
          if (isSavingUnitEdit) return;
          setEditingUnit(null);
          editUnitForm.resetFields();
        }}
        onOk={handleEditUnitSubmit}
        okText="Lưu thay đổi"
        cancelText="Hủy"
        confirmLoading={isSavingUnitEdit}
        closable={!isSavingUnitEdit}
        maskClosable={!isSavingUnitEdit}
        destroyOnHidden
        width={640}
        className="hu-edit-unit-modal"
      >
        {editingUnit && (
          <Form form={editUnitForm} layout="vertical">
            <div className="hu-edit-unit-identity">
              <div>
                <small>MÃ KIỆN</small>
                <b>{editingUnit.id}</b>
              </div>
              <div>
                <small>SKU CỐ ĐỊNH</small>
                <b>{editingUnit.skuName}</b>
              </div>
              <Tag color="blue">{editingUnit.status}</Tag>
            </div>

            <Alert
              type="info"
              showIcon
              message="Mã kiện và SKU được khóa để bảo vệ lịch sử truy vết. Nếu chọn nhầm SKU, hãy tạo kiện đúng thay vì đổi danh tính kiện này."
              style={{ marginBottom: 16 }}
            />

            <Form.Item
              name="packagingName"
              label="Loại kiện / quy cách đóng gói"
              rules={[{ required: true, message: "Chọn loại kiện" }]}
            >
              <Select
                options={[
                  { value: "Tải dứa", label: "Tải dứa" },
                  { value: "Thùng carton", label: "Thùng carton" },
                  { value: "Túi lẻ", label: "Túi lẻ / hàng rời" },
                ]}
              />
            </Form.Item>

            <Flex gap={12}>
              <Form.Item
                name="initialQuantity"
                label={`Số lượng ban đầu (${editingUnit.unitName})`}
                rules={[
                  { required: true, message: "Nhập số lượng ban đầu" },
                  { type: "number", min: 1, message: "Tối thiểu là 1" },
                ]}
                style={{ flex: 1 }}
              >
                <InputNumber
                  min={1}
                  precision={0}
                  addonAfter={editingUnit.unitName}
                  style={{ width: "100%" }}
                />
              </Form.Item>
              <Form.Item
                name="remainingQuantity"
                label={`Số lượng còn lại (${editingUnit.unitName})`}
                dependencies={["initialQuantity"]}
                rules={[
                  { required: true, message: "Nhập số lượng còn lại" },
                  ({ getFieldValue }) => ({
                    validator: (_, value) =>
                      Number(value) >= 0 &&
                      Number(value) <= Number(getFieldValue("initialQuantity"))
                        ? Promise.resolve()
                        : Promise.reject(
                            new Error("Phải từ 0 đến số lượng ban đầu"),
                          ),
                  }),
                ]}
                style={{ flex: 1 }}
              >
                <InputNumber
                  min={0}
                  precision={0}
                  addonAfter={editingUnit.unitName}
                  style={{ width: "100%" }}
                />
              </Form.Item>
            </Flex>

            <Flex gap={12}>
              <Form.Item
                name="zone"
                label="Khu vực"
                rules={[{ required: true, message: "Chọn khu vực" }]}
                style={{ flex: 1 }}
              >
                <Select
                  showSearch
                  options={workspace.locations.map((location) => ({
                    value: location.code,
                    label: `${location.code} · ${location.name}`,
                  }))}
                />
              </Form.Item>
              <Form.Item name="rack" label="Kệ / ngăn" style={{ flex: 1 }}>
                <Input placeholder="Ví dụ: Kệ 02, tầng 1" />
              </Form.Item>
            </Flex>

            <Form.Item
              name="note"
              label="Lý do chỉnh sửa"
              rules={[{ required: true, message: "Nhập lý do để lưu lịch sử" }]}
              style={{ marginBottom: 0 }}
            >
              <Input.TextArea
                rows={3}
                placeholder="Ví dụ: Nhập nhầm 50 gói, kiểm thực tế là 48 gói"
              />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <Modal
        title={
          <div className="hu-shift-check-title">
            <span className="hu-shift-check-title-icon">
              <CheckCircleOutlined />
            </span>
            <div>
              <b>{shiftCheckFocusCode ? "Kiểm kiện" : shiftCheckScope === "mandatory" ? "Kiểm và chốt kiện" : "Kiểm cuối ca"}</b>
              <small>
                {shiftCheckFocusCode ? `Kiểm lại kiện ${shiftCheckFocusCode}, không phụ thuộc phát sinh xuất hàng` : shiftCheckScope === "mandatory"
                  ? "Chỉ gồm các kiện đang ở trạng thái Chờ kiểm"
                  : `Đối chiếu kiện có biến động và kiện chờ kiểm · ${workspace.shiftCheckPolicy?.shiftLabel || "ca hiện tại"} · hạn ${workspace.shiftCheckPolicy?.currentShift === "midday" ? "12:30" : "20:00"}`}
              </small>
            </div>
            {!shiftCheckFocusCode && shiftCheckScope === "all" && (
              <Segmented
                className="hu-shift-check-views"
                value={shiftCheckView}
                disabled={isSubmittingShiftCheck}
                onChange={(value) => setShiftCheckView(value as "pending" | "history")}
                options={[
                  { value: "pending", label: `Cần kiểm (${shiftCheckTotal})`, disabled: shiftCheckTotal === 0 },
                  { value: "history", label: `Đã kiểm hôm nay (${todayShiftChecks.length})` },
                ]}
              />
            )}
            {!shiftCheckFocusCode && shiftCheckView === "pending" && <ShiftFamilySearch
              families={["all", ...shiftCheckFamilies]}
              family={shiftCheckFamily}
              busy={isSubmittingShiftCheck}
              onFamily={setShiftCheckFamily}
            />}
          </div>
        }
        open={showShiftCheckModal}
        onCancel={() => {
          if (isSubmittingShiftCheck) return;
          setShowShiftCheckModal(false);
          setShiftCheckDrafts({});
          setShiftCheckFocusCode(null);
          setShiftCheckSnapshot([]);
        }}
        onOk={() => void submitCombinedCheck()}
        okText={shiftCheckIncludesCombos
          ? `Hoàn tất kiểm ${shiftCheckEnteredTotal}/${shiftCheckTotal}`
          : `${shiftCheckScope === "mandatory" ? "Chốt" : "Hoàn tất kiểm"} ${shiftCheckEnteredCount}/${shiftCheckBatchCandidates.length} kiện`}
        okButtonProps={{ disabled: !canSubmitCombinedCheck }}
        footer={shiftCheckView === "history" ? (_, { CancelBtn }) => <CancelBtn /> : undefined}
        cancelText={shiftCheckView === "history" ? "Đóng" : "Để kiểm sau"}
        confirmLoading={isSubmittingShiftCheck}
        closable={!isSubmittingShiftCheck}
        maskClosable={!isSubmittingShiftCheck}
        cancelButtonProps={{ disabled: isSubmittingShiftCheck }}
        centered={false}
        transitionName=""
        width={1240}
        destroyOnHidden
        className="hu-shift-check-modal"
      >
        {shiftCheckView === "history" ? (
          <HandlingUnitShiftHistory entries={todayShiftChecks} describe={describeShiftHistoryUnit} />
        ) : <div className={shiftCheckIncludesCombos ? "hu-shift-merged" : "hu-shift-merged is-units-only"}>
        {shiftCheckIncludesCombos && <div className="hu-shift-kind-bar">
          <Segmented value={shiftCheckKind} disabled={isSubmittingShiftCheck} onChange={value => setShiftCheckKind(value as "all" | "units" | "combo")}
            options={[
              { value: "all", label: `Tất cả (${shiftCheckTotal})` },
              { value: "units", label: `Kiện hàng (${shiftCheckBatchCandidates.length})` },
              { value: "combo", label: `Combo đóng sẵn (${comboShift.summary.total})` },
            ]} />
          <span>Kiện và {comboShift.summary.total} combo ngẫu nhiên hôm nay nộp cùng một lần · hạn ca chiều.</span>
        </div>}
        {(!shiftCheckIncludesCombos || (shiftCheckKind !== "combo" && shiftCheckBatchCandidates.length > 0)) && <HandlingUnitShiftChecklist
          items={visibleShiftCheckCandidates}
          drafts={shiftCheckDrafts}
          family={shiftCheckFamily}
          families={shiftCheckFamilies}
          entered={shiftCheckEnteredCount}
          total={shiftCheckBatchCandidates.length}
          remaining={shiftCheckFocusCode ? 0 : Math.max(0, scopeShiftCandidates(shiftCheckSnapshot, "all").length - shiftCheckBatchCandidates.length)}
          date={new Date(`${workspace.shiftCheckPolicy?.date || localDayKey(new Date())}T12:00:00+07:00`).toLocaleDateString("vi-VN")}
          reasons={SHIFT_CHECK_REASONS}
          single={!!shiftCheckFocusCode}
          busy={isSubmittingShiftCheck}
          onFamily={setShiftCheckFamily}
          onDraft={updateShiftCheckDraft}
        />}
        {shiftCheckIncludesCombos && shiftCheckKind !== "units" && <ShiftComboCheckRows
          rows={comboShift.rows}
          entries={comboShift.entries}
          rowState={comboShift.rowState}
          onChange={comboShift.setEntry}
          reasons={SHIFT_CHECK_REASONS}
          catalog={workspace.catalog}
          disabled={isSubmittingShiftCheck}
        />}
        </div>}
      </Modal>

      {
        <HandlingUnitShiftScopeModal
          canEditPolicy={canEditShiftScope}
          canEditAdminSettings={isAdmin}
          thresholds={workspace.shiftCheckPolicy?.checkThresholds}
          minThreshold={workspace.shiftCheckPolicy?.checkThresholdMin}
          open={showShiftScopeModal}
          products={shiftScopeProducts}
          selectedIds={workspace.shiftCheckPolicy?.checkProductIds ?? null}
          shiftMode={workspace.shiftCheckPolicy?.checkShiftMode}
          fineAmount={workspace.shiftCheckPolicy?.fineAmount}
          updatedBy={workspace.shiftCheckPolicy?.checkScopeUpdatedBy}
          updatedAt={workspace.shiftCheckPolicy?.checkScopeUpdatedAt}
          comboCheckSettings={comboCheck?.settings}
          onClose={() => setShowShiftScopeModal(false)}
          onSaved={() => void loadWorkspace(true)}
        />
      }

      <Modal
        title={
          checkingUnit ? (
            <div className="hu-final-check-title">
              <span className="hu-final-check-title-icon">
                <CheckCircleOutlined />
              </span>
              <div>
                <b>Kiểm thực tế cuối kiện</b>
                <small>Kiện {checkingUnit.id}</small>
              </div>
            </div>
          ) : (
            "Kiểm thực tế cuối kiện"
          )
        }
        open={showFinalCheckModal}
        onCancel={() => {
          if (isFinalizingCheck) return;
          setShowFinalCheckModal(false);
          setCheckingUnit(null);
          finalCheckForm.resetFields();
        }}
        onOk={handleFinalCheckSubmit}
        okText={
          finalPickVerification === "MISMATCH"
            ? "Cập nhật số còn lại"
            : "Xác nhận kiện đã hết"
        }
        cancelText="Để kiểm sau"
        confirmLoading={isFinalizingCheck}
        closable={!isFinalizingCheck}
        maskClosable={!isFinalizingCheck}
        cancelButtonProps={{ disabled: isFinalizingCheck }}
        destroyOnHidden
        centered
        width={620}
        className={`hu-final-check-modal ${finalPickVerification === "MISMATCH" ? "is-mismatch" : "is-match"}`}
      >
        {checkingUnit && (
          <Form form={finalCheckForm} layout="vertical">
            <div className="hu-final-check-hero">
              <div className="hu-final-check-hero-icon">!</div>
              <div>
                  <strong>Kiện đang ở trạng thái Chờ kiểm</strong>
                  <p>
                  Sổ kiện đã về <b>0 {checkingUnit.unitName}</b>. Hãy nhìn và
                  đếm trực tiếp trong kiện trước khi xác nhận.
                  </p>
              </div>
            </div>

            <div className="hu-final-check-summary">
              <div>
                <small>MÃ KIỆN</small>
                <b>{checkingUnit.id}</b>
              </div>
              <div>
                <small>SKU</small>
                <b>{checkingUnit.skuName}</b>
              </div>
              <div>
                <small>TỒN THEO SỔ</small>
                <b>0 {checkingUnit.unitName}</b>
              </div>
            </div>

            <Form.Item
              name="finalVerification"
              label="Kết quả kiểm đếm thực tế"
              rules={[{ required: true, message: "Hãy chọn kết quả kiểm kiện." }]}
              className="hu-final-check-result"
            >
              <Radio.Group className="hu-final-check-options">
                <Radio.Button value="MATCH" className="hu-final-check-option match">
                  <CheckCircleOutlined />
                  <span>
                    <b>Hết sạch, khớp sổ</b>
                    <small>Thực tế không còn gói nào</small>
                  </span>
                </Radio.Button>
                <Radio.Button value="MISMATCH" className="hu-final-check-option mismatch">
                  <InfoCircleOutlined />
                  <span>
                    <b>Vẫn còn hàng</b>
                    <small>Nhập lại số lượng tìm thấy</small>
                  </span>
                </Radio.Button>
              </Radio.Group>
            </Form.Item>
            {finalPickVerification === "MISMATCH" && (
              <div className="hu-final-check-recount">
                <Form.Item
                  name="actualQuantity"
                  label="Số gói thực tế còn trong kiện"
                  rules={[
                    { required: true, message: "Hãy nhập số lượng thực tế còn lại." },
                    {
                      type: "number",
                      min: 1,
                      max: checkingUnit.initialPcs,
                      message: `Số lượng từ 1 đến ${checkingUnit.initialPcs}`,
                    },
                  ]}
                >
                  <InputNumber
                    min={1}
                    max={checkingUnit.initialPcs}
                    precision={0}
                    autoFocus
                    addonAfter={checkingUnit.unitName}
                    placeholder="Ví dụ: 1 hoặc 2"
                    style={{ width: "100%" }}
                  />
                </Form.Item>
                <p>
                  Sau khi cập nhật, kiện sẽ quay lại <b>Đang sử dụng</b> với số
                  tồn thực tế này.
                </p>
              </div>
            )}
            <Form.Item
              name="note"
              label="Ghi chú kiểm đếm (tuỳ chọn)"
              style={{ marginBottom: 0 }}
            >
              <Input placeholder="Ví dụ: Còn sót dưới đáy kiện..." />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <Modal
        title={
          movingUnit
            ? `Điều chuyển vị trí kiện ${movingUnit.id}`
            : "Chuyển vị trí kiện"
        }
        open={!!movingUnit}
        onCancel={() => {
          if (isMovingUnit) return;
          setMovingUnit(null);
          moveLocationForm.resetFields();
        }}
        onOk={handleMoveUnitSubmit}
        confirmLoading={isMovingUnit}
        maskClosable={!isMovingUnit}
        closable={!isMovingUnit}
        okText="Xác nhận chuyển"
        destroyOnHidden
      >
        {movingUnit && (
          <Form form={moveLocationForm} layout="vertical">
            <div className="hu-move-preview">
              <div>
                <strong>Mã kiện:</strong> <code>{movingUnit.id}</code>
              </div>
              <div>
                <strong>Sản phẩm / SKU:</strong> {movingUnit.skuName}
              </div>
              <div>
                <strong>Số lượng:</strong> {fmt(movingUnit.currentPcs)}{" "}
                {movingUnit.unitName}
              </div>
              <div>
                <strong>Vị trí hiện tại:</strong>{" "}
                <Tag color="orange">{locationFor(movingUnit)}</Tag>
              </div>
            </div>
            <Form.Item
              name="targetZone"
              label="Khu vực lưu trữ đích"
              rules={[{ required: true, message: "Chọn khu vực chuyển đến" }]}
              style={{ marginTop: 14 }}
            >
              <Select
                options={workspace.locations.map((loc) => ({
                  value: loc.code,
                  label: `${loc.code} · ${loc.name} (${locationTypeMeta(loc.type).label})`,
                }))}
              />
            </Form.Item>
            <Form.Item name="targetRack" label="Kệ / Ngăn chi tiết (tuỳ chọn)">
              <Input placeholder="Ví dụ: Kệ 01, Kệ A-12, Tầng 2" />
            </Form.Item>
          </Form>
        )}
      </Modal>
      <Modal
        open={showQrSetup}
        onCancel={() => setShowQrSetup(false)}
        width={760}
        destroyOnHidden
        className="hu-qr-setup-modal"
        title={
          <Flex align="center" gap={8}>
            <QrcodeOutlined style={{ color: "#00b96b", fontSize: 18 }} />
            <div>
              <b style={{ fontSize: 15 }}>Tạo mã QR</b>
              <Typography.Text type="secondary" style={{ display: "block", fontSize: 11 }}>
                Phát hành & in tem QR kiện hàng
              </Typography.Text>
            </div>
          </Flex>
        }
        footer={
          qrModalTab === "create" ? (
            <Flex justify="space-between" align="center" style={{ width: "100%" }}>
              <Button type="link" size="small" onClick={() => setQrModalTab("ledger")}>
                Xem sổ tem đã in ({workspace.qrLabels.length})
              </Button>
              <Flex gap={8}>
                <Button onClick={() => setShowQrSetup(false)}>Hủy</Button>
                <Button
                  type="primary"
                  icon={<QrcodeOutlined />}
                  loading={isIssuingQrLabels}
                  onClick={issueQrLabels}
                >
                  Phát hành tem QR
                </Button>
              </Flex>
            </Flex>
          ) : (
            <Flex justify="space-between" align="center" style={{ width: "100%" }}>
              <Button type="primary" ghost icon={<PlusOutlined />} onClick={() => setQrModalTab("create")}>
                Tạo thêm tem mới
              </Button>
              <Button onClick={() => setShowQrSetup(false)}>Đóng</Button>
            </Flex>
          )
        }
      >
        <div style={{ marginBottom: 12 }}>
          <Segmented
            block
            value={qrModalTab}
            onChange={(val) => setQrModalTab(val as "create" | "ledger")}
            options={[
              {
                value: "create",
                label: (
                  <span style={{ fontWeight: 600, padding: "2px 8px" }}>
                    <PlusOutlined style={{ marginRight: 6 }} /> Phát hành tem mới
                  </span>
                ),
              },
              {
                value: "ledger",
                label: (
                  <span style={{ fontWeight: 600, padding: "2px 8px" }}>
                    <HistoryOutlined style={{ marginRight: 6 }} /> Sổ tem đã in ({workspace.qrLabels.length})
                  </span>
                ),
              },
            ]}
          />
        </div>

        {qrModalTab === "create" ? (
          <>
            <Form form={qrSetupForm} layout="vertical">
              <div className="hu-qr-setup-grid">
                <Form.Item name="sku" label="SKU / phân loại" rules={[{ required: true, message: "Chọn SKU" }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder="Chọn SKU cần in tem"
                    options={workspace.catalog.map((item) => ({ value: item.sku, label: `${item.sku} · ${item.variantName}` }))}
                    onChange={(sku) => {
                      const product = workspace.catalog.find((item) => item.sku === sku);
                      const existingSpec = latestQrSuggestion(sku);
                      qrSetupForm.setFieldsValue({
                        baseUnit: existingSpec?.baseUnit || product?.unitName || "Gói",
                        packagingName: existingSpec?.name || undefined,
                        conversionFactor: existingSpec?.conversionFactor || undefined,
                        supplierId: existingSpec?.supplierId || undefined,
                      });
                    }}
                  />
                </Form.Item>
                <Form.Item
                  name="supplierId"
                  label="Nhà cung cấp"
                  rules={[{ required: true, message: "Chọn nhà cung cấp trước khi tạo mã QR" }]}
                >
                  <Select allowClear placeholder="Lấy nguồn mặc định đã có" options={workspace.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))} />
                </Form.Item>
                <Form.Item name="packagingName" label="Dạng kiện" rules={[{ required: true, message: "Chọn dạng kiện" }]}>
                  <Select
                    placeholder="Chọn dạng kiện"
                    options={[
                      { value: "Tải", label: "Tải" },
                      { value: "Thùng", label: "Thùng" },
                      { value: "Lẻ", label: "Lẻ" },
                    ]}
                  />
                </Form.Item>
                <Form.Item name="conversionFactor" label="Quy đổi về đơn vị nhỏ nhất" rules={[{ required: true, message: "Nhập hệ số quy đổi" }, { type: "number", max: 500, message: "Mỗi kiện tối đa 500 đơn vị" }]}>
                  <InputNumber min={1} max={500} precision={0} style={{ width: "100%" }} addonAfter="đơn vị" />
                </Form.Item>
                <Form.Item name="baseUnit" label="Đơn vị nhỏ nhất" rules={[{ required: true, message: "Nhập đơn vị cơ sở" }]}>
                  <Input placeholder="Ví dụ: gói, hộp, cái" />
                </Form.Item>
                <Form.Item name="quantity" label="Số tem cần in" rules={[{ required: true, message: "Nhập số tem" }]}>
                  <InputNumber min={1} max={500} precision={0} style={{ width: "100%" }} addonAfter="tem" />
                </Form.Item>
                <Form.Item name="zone" label="Khu vực lưu kho" className="hu-qr-field-full" rules={[{ required: true, message: "Chọn khu vực lưu kho trước khi phát hành tem" }]}>
                  <QrZonePicker units={workspace.register} locations={workspace.locations} />
                </Form.Item>
              </div>
              <div className="hu-qr-quick-hint">
                <InfoCircleOutlined style={{ color: "#0284c7" }} />
                <span>QR lưu đúng quy cách và vị trí kho để tự nhận khi quét nhập kho.</span>
              </div>
            </Form>
            {issuedQrLabels.length > 0 && (
              <div className="hu-qr-issued-result">
                <Flex justify="space-between" align="center" gap={12} wrap="wrap">
                  <b>Đã tạo {issuedQrLabels.length} tem QR</b>
                  <Flex gap={8} align="center" wrap="wrap">
                    <Button type="primary" icon={<PrinterOutlined />} loading={isExportingLabelPdf} onClick={() => handlePrintLabels(printUnits, "A6")}>
                      PDF A6 · 100×150
                    </Button>
                    <Button icon={<PrinterOutlined />} loading={isExportingLabelPdf} onClick={() => handlePrintLabels(printUnits, "A7")}>
                      PDF A7 · 75×100
                    </Button>
                  </Flex>
                </Flex>
                <div className="hu-qr-issued-codes">{issuedQrLabels.slice(0, 12).map((label) => <Tag key={label.code} color="green">{label.code}</Tag>)}{issuedQrLabels.length > 12 && <Tag>+{issuedQrLabels.length - 12} tem</Tag>}</div>
              </div>
            )}
          </>
        ) : (
          <div className="hu-qr-ledger">
            <Flex justify="space-between" align="center" style={{ marginBottom: 10 }}>
              <div><b>Danh sách tem đã phát hành</b><Typography.Text type="secondary"> · In lại tem bất kỳ lúc nào</Typography.Text></div>
              <Tag color="blue">{workspace.qrLabels.length} tem còn hiệu lực</Tag>
            </Flex>
            {workspace.qrLabels.length ? (
              <div className="hu-qr-ledger-list">
                {workspace.qrLabels.map((label) => (
                  <div className="hu-qr-ledger-row" key={label.code}>
                    <span><QrcodeOutlined /></span>
                    <div>
                      <b>{label.code}</b>
                      <small>{label.sku} · {label.packagingName} = {fmt(Number(label.conversionFactor))} {label.baseUnit}</small>
                      <small>Vị trí: {locationFor({ location: qrLabelLocation(label) } as UnitRow)}</small>
                    </div>
                    <div className="hu-qr-ledger-meta">
                      <small>{label.supplierName || "Chưa gán NCC"}</small>
                      <div>
                        <Tag color={label.status === "printed" ? "green" : label.status === "issued" ? "blue" : "gold"}>{label.status === "printed" ? "Đã in / chưa nhập" : label.status === "issued" ? "Chờ in" : "Đang quét"}</Tag>
                        {(label.status === "issued" || label.status === "printed") && (
                          <Flex gap={4} wrap="wrap" justify="end">
                            <Button size="small" type="primary" icon={<PrinterOutlined />} loading={isExportingLabelPdf} onClick={() => openQrLabelPrint(label, "A6")}>
                              {label.status === "printed" ? "In lại A6" : "In A6"}
                            </Button>
                            <Button size="small" icon={<PrinterOutlined />} loading={isExportingLabelPdf} onClick={() => openQrLabelPrint(label, "A7")}>
                              {label.status === "printed" ? "In lại A7" : "In A7"}
                            </Button>
                          </Flex>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa phát hành tem QR nào" />}
          </div>
        )}
      </Modal>
      <Modal
        open={showQuickCreate}
        onCancel={() => setShowQuickCreate(false)}
        footer={null}
        width={1180}
        destroyOnHidden
        className="hu-quick-create-modal"
        title={<div className="hu-quick-modal-title"><QrcodeOutlined /> <span>Nhập kho nhanh</span><small>Quét hàng nguyên kiện hoặc thêm thủ công cho hàng lẻ</small></div>}
      >
        <div className="hu-quick-create">
          <section className="hu-quick-scan-workspace">
            <div className="hu-quick-entry-guide"><b>Tách hàng trước khi nhập</b><p>Ví dụ 1.200 gói: nhập lần lượt 500, 500 và 200. Hệ thống tạo từng kiện và in tem số thứ tự sau khi xác nhận.</p><Button size="small" type="link" onClick={() => setShowLegacyQrEntry(value => !value)}>{showLegacyQrEntry ? 'Ẩn ô quét QR' : 'Hiện ô quét QR'}</Button></div>
            {showLegacyQrEntry && <>
            <div className="hu-quick-scan-head">
              <div>
                <h3>Quét QR kiện hàng</h3>
                <p>Quét mã QR trên tem đã phát hành để tự điền đúng SKU, quy cách và số lượng kiện.</p>
              </div>
              <span className="hu-quick-ready"><i /> Sẵn sàng quét</span>
            </div>
            <Input
              ref={quickScanInputRef}
              autoFocus
              className="hu-quick-scan-input"
              prefix={<QrcodeOutlined />}
              placeholder="Đang chờ quét QR..."
              onChange={() => {
                if (quickScanError) setQuickScanError("");
              }}
              onPressEnter={(event) => addQuickScan(event.currentTarget.value)}
              suffix={<Button type="link" onClick={() => addQuickScan()}>Thêm</Button>}
            />
            {quickScanError && (
              <Alert
                className="hu-quick-scan-error"
                type="error"
                showIcon
                message={quickScanError}
              />
            )}
            {quickLastCode && (
              <div className="hu-quick-last-scan">
                <CheckCircleOutlined /> Đã quét: <b>{quickLastCode}</b>
              </div>
            )}
            </>}
            <div className="hu-quick-manual-entry">
              <div className="hu-quick-manual-title">
                <div><PlusOutlined /><span><b>Thêm một kiện</b><small>Ghi đúng số lượng ban đầu thực tế của kiện đã tách</small></span></div>
              </div>
              <div className="hu-quick-manual-fields">
                <Select
                  showSearch
                  optionFilterProp="label"
                  value={quickManualSku}
                  placeholder="Chọn SKU / màu của kiện"
                  options={workspace.catalog.map((item) => ({
                    value: item.sku,
                    label: `${item.sku} · ${item.variantName} (${item.unitName})`,
                  }))}
                  onChange={(sku) => setQuickManualSku(sku)}
                />
                <InputNumber
                  min={1}
                  precision={0}
                  value={quickManualQuantity}
                  placeholder="Số lượng"
                  addonAfter={workspace.catalog.find((item) => item.sku === quickManualSku)?.unitName || "ĐVT"}
                  onChange={(value) => setQuickManualQuantity(Number(value || 0) || undefined)}
                  onPressEnter={addQuickManualLine}
                />
                <Select
                  showSearch
                  optionFilterProp="label"
                  value={quickManualSupplierId}
                  placeholder="Nhà cung cấp"
                  options={workspace.suppliers.map((supplier: any) => ({
                    value: Number(supplier.id),
                    label: supplier.name,
                  }))}
                  onChange={(supplierId) => setQuickManualSupplierId(Number(supplierId))}
                />
                <Button type="primary" icon={<PlusOutlined />} onClick={addQuickManualLine}>Thêm</Button>
              </div>
            </div>
            <div className="hu-quick-list-head">
              <b>Danh sách hàng nhập ({quickLoadTotal} kiện · {quickManualLines.length} dòng thủ công)</b>
              <Button size="small" danger icon={<DeleteOutlined />} onClick={() => setQuickScanLines([])} disabled={!quickScanLines.length}>Xóa tất cả</Button>
            </div>
            <div className="hu-quick-lines" aria-live="polite">
              {quickScanLines.length ? quickScanLines.map((line) => (
                <div className={`hu-quick-line ${line.source === "MANUAL" ? "is-manual" : ""}`} key={line.id}>
                  <span className="hu-quick-qr">{line.source === "MANUAL" ? <PlusOutlined /> : <QrcodeOutlined />}</span>
                  <div className="hu-quick-product"><b>{line.productName}</b><small>{line.source === "MANUAL" ? `${line.sku} · Hàng lẻ · ${line.supplierName}` : `${line.sku} · ${line.packagingName} · 1 ${line.packagingName} = ${fmt(line.conversionFactor)} ${line.baseUnit}`}</small></div>
                  {line.source !== "MANUAL" && <span className="hu-quick-fixed-load">1 kiện</span>}
                  {line.source !== "MANUAL" && <span className="hu-quick-equals">=</span>}
                  <b className="hu-quick-conversion">{fmt(line.conversionFactor)} {line.baseUnit}</b>
                  <Button type="text" danger icon={<DeleteOutlined />} onClick={() => setQuickScanLines((previous) => previous.filter((item) => item.id !== line.id))} aria-label={`Xóa ${line.qrCode || line.sku}`} />
                </div>
              )) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Thêm từng kiện đã tách thực tế để bắt đầu" className="hu-quick-empty" />
              )}
            </div>
            <div className="hu-quick-total"><InboxOutlined /><span>Tạm nhập kho:</span>{quickLoadTotal > 0 && <b>{quickLoadTotal} kiện</b>}{quickLoadTotal > 0 && quickManualLines.length > 0 && <i>+</i>}{quickManualLines.length > 0 && <strong>{quickManualSummary} hàng lẻ</strong>}{quickManualLines.length === 0 && quickLoadTotal > 0 && <><i>=</i><strong>{fmt(quickPieceTotal)} {quickBaseUnit}</strong></>}</div>
          </section>
          <aside className="hu-quick-receipt">
            <div className="hu-quick-receipt-head"><h3>Phiếu nhập kho</h3><span>Đơn vị nhập: <b>{quickBaseUnit}</b></span></div>
            <dl className="hu-quick-receipt-meta">
              <div className="hu-quick-supplier-row">
                <dt>Nhà cung cấp</dt>
                <dd>
                  <span>{quickSupplierNames.length === 0 ? "Chưa xác định" : quickSupplierNames.length === 1 ? quickSupplierNames[0] : "Nhiều nhà cung cấp — sẽ tách phiếu"}</span>
                  {quickSupplierNames.length === 1 && <Tag color={quickManualLines.length ? "gold" : "green"}>{quickManualLines.length ? (quickQrLines.length ? "QR + thủ công" : "Thủ công") : "Từ QR"}</Tag>}
                  {quickQrLines.length > 0 && <Button type="link" size="small" onClick={() => message.info("Nhà cung cấp của kiện được xác định từ tem quét. Hàng lẻ chọn nhà cung cấp ngay khi thêm thủ công.")}>Đổi</Button>}
                </dd>
              </div>
              <div><dt>Mã phiếu nhập</dt><dd>Tự tạo khi xác nhận</dd></div>
              <div><dt>Ngày nhập</dt><dd>Ghi nhận khi xác nhận</dd></div>
            </dl>
            <div className="hu-quick-company-groups">
              {quickReceiptCompanyGroups.length ? quickReceiptCompanyGroups.map((group) => (
                <section className={`hu-quick-company-group ${group.companyName === "Chưa gán công ty" ? "is-unassigned" : ""}`} key={group.companyName}>
                  <header className="hu-quick-company-header">
                    <div>
                      <span>Công ty hàng hóa</span>
                      <b>{group.companyName}</b>
                    </div>
                    <Tag color={group.companyName === "Chưa gán công ty" ? "error" : "purple"}>{group.rows.length} SKU</Tag>
                  </header>
                  <div className="hu-quick-receipt-table">
                    <div className="hu-quick-receipt-table-head hu-quick-receipt-table-head-edit"><span>Sản phẩm</span><span>ĐVT</span><span>SL</span><span>Giá nhập</span></div>
                    {group.rows.map((line) => (
                      <div className="hu-quick-receipt-table-row hu-quick-receipt-table-row-edit" key={line.sku}>
                        <div>
                          <span>{line.productName}</span>
                          {quickCompanyIdForSku(line.sku) ? (
                            <small className="hu-quick-company-static">{quickCompanyForSku(line.sku)}</small>
                          ) : (
                            <Select
                              size="small"
                              showSearch
                              optionFilterProp="label"
                              status="error"
                              placeholder="Chọn lần đầu · sẽ ghi nhớ"
                              options={quickGoodsCompanies.map((company) => ({ value: String(company.id), label: company.name }))}
                              onChange={(companyId) => void changeQuickSkuCompany(line.sku, companyId)}
                            />
                          )}
                        </div>
                        <span>{line.baseUnit}</span>
                        <b>{fmt(line.quantity)}</b>
                        <InputNumber min={0} precision={0} value={quickPriceBySku[line.sku]} placeholder="Giá" addonAfter="đ" onChange={(value) => setQuickPriceBySku((previous) => ({ ...previous, [line.sku]: Number(value || 0) }))} />
                      </div>
                    ))}
                    <div className="hu-quick-company-subtotal"><span>Tạm tính {group.companyName}</span><b>{fmt(group.total)} đ</b></div>
                  </div>
                </section>
              )) : <div className="hu-quick-receipt-placeholder">Chưa có sản phẩm quét</div>}
              {quickReceiptCompanyGroups.length > 0 && <div className="hu-quick-receipt-total"><span>Tổng tiền chưa VAT</span><b>{fmt(quickReceiptTotal)} đ</b></div>}
            </div>
            <input ref={quickReceiptInputRef} type="file" accept=".pdf,.jpg,.jpeg,.png" hidden onChange={(event) => { const file = event.target.files?.[0] || null; setQuickReceiptFile(file); setQuickReceiptFileName(file?.name || ""); }} />
            <button type="button" className="hu-quick-upload" onClick={() => quickReceiptInputRef.current?.click()}><InboxOutlined /><b>Tải phiếu nhập kho</b><small>Kéo thả file hoặc bấm để chọn file</small></button>
            {quickReceiptFileName && <div className="hu-quick-file"><CheckCircleOutlined /> {quickReceiptFileName}<span>Sẽ upload Cloudflare R2</span></div>}
          </aside>
        </div>
        <footer className="hu-quick-footer"><span>Mỗi dòng là <b>một kiện đã tách thực tế, tối đa 500</b>. Nhập đúng số lượng; tem ghi số thứ tự riêng, không cần quét QR khi nhập thủ công.</span><div><Button onClick={() => setShowQuickCreate(false)}>Hủy</Button><Button type="primary" icon={<CheckCircleOutlined />} disabled={!quickScanLines.length || isQuickConfirming} loading={isQuickConfirming} onClick={confirmQuickReceiving}>Xác nhận nhập & tạo kiện</Button></div></footer>
      </Modal>
      {/* MODAL TẠO KIỆN HÀNG MỚI */}
      <Modal
        title={
          <Flex align="center" gap={8}>
            <InboxOutlined style={{ color: "#00b96b", fontSize: 20 }} />
            <div>
              <b>Tạo kiện hàng mới (Nhập kho / Phân kiện)</b>
              <Typography.Text
                type="secondary"
                style={{ display: "block", fontSize: 12 }}
              >
                Định danh kiện vật lý, chọn quy cách (Tải / Thùng / Lẻ) và quy
                đổi theo đơn vị cơ sở của SKU
              </Typography.Text>
            </div>
          </Flex>
        }
        open={showAllocation}
        onCancel={() => {
          setShowAllocation(false);
          allocationForm.resetFields();
        }}
        onOk={allocateUnits}
        okText="Tạo kiện ngay"
        confirmLoading={isAllocating}
        okButtonProps={{ disabled: !currentAllocProduct || totalCalculatedQuantity > currentAllocAvailable || currentAllocAvailable <= 0 }}
        width={940}
        destroyOnHidden
        className="hu-create-package-modal"
      >
        <Form
          form={allocationForm}
          layout="vertical"
          initialValues={{
            packageMethod: "TAI",
            packageCount: 1,
            conversionFactor: 1200,
            looseQty: 0,
            zone: "A1",
          }}
        >
          {/* 1. MÃ SKU & TÊN SẢN PHẨM */}
          <div className="hu-alloc-section">
            <Form.Item
              name="sku"
              label="1. Chọn mã SKU sản phẩm"
              rules={[
                { required: true, message: "Vui lòng chọn SKU sản phẩm" },
              ]}
              style={{ marginBottom: 8 }}
            >
              <Select
                showSearch
                placeholder="Chọn hoặc tìm kiếm SKU..."
                optionFilterProp="label"
                onChange={(skuVal) => {
                  const product = workspace.catalog.find((item) => item.sku === skuVal);
                  const preferredSpec = latestPackagingSpec(workspace.packagingSpecs, skuVal);
                  const isBoxUnit = normalizeUnitName(product?.unitName).includes("hop");
                  const method = isBoxUnit
                    ? "THUNG"
                    : preferredSpec
                      ? packagingMethodForSpec(preferredSpec)
                      : allocationForm.getFieldValue("packageMethod") || "TAI";
                  const spec = latestPackagingSpec(workspace.packagingSpecs, skuVal, method)
                    || (isBoxUnit ? undefined : preferredSpec);
                  allocationForm.setFieldValue("packageMethod", method);
                  if (method === "TAI" || method === "THUNG") {
                    allocationForm.setFieldValue(
                      "conversionFactor",
                      suggestHandlingUnitAllocation(0, spec?.conversionFactor || (method === "THUNG" ? 50 : 300)).size,
                    );
                  } else {
                    allocationForm.setFieldValue("looseQty", undefined);
                  }
                }}
                options={workspace.catalog.map((item) => ({
                  value: item.sku,
                  label: `${item.sku} · ${item.variantName} (${item.color || "Tiêu chuẩn"})`,
                }))}
              />
            </Form.Item>

            {currentAllocProduct && (
              <div className="hu-alloc-sku-preview">
                <div className="hu-alloc-sku-header">
                  <span
                    className="hu-sku-dot"
                    style={{
                      backgroundColor: getColorDot(
                        currentAllocProduct.color,
                        currentAllocProduct.sku,
                      ).dot,
                      borderColor: getColorDot(
                        currentAllocProduct.color,
                        currentAllocProduct.sku,
                      ).border,
                    }}
                  />
                  <strong>
                    2. Tên sản phẩm: {currentAllocProduct.variantName}
                  </strong>
                </div>
                <div className="hu-alloc-sku-stats">
                  <div>
                    <small>ĐÃ PHÂN KIỆN / ĐÓNG SẴN</small>
                    <b>
                      {fmt(currentAllocAllocated)} {currentAllocProduct.unitName}
                    </b>
                  </div>
                  <div>
                    <small>TỒN PHẦN MỀM</small>
                    <b>
                      {fmt(currentAllocProduct.stock)} {currentAllocProduct.unitName}
                    </b>
                  </div>
                  <div
                    className={
                      currentAllocDifference !== 0 ? "has-unallocated" : ""
                    }
                  >
                    <small>{currentAllocDifference > 0 ? "VƯỢT TỒN PHẦN MỀM" : "CÒN CHƯA PHÂN KIỆN"}</small>
                    <b>
                      {fmt(Math.abs(currentAllocDifference))} {currentAllocProduct.unitName}
                    </b>
                  </div>
                </div>
              </div>
            )}
            {currentAllocAvailable > 0 && currentAllocAvailable < 500 && (
              <Button size="small" onClick={() => allocationForm.setFieldsValue({ packageMethod: "LE", looseQty: currentAllocAvailable })}>
                Tạo kiện lẻ {fmt(currentAllocAvailable)} {currentAllocUnitName}
              </Button>
            )}
          </div>

          {/* 3. PHƯƠNG THỨC ĐÓNG GÓI: TẢI, THÙNG, LẺ */}
          <div className="hu-alloc-section" style={{ marginTop: 14 }}>
            <Form.Item
              name="packageMethod"
              label="3. Phương thức đóng gói (Quy cách kiện)"
              rules={[{ required: true }]}
              style={{ marginBottom: 12 }}
            >
              <Radio.Group
                buttonStyle="solid"
                className="hu-method-radio-group"
                onChange={(e) => {
                  const m = e.target.value;
                  if (m === "TAI" || m === "THUNG") {
                    const spec = latestPackagingSpec(
                      workspace.packagingSpecs,
                      allocationForm.getFieldValue("sku"),
                      m,
                    );
                    allocationForm.setFieldValue(
                      "conversionFactor",
                      Math.min(500, Number(spec?.conversionFactor || (m === "THUNG" ? 50 : 300))),
                    );
                  } else {
                    allocationForm.setFieldValue("looseQty", undefined);
                  }
                }}
              >
                <Radio.Button value="TAI">
                  🎒 <b>Tải</b> (Tải dứa)
                </Radio.Button>
                <Radio.Button value="THUNG">
                  📦 <b>Thùng</b> (Thùng carton)
                </Radio.Button>
                <Radio.Button value="LE">
                  🛍️ <b>Lẻ</b> (Túi lẻ / Hàng rời)
                </Radio.Button>
              </Radio.Group>
            </Form.Item>

            {/* CÁC TRƯỜNG NHẬP THEO PHƯƠNG THỨC */}
            {watchAllocMethod === "TAI" && (
              <Flex gap={12}>
                <Form.Item
                  name="packageCount"
                  label="Số lượng tải cần tạo"
                  rules={[{ required: true, message: "Nhập số lượng tải" }]}
                  style={{ flex: 1, marginBottom: 8 }}
                >
                  <InputNumber
                    min={1}
                    precision={0}
                    style={{ width: "100%" }}
                    addonAfter="tải"
                    placeholder="Ví dụ: 1, 2, 5..."
                  />
                </Form.Item>
                <Form.Item
                  name="conversionFactor"
                  label={`Quy cách (Số ${currentAllocUnitName} mỗi tải)`}
                  rules={[{ required: true, message: `Nhập số ${currentAllocUnitName} mỗi tải` }]}
                  style={{ flex: 1, marginBottom: 8 }}
                >
                  <InputNumber
                    min={1}
                    max={500}
                    precision={0}
                    style={{ width: "100%" }}
                    addonAfter={`${currentAllocUnitName}/tải`}
                    placeholder={`Tối đa 500 ${currentAllocUnitName}/tải`}
                  />
                </Form.Item>
              </Flex>
            )}

            {watchAllocMethod === "THUNG" && (
              <Flex gap={12}>
                <Form.Item
                  name="packageCount"
                  label="Số lượng thùng cần tạo"
                  rules={[{ required: true, message: "Nhập số lượng thùng" }]}
                  style={{ flex: 1, marginBottom: 8 }}
                >
                  <InputNumber
                    min={1}
                    precision={0}
                    style={{ width: "100%" }}
                    addonAfter="thùng"
                    placeholder="Ví dụ: 1, 5, 10..."
                  />
                </Form.Item>
                <Form.Item
                  name="conversionFactor"
                  label={`Quy cách (Số ${currentAllocUnitName} mỗi thùng)`}
                  rules={[{ required: true, message: `Nhập số ${currentAllocUnitName} mỗi thùng` }]}
                  style={{ flex: 1, marginBottom: 8 }}
                >
                  <InputNumber
                    min={1}
                    max={500}
                    precision={0}
                    style={{ width: "100%" }}
                    addonAfter={`${currentAllocUnitName}/thùng`}
                    placeholder={`Tối đa 500 ${currentAllocUnitName}/thùng`}
                  />
                </Form.Item>
              </Flex>
            )}

            {watchAllocMethod === "LE" && (
              <Form.Item
                name="looseQty"
                label={`Số lượng ${currentAllocUnitName} lẻ tạo kiện`}
                rules={[
                  { required: true, message: `Nhập số ${currentAllocUnitName} lẻ` },
                ]}
                style={{ marginBottom: 8 }}
              >
                <InputNumber
                  min={1}
                  max={500}
                  precision={0}
                  style={{ width: "100%" }}
                  addonAfter={currentAllocUnitName}
                  placeholder="Nhập số lượng kiểm đếm thực tế"
                />
              </Form.Item>
            )}

            {availableLooseRemainder > 0 && <Form.Item name="includeLooseRemainder" valuePropName="checked" style={{ marginBottom: 10 }}>
              <Checkbox>Tạo thêm 1 kiện lẻ {fmt(availableLooseRemainder)} {currentAllocUnitName} để phân hết phần còn lại (xác nhận đã đếm thực tế)</Checkbox>
            </Form.Item>}

            {/* 4. TÍNH TOÁN QUY ĐỔI RA ĐƠN VỊ CƠ SỞ CỦA SKU */}
            <div className="hu-alloc-calc-banner">
              <div className="hu-alloc-calc-text">
                <span className="hu-calc-label">
                  4. TỔNG SỐ LƯỢNG QUY ĐỔI ({currentAllocUnitName.toLocaleUpperCase("vi-VN")}):
                </span>
                <b className="hu-calc-total">
                  {watchAllocMethod === "LE"
                    ? `${fmt(watchAllocLooseQty)} ${currentAllocUnitName}`
                    : `${watchAllocCount} kiện × ${fmt(watchAllocFactor)}${includedLooseRemainder ? ` + 1 kiện lẻ ${fmt(includedLooseRemainder)}` : ""} = ${fmt(totalCalculatedQuantity)} ${currentAllocUnitName}`}
                </b>
              </div>
              <Tag color="green" style={{ fontSize: 13, padding: "4px 10px" }}>
                Đơn vị cơ sở: {currentAllocUnitName}
              </Tag>
            </div>
            {totalCalculatedQuantity > currentAllocAvailable && <Alert showIcon type="warning"
              title={`Chỉ còn ${fmt(currentAllocAvailable)} ${currentAllocUnitName} chưa phân kiện`}
              description={`Số lượng đang chọn vượt phần có thể phân ${fmt(totalCalculatedQuantity - currentAllocAvailable)} ${currentAllocUnitName}. Chọn kiện lẻ hoặc giảm số lượng; nếu số đếm thực tế cao hơn tồn phần mềm, cần đối chiếu kiểm kho trước.`}
            />}
          </div>

          {/* 5. VỊ TRÍ LƯU KHO & THÔNG TIN PHIẾU */}
          <div className="hu-alloc-section" style={{ marginTop: 14 }}>
            <Form.Item
              name="zone"
              label="5. Chọn khu vực lưu trữ trên sơ đồ"
              rules={[{ required: true, message: "Chọn khu vực lưu trữ" }]}
              style={{ marginBottom: 12 }}
            >
              <AllocationZonePicker
                units={workspace.register}
              />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      <Modal
        title={transferPairOnly ? "Xác nhận chuyển kiện" : "Chuyển kiện"}
        className="hu-transfer-modal"
        open={!!mergeReturnUnit}
        onCancel={() => {
          if (isMergingReturnUnit) return;
          setMergeReturnUnit(null);
          setMergeTargetCode("");
          setMergeQuantity(null);
        }}
        onOk={handleMergeReturnUnit}
        okText="Xác nhận chuyển"
        confirmLoading={isMergingReturnUnit}
        okButtonProps={{
          disabled: !Number.isSafeInteger(mergeQuantity) || Number(mergeQuantity) <= 0
            || Number(mergeQuantity) > getTransferMaximumQuantity(mergeReturnUnit, mergeTargetCode),
        }}
        closable={!isMergingReturnUnit}
        maskClosable={!isMergingReturnUnit}
        cancelButtonProps={{ disabled: isMergingReturnUnit }}
        destroyOnHidden
      >
        {mergeReturnUnit && (() => {
          const targets = getReturnMergeTargets(mergeReturnUnit);
          const candidates = getTransferCandidates(mergeReturnUnit)
            .sort((a, b) => (displaySequenceByUnitId.get(a.id) || a.sequenceNumber || Number.MAX_SAFE_INTEGER)
              - (displaySequenceByUnitId.get(b.id) || b.sequenceNumber || Number.MAX_SAFE_INTEGER)
              || a.id.localeCompare(b.id));
          const compact = transferPairOnly || candidates.length === 2;
          const selectedTarget = candidates.find(unit => unit.id === mergeTargetCode);
          const maximumQuantity = getTransferMaximumQuantity(mergeReturnUnit, mergeTargetCode);
          const swapDirection = () => {
            if (!selectedTarget || isMergingReturnUnit) return;
            setMergeReturnUnit(selectedTarget);
            setMergeTargetCode(mergeReturnUnit.id);
            const nextMaximum = getTransferMaximumQuantity(selectedTarget, mergeReturnUnit.id);
            setMergeQuantity(quantity => quantity && quantity <= nextMaximum ? quantity : null);
            mergeReturnOperationKeyRef.current = `merge-return-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          };
          const compactCard = (unit: UnitRow, role: "source" | "target") => (
            <div className="hu-transfer-card is-selected" data-role={role}>
              <img src={imageFor(unit)} alt="" />
              <span className="hu-transfer-card-main">
                <strong>Kiện {displaySequenceByUnitId.get(unit.id) || unit.sequenceNumber || unit.id}</strong>
                <span><b>{fmt(unit.currentPcs)}</b> {unit.unitName} <small>/ {fmt(transferCapacityForUnit(unit))}</small></span>
                <small className="hu-transfer-code">{unit.id}</small>
              </span>
            </div>
          );
          const transferQuantity = Number.isSafeInteger(mergeQuantity) && Number(mergeQuantity) > 0 && Number(mergeQuantity) <= maximumQuantity
            ? Number(mergeQuantity) : 0;
          const card = (unit: UnitRow, role: "source" | "target") => {
            const selected = role === "source" ? unit.id === mergeReturnUnit.id : unit.id === mergeTargetCode;
            const canReceive = targets.some(target => target.id === unit.id);
            const disabled = role === "source"
              ? Number(unit.currentPcs) <= 0 || !!getPendingCheckConflict(unit, workspace.register)
              : !canReceive;
            const sequence = displaySequenceByUnitId.get(unit.id) || unit.sequenceNumber;
            return (
              <button
                type="button"
                key={unit.id}
                className={`hu-transfer-card ${selected ? "is-selected" : ""}`}
                data-role={role}
                disabled={disabled || isMergingReturnUnit}
                aria-pressed={selected}
                onClick={() => {
                  if (role === "source") {
                    setMergeReturnUnit(unit);
                    setMergeTargetCode("");
                    setMergeQuantity(null);
                  } else {
                    setMergeTargetCode(unit.id);
                    setMergeQuantity(null);
                  }
                }}
              >
                <img src={imageFor(unit)} alt="" />
                <span className="hu-transfer-card-main">
                  <strong>{sequence ? `Kiện ${sequence}` : unit.id}</strong>
                  <span><b>{fmt(unit.currentPcs)}</b> {unit.unitName} <small>/ {fmt(transferCapacityForUnit(unit))}</small></span>
                  <small className="hu-transfer-code">{unit.id}</small>
                </span>
                <span className="hu-transfer-radio" aria-hidden="true" />
              </button>
            );
          };
          return (
            <div className="hu-transfer-body">
              {compact && selectedTarget ? <div className="hu-transfer-pickers hu-transfer-pickers--compact">
                <section className="hu-transfer-zone">
                  <h3>Kiện chuyển đi</h3>
                  {compactCard(mergeReturnUnit, "source")}
                </section>
                <button type="button" className="hu-transfer-swap" title="Đổi chiều chuyển"
                  disabled={isMergingReturnUnit || Number(selectedTarget.currentPcs) <= 0 || !!getPendingCheckConflict(selectedTarget, workspace.register)}
                  onClick={swapDirection}><SwapOutlined /><span>Đổi chiều</span></button>
                <section className="hu-transfer-zone">
                  <h3>Kiện nhận</h3>
                  {compactCard(selectedTarget, "target")}
                </section>
              </div> : <div className="hu-transfer-pickers">
                <section className="hu-transfer-zone">
                  <h3>1. Nguồn kiện chuyển đi</h3>
                  <div className="hu-transfer-list">{candidates.map(unit => card(unit, "source"))}</div>
                </section>
                <span className="hu-transfer-arrow" aria-hidden="true">→</span>
                <section className="hu-transfer-zone">
                  <h3>2. Kiện nhận</h3>
                  <div className="hu-transfer-list">{candidates.map(unit => card(unit, "target"))}</div>
                </section>
              </div>}
              <div className="hu-transfer-sku">Chỉ chuyển cùng SKU: <strong>{mergeReturnUnit.skuName}</strong>. Kiện lẻ có thể gom tối đa 500 {mergeReturnUnit.unitName}; kiện cha đã tách chỉ dùng tra cứu.</div>
              {selectedTarget && maximumQuantity <= 0 && <Alert type="warning" showIcon message={isReturnHandlingUnit(selectedTarget)
                ? "Kiện hàng hoàn chỉ được chuyển đi. Bấm đổi chiều để chọn kiện nhận phù hợp."
                : Number(mergeReturnUnit.currentPcs) <= 0 ? "Kiện chuyển đi đã hết hàng."
                : "Kiện nhận đã đầy, không còn sức chứa. Bấm đổi chiều hoặc chọn kiện nhận khác."} />}
              <div className="hu-transfer-quantity">
                <label htmlFor="hu-transfer-quantity">Số lượng chuyển</label>
                <button type="button" disabled={maximumQuantity <= 0 || isMergingReturnUnit} onClick={() => setMergeQuantity(Math.max(1, Number(mergeQuantity || 1) - 1))}>−</button>
                <InputNumber id="hu-transfer-quantity" min={1} max={maximumQuantity || undefined} precision={0}
                  disabled={maximumQuantity <= 0 || isMergingReturnUnit} value={mergeQuantity ?? undefined}
                  onChange={value => setMergeQuantity(value === null ? null : Number(value))}
                  addonAfter={mergeReturnUnit.unitName} placeholder="Nhập số lượng" />
                <button type="button" disabled={maximumQuantity <= 0 || isMergingReturnUnit} onClick={() => setMergeQuantity(Math.min(maximumQuantity, Number(mergeQuantity || 0) + 1))}>+</button>
                <div className="hu-transfer-presets">
                  <button type="button" disabled={maximumQuantity <= 0 || isMergingReturnUnit}
                    onClick={() => setMergeQuantity(maximumQuantity)}>Tối đa ({fmt(maximumQuantity)})</button>
                  {[10, 30, 50].map(quantity => <button type="button" key={quantity}
                    className={mergeQuantity === quantity ? "is-selected" : ""}
                    disabled={!selectedTarget || quantity > maximumQuantity || isMergingReturnUnit}
                    onClick={() => setMergeQuantity(quantity)}>{quantity}</button>)}
                </div>
                {selectedTarget && <small>Tối đa {fmt(maximumQuantity)} {mergeReturnUnit.unitName}</small>}
              </div>
              <div className="hu-transfer-preview">
                <div className="hu-transfer-preview-heading"><strong>Xem trước thay đổi</strong><span>Tổng tồn không đổi</span></div>
                <div><span>{`Kiện ${displaySequenceByUnitId.get(mergeReturnUnit.id) || mergeReturnUnit.sequenceNumber || mergeReturnUnit.id}`}</span><b>{fmt(mergeReturnUnit.currentPcs)}</b><span>→</span><strong>{transferQuantity ? fmt(Number(mergeReturnUnit.currentPcs) - transferQuantity) : "—"} {mergeReturnUnit.unitName}</strong></div>
                <div><span>{selectedTarget ? `Kiện ${displaySequenceByUnitId.get(selectedTarget.id) || selectedTarget.sequenceNumber || selectedTarget.id}` : "Chọn kiện nhận"}</span><b>{selectedTarget ? fmt(selectedTarget.currentPcs) : "—"}</b><span>→</span><strong>{selectedTarget && transferQuantity ? fmt(Number(selectedTarget.currentPcs) + transferQuantity) : "—"} {mergeReturnUnit.unitName}</strong></div>
              </div>
            </div>
          );
        })()}
      </Modal>


      <Modal
        className="hu-split-modal"
        title={
          <Flex align="center" gap={8}>
            <ScissorOutlined style={{ color: "#0284c7" }} />
            <span>Tách kiện {splittingUnit?.id}</span>
          </Flex>
        }
        open={!!splittingUnit}
        onCancel={() => {
          if (!isSplittingUnit) setSplittingUnit(null);
        }}
        footer={null}
        width={620}
        destroyOnHidden
        maskClosable={!isSplittingUnit}
      >
        {splittingUnit && (() => {
          const quantities = buildSplitQuantities(
            splittingUnit.currentPcs,
            splitTargetSize,
          );
          const isValid = quantities.length >= 2 && quantities.length <= 20 && quantities.every((quantity) => quantity <= 500);
          return (
            <div className="hu-split-modal-body">
              <div className="hu-split-source">
                <div>
                  <small>KIỆN CHA</small>
                  <b>{splittingUnit.id}</b>
                  <span>{splittingUnit.skuName}</span>
                </div>
                <div>
                  <small>TỒN HIỆN TẠI</small>
                  <strong>{fmt(splittingUnit.currentPcs)}</strong>
                  <span>{splittingUnit.unitName}</span>
                </div>
              </div>

              <label className="hu-split-size-label">
                Kích thước tối đa mỗi kiện con
              </label>
              <InputNumber
                className="hu-split-size-input"
                min={1}
                max={Math.min(500, Math.max(1, splittingUnit.currentPcs - 1))}
                precision={0}
                controls={false}
                value={splitTargetSize}
                parser={(value) => {
                  const digits = String(value || "").replace(/[^0-9]/g, "");
                  return Number(digits.replace(/^0+(?=\d)/, "") || 0);
                }}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(value) =>
                  setSplitTargetSize(Math.floor(Number(value || 0)))
                }
                onBlur={() =>
                  setSplitTargetSize((value) =>
                    Math.min(
                      Math.max(1, Math.floor(Number(value || 1))),
                      Math.min(500, Math.max(1, splittingUnit.currentPcs - 1)),
                    ),
                  )
                }
                addonAfter={splittingUnit.unitName}
                disabled={isSplittingUnit}
              />

              <div className="hu-split-preview">
                <Flex justify="space-between" align="center" gap={8}>
                  <b>Kết quả dự kiến</b>
                  <Tag color={isValid ? "green" : "red"}>
                    {quantities.length || 0} kiện con
                  </Tag>
                </Flex>
                {quantities.length ? (
                  <div className="hu-split-quantity-list">
                    {quantities.map((quantity, index) => (
                      <span key={`${quantity}-${index}`}>
                        Kiện {index + 1}: <b>{fmt(quantity)}</b>
                      </span>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="danger">
                    Kích thước kiện con phải nhỏ hơn tồn hiện tại.
                  </Typography.Text>
                )}
                <div className="hu-split-equation">
                  {quantities.length
                    ? `${quantities.map(fmt).join(" + ")} = ${fmt(quantities.reduce((sum, quantity) => sum + quantity, 0))} ${splittingUnit.unitName}`
                    : "Chưa có phương án tách hợp lệ"}
                </div>
              </div>

              <Alert
                type="warning"
                showIcon
                message="Xác nhận sau khi đã tách hàng ngoài kho"
                description="Kiện cha chuyển sang Đã tách để giữ lịch sử. Mỗi kiện con có số thứ tự và tem mới, ghi đúng số lượng thực tế; tổng tồn sản phẩm không thay đổi."
              />

              <Flex justify="flex-end" gap={8}>
                <Button
                  onClick={() => setSplittingUnit(null)}
                  disabled={isSplittingUnit}
                >
                  Hủy
                </Button>
                <Button
                  type="primary"
                  icon={<ScissorOutlined />}
                  loading={isSplittingUnit}
                  disabled={!isValid}
                  onClick={() => void handleSplitUnit()}
                  style={{ background: "#0284c7", borderColor: "#0284c7" }}
                >
                  Xác nhận tách và in tem
                </Button>
              </Flex>
            </div>
          );
        })()}
      </Modal>

      {/* MODAL IN TEM DÁN TẢI / KIỆN HÀNG (A6 / A7) */}
      <Modal
        className="hu-print-modal"
        rootClassName={isExportingLabelPdf ? "hu-print-modal-exporting" : undefined}
        title={
          <Flex align="center" gap={8}>
            <PrinterOutlined style={{ color: "#0284c7", fontSize: 20 }} />
            <div>
              <b>In tem số kiện · Màu sắc · SKU</b>
              <Typography.Text
                type="secondary"
                style={{ display: "block", fontSize: 12 }}
              >
                {printUnits.length || (detail ? 1 : 0)} kiện · Mỗi kiện một tem
                riêng, định dạng A6 hoặc A7
              </Typography.Text>
            </div>
          </Flex>
        }
        open={showPrintModal && (printUnits.length > 0 || !!detail)}
        onCancel={() => {
          setShowPrintModal(false);
          setPrintUnits([]);
        }}
        footer={null}
        width={760}
        destroyOnHidden
      >
        {(printUnits.length > 0 ? printUnits : detail ? [detail] : []).length >
          0 && (
          <div className="hu-print-preview-wrapper">
            {(printUnits.length > 0 ? printUnits : detail ? [detail] : []).map(
              (unit) => {
                const catalogItem = workspace.catalog.find(
                  (item) => item.sku === unit.skuName,
                );
                return (
                  <HandlingUnitPrintLabel
                    key={unit.id}
                    unit={unit}
                    labelSize={printLabelSize}
                    catalogColor={catalogItem?.color}
                  />
                );
              },
            )}
          </div>
        )}
      </Modal>
    </main>
  );
}
