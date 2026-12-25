'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { pagesChanged } from '@/lib/pagesChanged';

export default function DeleteBranchButton({ id }: { id: string }) {
    const r = useRouter();
    const { t } = useLanguage();
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);

    async function onDelete() {
        try {
            setLoading(true);
            const res = await fetch(`/api/branches/${encodeURIComponent(id)}/delete`, { method: 'POST' });
            const text = await res.text();
            let payload;
            try {
                payload = JSON.parse(text);
            } catch {
                payload = { ok: false, error: text || 'NON_JSON_RESPONSE' };
            }
            if (!res.ok || !payload.ok) {
                let errorMessage = payload.message || payload.error || `HTTP_${res.status}`;

                if (payload.details && payload.error === 'HAS_BOOKINGS') {
                    const { total, active, cancelled, bookings } = payload.details;
                    const label = {
                        total: t('branches.delete.error.totalBookings', 'Всего броней:'),
                        active: t('branches.delete.error.activeBookings', 'Активных:'),
                        cancelled: t('branches.delete.error.cancelledBookings', 'Отменённых:'),
                        examples: t('branches.delete.error.examples', 'Примеры броней:'),
                        booking: t('branches.delete.error.bookingExample', 'Бронь #'),
                        firstCancel: t('branches.delete.error.firstCancel', 'Сначала отмените или удалите все брони, связанные с этим филиалом.'),
                    };
                    errorMessage += `\n\n${label.total} ${total}`;
                    if (active > 0) errorMessage += `\n${label.active} ${active}`;
                    if (cancelled > 0) errorMessage += `\n${label.cancelled} ${cancelled}`;
                    if (bookings && bookings.length > 0) {
                        errorMessage += `\n\n${label.examples}`;
                        bookings.forEach((b: { id: string; status: string; client_name?: string }) => {
                            errorMessage += `\n- ${label.booking}${b.id.slice(0, 8)} (${b.status})${b.client_name ? ` - ${b.client_name}` : ''}`;
                        });
                    }
                    errorMessage += `\n\n${label.firstCancel}`;
                }

                toast.showError(errorMessage);
                return;
            }
            toast.showSuccess(t('branches.delete.success', 'Филиал удален'));
            setConfirmOpen(false);
            r.push('/dashboard/branches');
            pagesChanged();
        } finally {
            setLoading(false);
        }
    }

    return (
        <>
            <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setConfirmOpen(true)}
                disabled={loading}
                isLoading={loading}
            >
                {loading ? t('branches.delete.deleting', 'Удаляем…') : t('branches.delete.button', 'Удалить')}
            </Button>
            <ConfirmDialog
                open={confirmOpen}
                onClose={() => setConfirmOpen(false)}
                onConfirm={onDelete}
                title={t('branches.delete.confirmTitle', 'Удалить филиал?')}
                message={t('branches.delete.confirm', 'Удалить филиал? Будет отказано, если есть сотрудники/брони.')}
                confirmLabel={t('branches.delete.button', 'Удалить')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
                isLoading={loading}
            />
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </>
    );
}

