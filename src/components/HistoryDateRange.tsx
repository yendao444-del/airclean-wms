import { DatePicker } from "antd";
import dayjs, { type Dayjs } from "dayjs";

// One range picker (DD/MM/YYYY) with quick presets for the history tables.
// Values stay as YYYY-MM-DD strings ("" = no bound) so filtering is unchanged.
type Props = {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  allowClear?: boolean;
};

const toDay = (value: string) => (value ? dayjs(value) : null);

export default function HistoryDateRange({ from, to, onChange, allowClear = true }: Props) {
  const today = dayjs().startOf("day");
  const presets: { label: string; value: [Dayjs, Dayjs] }[] = [
    { label: "Hôm nay", value: [today, today] },
    { label: "Hôm qua", value: [today.subtract(1, "day"), today.subtract(1, "day")] },
    { label: "7 ngày qua", value: [today.subtract(6, "day"), today] },
    { label: "30 ngày qua", value: [today.subtract(29, "day"), today] },
    { label: "Tháng này", value: [today.startOf("month"), today] },
    { label: "Tháng trước", value: [today.subtract(1, "month").startOf("month"), today.subtract(1, "month").endOf("month").startOf("day")] },
  ];
  return (
    <DatePicker.RangePicker
      aria-label="Khoảng ngày"
      className="hu-history-date-range"
      format="DD/MM/YYYY"
      placeholder={["Từ ngày", "Đến ngày"]}
      allowClear={allowClear}
      allowEmpty={[true, true]}
      presets={presets}
      value={[toDay(from), toDay(to)]}
      disabledDate={current => Boolean(current) && current.isAfter(today, "day")}
      onChange={value => onChange(value?.[0] ? value[0].format("YYYY-MM-DD") : "", value?.[1] ? value[1].format("YYYY-MM-DD") : "")}
      style={{ width: 260 }}
    />
  );
}
