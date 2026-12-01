import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, Empty, Input, Select, Table, Tag, Tooltip } from "antd";
import { HistoryOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { historyPackageIdentity } from "../lib/handlingUnitUnifiedHistory";
import HistoryDateRange from "./HistoryDateRange";

// Lịch sử kiểm cuối ca of every SKU, in the same table style as the SKU history.
export type ShiftCheckRecord = {
  id: string;
  createdAt: string;
  unitId: string;
  sku: string;
  type: string;
  expectedQuantity?: number;
  actualQuantity?: number;
  variance?: number;
  reason?: string;
  note?: string;
  actor?: string;
  reference?: string;
  shift?: string;
};

type Props = {
  units: readonly { id: string; skuName: string; sequenceNumber?: number; unitName?: string }[];
  currentNumbers: ReadonlyMap<string, number>;
};

const number = (value: number | null | undefined) => value == null ? "—" : value.toLocaleString("vi-VN");
const signed = (value: number | null | undefined) => value == null ? "—" : `${value > 0 ? "+" : ""}${number(value)}`;
const time = (value: string) => value ? new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Bangkok", hour12: false }) : "—";
const vnDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400000).toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
const typeLabel = (type: string) => /combo/i.test(type) ? "Combo" : /điều chỉnh/i.test(type) ? "Lệch" : /khớp/i.test(type) ? "Khớp" : type.replace(/^Kiểm cuối ca - /, "");

