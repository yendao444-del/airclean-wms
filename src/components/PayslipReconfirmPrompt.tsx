import { useCallback, useEffect, useState } from 'react';
import { App, Button, Modal } from 'antd';
import { ExclamationCircleOutlined } from '@ant-design/icons';

// Shown when the app opens: a payslip this employee already confirmed was
// changed after the admin unlocked and re-locked the month. "Để sau" hides it
// until the app is opened again.
type Notice = { periodKey: string; confirmedSalary: number; finalSalary: number; confirmedAt: string | null };

const fmt = (value: number) => `${new Intl.NumberFormat('vi-VN').format(Math.round(value))} đ`;
const monthLabel = (periodKey: string) => `${periodKey.slice(5, 7)}/${periodKey.slice(0, 4)}`;

export default function PayslipReconfirmPrompt() {
    const { message } = App.useApp();
    const [notices, setNotices] = useState<Notice[]>([]);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const api = window.electronAPI?.attendance;
        if (!api?.getPayslipReconfirmNotices) return;
        let cancelled = false;
        void api.getPayslipReconfirmNotices().then(result => {
            if (!cancelled && result?.success && Array.isArray(result.data)) setNotices(result.data);
        }).catch(() => undefined);
        return () => { cancelled = true; };
    }, []);

    const notice = notices[0];
    const next = useCallback(() => setNotices(current => current.slice(1)), []);

    const confirmAgain = async () => {
        if (!notice) return;
        setSaving(true);
        try {
            const result = await window.electronAPI.attendance.confirmPayslip({ periodKey: notice.periodKey, finalSalary: notice.finalSalary });
            if (!result?.success) throw new Error(result?.error || 'Không xác nhận được.');
            message.success(`Đã xác nhận lại lương tháng ${monthLabel(notice.periodKey)}.`);
            next();
        } catch (error) {
            message.error(error instanceof Error ? error.message : 'Không xác nhận được.');
        } finally {
            setSaving(false);
        }
    };

    const viewPayslip = () => {
        window.dispatchEvent(new CustomEvent('app:navigate', { detail: 'attendance' }));
        setNotices([]);
    };

    if (!notice) return null;
    const difference = notice.finalSalary - notice.confirmedSalary;
    return (
        <Modal
            open
            centered
            width={460}
            closable={false}
            maskClosable={false}
            title={<span><ExclamationCircleOutlined style={{ color: '#fa8c16', marginRight: 8 }} />Phiếu lương cần xác nhận lại</span>}
            footer={[
                <Button key="later" onClick={() => setNotices([])}>Để sau</Button>,
                <Button key="view" onClick={viewPayslip}>Xem phiếu lương</Button>,
                <Button key="confirm" type="primary" loading={saving} onClick={() => void confirmAgain()}>Xác nhận lại</Button>,
            ]}
        >
            <p style={{ marginTop: 8 }}>
                Phiếu lương tháng <b>{monthLabel(notice.periodKey)}</b> đã được quản lý điều chỉnh sau khi bạn xác nhận.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 6, padding: '10px 12px', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 8 }}>
                <span>Số bạn đã xác nhận</span><b style={{ textAlign: 'right' }}>{fmt(notice.confirmedSalary)}</b>
                <span>Thực nhận mới</span><b style={{ textAlign: 'right', color: '#0ca574' }}>{fmt(notice.finalSalary)}</b>
                <span>Chênh lệch</span>
                <b style={{ textAlign: 'right', color: difference < 0 ? '#cf1322' : '#0ca574' }}>{difference > 0 ? '+' : difference < 0 ? '−' : ''}{fmt(Math.abs(difference))}</b>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: 13, color: '#8c8c8c' }}>
                Bấm "Xem phiếu lương" để xem chi tiết thay đổi. Nếu chọn "Để sau", lần mở ứng dụng tới sẽ nhắc lại.
            </p>
        </Modal>
    );
}
