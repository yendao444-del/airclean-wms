import { useEffect, useRef, useState } from 'react';
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, Button, DatePicker, Space, Switch, Table, Typography, message } from 'antd';
import dayjs from 'dayjs';
import type { PayrollIncomeRecipient, PayrollIncomeSettings } from '../types/electron';

export type PayrollIncomeAccount = {
    username?: string;
    fullName?: string;
    employmentStatus?: string;
    resignationDate?: string | null;
    archived?: boolean;
    isActive?: boolean;
};

type Props = {
    initialPeriod: string;
    onSaved: (settings: PayrollIncomeSettings) => void;
    isRecipientVisible: (accounts: PayrollIncomeAccount[], recipient: PayrollIncomeRecipient, period: string) => boolean;
};

export default function PayrollIncomeSettingsPanel({ initialPeriod, onSaved, isRecipientVisible }: Props) {
    const [period, setPeriod] = useState(initialPeriod);
    const [settings, setSettings] = useState<PayrollIncomeSettings>();
    const [rows, setRows] = useState<PayrollIncomeRecipient[]>([]);
    const [accounts, setAccounts] = useState<PayrollIncomeAccount[]>([]);
    const [error, setError] = useState('');
    const [loadVersion, setLoadVersion] = useState(0);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);

    useEffect(() => {
        let current = true;
        async function load() {
            try {
                const [result, roster] = await Promise.all([
                    window.electronAPI?.attendance?.getPayrollIncomeSettings?.({ periodKey: period }),
                    window.electronAPI?.users?.getAll?.(true),
                ]);
                if (!result?.success || !result.data || result.data.periodKey !== period) {
                    throw new Error(result?.error || 'Không tải được cài đặt doanh số.');
                }
                if (!roster?.success || !Array.isArray(roster.data)) {
                    throw new Error(roster?.error || 'Không kiểm tra được trạng thái nhân viên. Hãy tải lại.');
                }
                if (!current) return;
                setSettings(result.data);
                setRows(result.data.employees);
                setAccounts(roster.data);
            } catch (err) {
                if (current) setError(err instanceof Error ? err.message : 'Không tải được cài đặt doanh số.');
            }
        }
        void load();
        return () => { current = false; };
    }, [period, loadVersion]);

    const reset = () => {
        setSettings(undefined);
        setRows([]);
        setError('');
    };
    const changed = settings?.employees.some((employee, index) =>
        employee.packing !== rows[index]?.packing || employee.sales !== rows[index]?.sales);
    const disabled = !settings || settings.locked || saving;

    const update = (id: number, field: 'packing' | 'sales', checked: boolean) => {
        setRows(previous => previous.map(row => row.id === id ? { ...row, [field]: checked } : row));
    };

    const save = async () => {
        if (!settings || settings.locked || !changed || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        setError('');
        try {
            const result = await window.electronAPI?.attendance?.updatePayrollIncomeSettings?.({
                periodKey: period,
                expectedRevision: settings.revision,
                recipients: rows.map(({ id, packing, sales }) => ({ id, packing, sales })),
            });
            if (!result?.success || !result.data || result.data.periodKey !== period) {
                throw new Error(result?.error || 'Không lưu được cài đặt doanh số.');
            }
            setSettings(result.data);
            setRows(result.data.employees);
            onSaved(result.data);
            message.success('Đã lưu cài đặt doanh số.');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Không lưu được cài đặt doanh số.');
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return (
        <Space orientation="vertical" size={12} style={{ width: '100%', marginTop: 8 }}>
            <Space wrap>
                <label htmlFor="payroll-income-month">Kỳ lương</label>
                <DatePicker
                    id="payroll-income-month"
                    picker="month"
                    format="MM/YYYY"
                    value={dayjs(`${period}-01`)}
                    allowClear={false}
                    disabled={saving}
                    onChange={value => {
                        if (!value || value.format('YYYY-MM') === period) return;
                        reset();
                        setPeriod(value.format('YYYY-MM'));
                    }}
                />
                <Button
                    icon={<ReloadOutlined />}
                    disabled={saving}
                    onClick={() => { reset(); setLoadVersion(version => version + 1); }}
                >
                    Tải lại
                </Button>
            </Space>
            {settings?.locked && <Alert type="info" showIcon message="Kỳ lương đã khóa. Bạn có thể xem cài đặt của kỳ này." />}
            {error && <Alert type="error" showIcon message={error} />}
            <Table<PayrollIncomeRecipient>
                size="small"
                rowKey="id"
                dataSource={rows.filter(row => isRecipientVisible(accounts, row, period))}
                loading={!settings && !error}
                pagination={false}
                scroll={{ y: 340 }}
                columns={[
                    {
                        title: 'Nhân viên',
                        key: 'name',
                        render: (_, row) => (
                            <div>
                                <Typography.Text strong>{row.name || row.username}</Typography.Text>
                                <div><Typography.Text type="secondary">{row.type === 'Official' ? 'Chính thức' : 'Thời vụ'}</Typography.Text></div>
                            </div>
                        ),
                    },
                    {
                        title: 'Doanh số đóng gói',
                        key: 'packing',
                        align: 'center',
                        render: (_, row) => <Switch
                            aria-label={`Doanh số đóng gói của ${row.name || row.username}`}
                            checked={row.packing}
                            checkedChildren="Nhận"
                            unCheckedChildren="Tắt"
                            disabled={disabled}
                            onChange={checked => update(row.id, 'packing', checked)}
                        />,
                    },
                    {
                        title: 'Thưởng doanh thu',
                        key: 'sales',
                        align: 'center',
                        render: (_, row) => row.type === 'Official'
                            ? <Switch
                                aria-label={`Thưởng doanh thu của ${row.name || row.username}`}
                                checked={row.sales}
                                checkedChildren="Nhận"
                                unCheckedChildren="Tắt"
                                disabled={disabled}
                                onChange={checked => update(row.id, 'sales', checked)}
                            />
                            : <Typography.Text type="secondary">Chỉ chính thức</Typography.Text>,
                    },
                ]}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={disabled || !changed} onClick={save}>
                    Lưu doanh số
                </Button>
            </div>
        </Space>
    );
}