export default function ShiftCheckHistory({ units, currentNumbers }: Props) {
  // Default: the last 30 days (today included).
  const [fromDate, setFromDate] = useState(() => vnDay(-29));
  const [toDate, setToDate] = useState(() => vnDay());
  const [records, setRecords] = useState<ShiftCheckRecord[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [actor, setActor] = useState("all");
  const [onlyVariance, setOnlyVariance] = useState("all");
  const [expanded, setExpanded] = useState<React.Key[]>([]);

  const load = useCallback(async () => {
    const api = window.electronAPI?.handlingUnits;
    if (!api?.getShiftCheckHistory) { setError("Vui lòng đóng/mở lại ứng dụng để cập nhật chức năng lịch sử kiểm cuối ca."); return; }
    if (fromDate && toDate && fromDate > toDate) { setError("Từ ngày phải trước hoặc bằng đến ngày."); return; }
    setLoading(true);
    setError("");
    try {
      const response = await api.getShiftCheckHistory({ from: fromDate || undefined, to: toDate || undefined });
      if (!response?.success || !response.data) throw new Error(response?.error || "Không tải được lịch sử kiểm cuối ca.");
      setRecords(response.data.records);
      setTruncated(Boolean(response.data.truncated));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được lịch sử kiểm cuối ca.");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);
  useEffect(() => { void load(); }, [load]);

  const identity = (code?: string) => historyPackageIdentity(code, units, currentNumbers);
  const actors = useMemo(() => [...new Set(records.map(record => record.actor).filter(Boolean) as string[])].sort(), [records]);
  const visible = records.filter(record => {
    if (actor !== "all" && record.actor !== actor) return false;
    if (onlyVariance === "variance" && !Number(record.variance)) return false;
    const text = [record.sku, record.unitId, identity(record.unitId).label, record.actor, record.reason, record.note, record.type].join(" ");
    return text.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi"));
  });

  return (
    <section className="hu-unit-stock-history hu-unified-history" aria-label="Lịch sử kiểm cuối ca">
      <header className="hu-unit-stock-history-header">
        <div>
          <h3><HistoryOutlined /> Lịch sử kiểm cuối ca · tất cả SKU</h3>
          <p>Mỗi dòng là một kiện hoặc combo đã kiểm: số sổ, số thực đếm và chênh lệch tại thời điểm kiểm.</p>
        </div>
        <Button icon={<ReloadOutlined />} size="small" onClick={() => void load()} loading={loading}>Tải lại</Button>
      </header>
      {error && <Alert type="warning" showIcon message={error} style={{ marginBottom: 10 }} />}
      {truncated && <Alert type="info" showIcon message="Khoảng ngày quá dài, chỉ hiện 5.000 lần kiểm gần nhất. Hãy thu hẹp khoảng ngày." style={{ marginBottom: 10 }} />}
      <div className="hu-movement-history-filters">
        <Input allowClear prefix={<SearchOutlined />} placeholder="Tìm SKU, kiện số, mã kiện, nhân viên, lý do..." value={search} onChange={event => setSearch(event.target.value)} />
        <Select aria-label="Người kiểm" value={actor} onChange={setActor} options={[{ value: "all", label: "Tất cả người kiểm" }, ...actors.map(item => ({ value: item, label: item }))]} style={{ width: 170 }} />
        <Select aria-label="Kết quả kiểm" value={onlyVariance} onChange={setOnlyVariance} options={[{ value: "all", label: "Tất cả kết quả" }, { value: "variance", label: "Chỉ kiện lệch" }]} style={{ width: 150 }} />
        <HistoryDateRange from={fromDate} to={toDate} onChange={(from, to) => { setFromDate(from); setToDate(to); }} />
      </div>
      <Table<ShiftCheckRecord>
        rowKey="id"
        className="hu-unit-stock-history-table"
        size="small"
        tableLayout="fixed"
        dataSource={visible}
        loading={loading}
        scroll={{ x: 850 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có lần kiểm cuối ca trong khoảng ngày này" /> }}
        pagination={{ defaultPageSize: 20, pageSizeOptions: [10, 20, 50], size: "small", showSizeChanger: true, showTotal: total => `${total} lần kiểm` }}
        expandable={{
          showExpandColumn: false,
          expandedRowKeys: expanded,
          expandedRowRender: record => <div className="hu-unit-stock-history-note">
            <b>{record.reference || record.type}</b>
            <span>{[record.reason && `Lý do: ${record.reason}`, record.note].filter(Boolean).join(" · ") || "Không có ghi chú"}</span>
            <span>{identity(record.unitId).label} · {record.unitId}</span>
          </div>,
        }}
        columns={[
          { title: "Thời điểm / NV", width: 145, render: (_, record) => <div className="hu-history-ledger-meta"><span>{time(record.createdAt)}</span><span>{record.actor || "—"}</span>{record.shift && <small>{record.shift === "midday" ? "Ca trưa" : "Ca chiều"}</small>}</div> },
          { title: "SKU · Kiện", width: 240, render: (_, record) => <div className="hu-unit-stock-history-document">
            <Tag color={Number(record.variance) ? "orange" : "green"} title={record.type}>{typeLabel(record.type)}</Tag>
            <Tooltip title={`${record.sku} · ${record.unitId}`}><span>{record.sku || "—"} · {/combo/i.test(record.type) ? "Combo" : identity(record.unitId).label}</span></Tooltip>
          </div> },
          { title: "Tồn dự kiến", width: 95, align: "right", render: (_, record) => number(record.expectedQuantity) },
          { title: "Đếm thực tế", width: 95, align: "right", render: (_, record) => number(record.actualQuantity) },
          { title: "Chênh lệch", width: 90, align: "right", render: (_, record) => <b className={Number(record.variance) < 0 ? "is-negative" : Number(record.variance) > 0 ? "is-positive" : ""}>{signed(record.variance)}</b> },
          { title: "Ghi chú", width: 155, render: (_, record) => <div>
            {record.reason && <small style={{ display: "block" }}>{record.reason}</small>}
            <Button type="link" size="small" aria-expanded={expanded.includes(record.id)} onClick={() => setExpanded(keys => keys.includes(record.id) ? keys.filter(key => key !== record.id) : [...keys, record.id])}>{expanded.includes(record.id) ? "Thu gọn" : "Xem ghi chú"}</Button>
          </div> },
        ]}
      />
    </section>
  );
}
