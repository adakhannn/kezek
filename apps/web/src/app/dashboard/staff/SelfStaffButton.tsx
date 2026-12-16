'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/**
 * «Я сам работаю мастером»: POST /api/staff/self creates or reactivates the owner's own staff card;
 * the owner keeps the owner role. Shown only while the owner has no active card (the page decides).
 */
export function SelfStaffButton({ onCreated }: { onCreated?: (staffId: string) => void }) {
    const { t } = useLanguage();
    const router = useRouter();
    const bizId = useDashboardBizId();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [created, setCreated] = useState(false);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function run() {
        setBusy(true);
        setError(null);
        setUpgrade(null);
        try {
            const response = await fetch('/api/staff/self', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: '{}',
            });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; data?: { staff_id?: string } } | null;
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!json?.ok) {
                setError(json?.message || t('dashboard.launch.selfStaff.failed', 'Не удалось создать карточку мастера. Попробуйте ещё раз.'));
                return;
            }
            setCreated(true);
            if (json.data?.staff_id) onCreated?.(json.data.staff_id);
            router.refresh();
        } catch {
            setError(t('dashboard.launch.selfStaff.failed', 'Не удалось создать карточку мастера. Попробуйте ещё раз.'));
        } finally {
            setBusy(false);
        }
    }

    if (created) {
        return (
            <p role="status" className="type-caption text-emerald-700 dark:text-emerald-300">
                {t('dashboard.launch.selfStaff.created', 'Ваша карточка мастера готова. Вы по-прежнему владелец.')}
            </p>
        );
    }

    return (
        <div className="space-y-1">
            <button
                type="button"
                onClick={() => void run()}
                disabled={busy}
                data-testid="self-staff-button"
                className="inline-flex items-center justify-center rounded-lg border border-indigo-300 bg-white px-3 py-2 text-sm font-medium text-indigo-700 shadow-sm transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-indigo-700 dark:bg-gray-900 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
            >
                {t('dashboard.launch.selfStaff.button', 'Я сам работаю мастером')}
            </button>
            <p className="type-caption [color:var(--text-muted)]">
                {t('dashboard.launch.selfStaff.hint', 'Создаст вашу карточку мастера. Вы останетесь владельцем.')}
            </p>
            {error ? <p role="alert" className="type-caption text-red-600 dark:text-red-400">{error}</p> : null}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}
        </div>
    );
}
