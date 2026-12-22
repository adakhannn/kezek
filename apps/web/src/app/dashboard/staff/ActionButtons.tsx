'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createPortal } from 'react-dom';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeDialog } from '@/components/billing/PlanUpgradeNotice';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';

export default function ActionButtons({
    id,
    name,
    isActive,
}: {
    id: string;
    name: string;
    isActive: boolean;
}) {
    const { t } = useLanguage();
    const r = useRouter();
    const toast = useToast();
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function call(action: 'dismiss' | 'restore') {
        const failed = action === 'dismiss'
            ? t('staff.danger.dismiss.failed', 'Не удалось уволить сотрудника. Проверьте интернет и повторите.')
            : t('staff.danger.restore.failed', 'Не удалось восстановить сотрудника. Проверьте интернет и повторите.');
        setBusy(true);
        try {
            const res = await fetch(`/api/staff/${id}/${action}`, { method: 'POST' });
            const json = await res.json().catch(() => ({}));
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!res.ok || !json.ok) {
                // `error` is a code (conflict); the sentence for the person is `message`.
                toast.showError(json.message || failed);
                return;
            }
            if (action === 'dismiss') {
                r.push('/dashboard/staff?dismissed=1');
            } else {
                r.refresh();
            }
        } catch {
            toast.showError(failed);
        } finally {
            setConfirming(false);
            setBusy(false);
        }
    }

    return (
        <>
            {isActive ? (
                <button
                    disabled={busy}
                    onClick={() => setConfirming(true)}
                    className="flex-1 rounded-lg border border-[var(--status-danger-border)] bg-[var(--surface-card)] px-3 py-1.5 text-center text-xs font-medium text-[var(--status-danger-text)] transition hover:bg-[var(--status-danger-soft)] disabled:opacity-50"
                >
                    {busy ? '...' : t('staff.actions.dismiss', 'Уволить')}
                </button>
            ) : (
                <button
                    disabled={busy}
                    onClick={() => void call('restore')}
                    className="flex-1 rounded-lg border border-[var(--status-success-border)] bg-[var(--surface-card)] px-3 py-1.5 text-center text-xs font-medium text-[var(--status-success-text)] transition hover:bg-[var(--status-success-soft)] disabled:opacity-50"
                >
                    {busy ? '...' : t('staff.actions.restore', 'Восстановить')}
                </button>
            )}
            {/* On the body: the card moves on hover, and a transformed parent would hold the dialog inside it. */}
            {confirming ? createPortal(<ConfirmDialog
                open
                onClose={() => setConfirming(false)}
                onConfirm={() => void call('dismiss')}
                title={t('staff.danger.dismiss.title', 'Уволить сотрудника?')}
                message={t('staff.danger.dismiss.confirm', '{name} потеряет доступ к кабинету этого бизнеса.').replace('{name}', name)}
                confirmLabel={t('staff.actions.dismiss', 'Уволить')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
                isLoading={busy}
            />, document.body) : null}
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
            <PlanUpgradeDialog info={upgrade} onClose={() => setUpgrade(null)} />
        </>
    );
}

