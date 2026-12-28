'use client';

import { useState } from 'react';

import type { NewCard } from './NewCardSetup';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { Button } from '@/components/ui/Button';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import type { NewCardSetup } from '@/lib/newCardSetup';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/**
 * «Я тоже работаю мастером»: POST /api/staff/self creates or reactivates the owner's own staff card, a new one with every service and
 * the hours of the branch; the owner keeps the owner role. Shown only while the owner has no active card (the page decides).
 */
export function SelfStaffButton({ onCreated }: { onCreated?: (card: NewCard) => void }) {
    const { t } = useLanguage();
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
                body: JSON.stringify({ set_up: true }),
            });
            const json = (await response.json().catch(() => null)) as
                { ok?: boolean; message?: string; data?: { staff_id: string; status: string } & NewCardSetup } | null;
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                return;
            }
            if (!json?.ok || !json.data) {
                setError(json?.message || t('dashboard.launch.selfStaff.failed', 'Не удалось создать карточку мастера. Попробуйте ещё раз.'));
                return;
            }
            setCreated(true);
            onCreated?.({
                id: json.data.staff_id,
                title: t('dashboard.launch.selfStaff.created', 'Ваша карточка мастера готова. Вы по-прежнему владелец.'),
                setup: json.data.status === 'created' ? json.data : null,
            });
            pagesChanged();
        } catch {
            setError(t('dashboard.launch.selfStaff.failed', 'Не удалось создать карточку мастера. Попробуйте ещё раз.'));
        } finally {
            setBusy(false);
        }
    }

    if (created) {
        return (
            <p role="status" className="type-caption text-[var(--status-success-text)]">
                {t('dashboard.launch.selfStaff.created', 'Ваша карточка мастера готова. Вы по-прежнему владелец.')}
            </p>
        );
    }

    return (
        <div className="space-y-2">
            <Button type="button" variant="outline" onClick={() => void run()} disabled={busy} isLoading={busy} data-testid="self-staff-button">
                {t('dashboard.launch.selfStaff.button', 'Я тоже работаю мастером')}
            </Button>
            <p className="type-caption [color:var(--text-muted)]">
                {t('dashboard.launch.selfStaff.hint', 'Создаст вашу карточку мастера. Вы останетесь владельцем.')}
            </p>
            {error ? <p role="alert" className="type-caption text-[var(--status-danger-text)]">{error}</p> : null}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}
        </div>
    );
}
