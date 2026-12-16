'use client';

import { useState } from 'react';

import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { logError } from '@/lib/log';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Translate = (key: string, fallback: string) => string;

/**
 * «Отменить акцию» on a shift line (promotions fix pack R7): a manager undoes a promotion applied by mistake,
 * with a reason. The server restores the line's price on an open shift and refuses a closed one.
 */
export function PromotionRevertControl({ bookingId, t, onReverted }: {
    bookingId: string;
    t: Translate;
    onReverted?: () => void | Promise<void>;
}) {
    const bizId = useDashboardBizId();
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function submit() {
        const trimmed = reason.trim();
        if (trimmed.length < 3) {
            setError(t('finance.promotionRevert.reasonRequired', 'Укажите причину отмены акции — не короче 3 символов.'));
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const response = await fetch(`/api/dashboard/bookings/${encodeURIComponent(bookingId)}/promotion/revert`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ reason: trimmed }),
            });
            const json = await response.json().catch(() => null);
            if (!response.ok || !json?.ok) {
                setError(typeof json?.message === 'string' && json.message
                    ? json.message
                    : t('finance.promotionRevert.failed', 'Не удалось отменить акцию'));
                return;
            }
            setOpen(false);
            setReason('');
            await onReverted?.();
        } catch (failure) {
            logError('PromotionRevertControl', 'Failed to revert the promotion', failure);
            setError(t('finance.promotionRevert.failed', 'Не удалось отменить акцию'));
        } finally {
            setBusy(false);
        }
    }

    if (!open) {
        return (
            <button
                type="button"
                className="mt-1 block text-xs font-medium text-[var(--status-danger)] hover:underline"
                onClick={() => setOpen(true)}
            >
                {t('finance.promotionRevert.action', 'Отменить акцию')}
            </button>
        );
    }

    return (
        <div className="mt-2 space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-2" data-testid="promotion-revert-form">
            <p className="text-xs text-[var(--text-secondary)]">
                {t('finance.promotionRevert.hint', 'Клиент заплатит полную цену: скидка уберётся из строки смены, доля мастера пересчитается.')}
            </p>
            <label className="block text-xs text-[var(--text-secondary)]">
                {t('finance.promotionRevert.reason', 'Причина отмены')}
                <input
                    type="text"
                    maxLength={500}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    className="mt-1 w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 py-1 text-sm text-[var(--text-primary)]"
                />
            </label>
            {error ? <p role="alert" className="text-xs text-[var(--status-danger)]">{error}</p> : null}
            <div className="flex gap-2">
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => void submit()}
                    className="rounded-[var(--radius-sm)] bg-[var(--status-danger)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-60"
                >
                    {t('finance.promotionRevert.confirm', 'Отменить акцию')}
                </button>
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => { setOpen(false); setError(null); }}
                    className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] px-3 py-1 text-xs text-[var(--text-secondary)]"
                >
                    {t('finance.promotionRevert.cancel', 'Не отменять')}
                </button>
            </div>
        </div>
    );
}
