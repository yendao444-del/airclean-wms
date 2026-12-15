import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Descriptions, Form, Input, Space, Spin, Tag, message } from 'antd';
import { CheckCircleOutlined, SendOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';

type BotConfigStatus = {
    configured: boolean;
    tokenMasked: string;
    chatId: string;
    updatedAt: string | null;
    updatedBy: string;
    envOverride: boolean;
    pendingReports: number;
};

type BotConfigForm = { token?: string; chatId: string };

// Admin-only: the bot used by "Báo lỗi" (screenshots/videos), saved once for
// every machine. The full token is never shown again after saving.
export default function SupportBotSettings() {
    const [form] = Form.useForm<BotConfigForm>();
    const [status, setStatus] = useState<BotConfigStatus | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const api = window.electronAPI?.support;

    const load = useCallback(async () => {
        if (!api?.getBotConfig) {
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const result = await api.getBotConfig();
            if (result.success && result.data) {
                setStatus(result.data);
                form.setFieldsValue({ token: '', chatId: result.data.chatId });
            } else {
                message.error(result.error || 'Không đọc được cấu hình bot báo lỗi');
            }
        } finally {
            setLoading(false);
        }
    }, [api, form]);

    useEffect(() => {
        void load();
    }, [load]);

    const handleSave = async (values: BotConfigForm) => {
        if (!api?.saveBotConfig) return;
        setSaving(true);
        try {
            const result = await api.saveBotConfig({
                token: values.token?.trim() || undefined,
                chatId: values.chatId.trim(),
            });
            if (result.success) {
                const sent = result.data?.sent || 0;
                message.success(sent > 0
                    ? `Đã lưu bot báo lỗi và gửi bù ${sent} báo cáo đang chờ.`
                    : 'Đã lưu bot báo lỗi. Bot đã gửi một tin xác nhận vào nhóm.');
                await load();
            } else {
                message.error(result.error || 'Không lưu được cấu hình');
            }
        } finally {
            setSaving(false);
        }
    };

    const handleTest = async () => {
        if (!api?.testBotConfig) return;
        setTesting(true);
        try {
            const result = await api.testBotConfig();
            if (result.success) message.success('Đã gửi tin thử vào nhóm Telegram.');
            else message.error(result.error || 'Gửi thử thất bại');
        } finally {
            setTesting(false);
        }
    };

    if (!api?.getBotConfig) {
        return <Alert type="warning" showIcon message="Hãy tắt và mở lại ứng dụng để dùng mục này." />;
    }

    return (
        <Spin spinning={loading}>
            <Card title="Bot Telegram báo lỗi" style={{ maxWidth: 720 }}>
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                    <Alert
                        type="info"
                        showIcon
                        message="Nhập một lần, mọi máy dùng chung. Ảnh và video từ nút Báo lỗi sẽ gửi về nhóm này."
                    />
                    {status?.envOverride && (
                        <Alert
                            type="warning"
                            showIcon
                            message="Máy này đang đặt sẵn biến môi trường DBY_TELEGRAM_BOT_TOKEN / DBY_TELEGRAM_CHAT_ID, nên máy này vẫn ưu tiên bot đó."
                        />
                    )}
                    {status && (
                        <Descriptions size="small" column={1} bordered>
                            <Descriptions.Item label="Trạng thái">
                                {status.configured
                                    ? <Tag color="green" icon={<CheckCircleOutlined />}>Đã cấu hình</Tag>
                                    : <Tag color="red">Chưa cấu hình</Tag>}
                            </Descriptions.Item>
                            {status.configured && (
                                <>
                                    <Descriptions.Item label="Token">{status.tokenMasked}</Descriptions.Item>
                                    <Descriptions.Item label="Chat ID">{status.chatId}</Descriptions.Item>
                                    <Descriptions.Item label="Cập nhật">
                                        {status.updatedAt ? dayjs(status.updatedAt).format('DD/MM/YYYY HH:mm') : '-'}
                                        {status.updatedBy ? ` bởi ${status.updatedBy}` : ''}
                                    </Descriptions.Item>
                                </>
                            )}
                            <Descriptions.Item label="Báo cáo chờ gửi trên máy này">{status.pendingReports}</Descriptions.Item>
                        </Descriptions>
                    )}
                    <Form form={form} layout="vertical" onFinish={handleSave} autoComplete="off">
                        <Form.Item
                            name="token"
                            label="Token bot"
                            extra={status?.configured ? 'Để trống nếu giữ token hiện tại.' : 'Lấy từ BotFather, dạng 123456789:AA...'}
                            rules={status?.configured ? [] : [{ required: true, message: 'Nhập token bot' }]}
                        >
                            <Input.Password placeholder={status?.configured ? 'Giữ token hiện tại' : '123456789:AA...'} autoComplete="new-password" />
                        </Form.Item>
                        <Form.Item
                            name="chatId"
                            label="Chat ID nhóm nhận báo lỗi"
                            rules={[{ required: true, message: 'Nhập chat ID' }]}
                        >
                            <Input placeholder="-1001234567890" />
                        </Form.Item>
                        <Space>
                            <Button type="primary" htmlType="submit" loading={saving}>Lưu và kiểm tra</Button>
                            <Button icon={<SendOutlined />} onClick={handleTest} loading={testing} disabled={!status?.configured && !status?.envOverride}>
                                Gửi thử
                            </Button>
                        </Space>
                    </Form>
                </Space>
            </Card>
        </Spin>
    );
}
