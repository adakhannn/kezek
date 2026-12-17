'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

/** The platform's switch of the reception desk for one business (docs/RECEPTION_DESK.md). Off, the owner sees nothing of it. */
export function BusinessReceptionEditor({ businessId, isOn }: { businessId: string; isOn: boolean }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function change() {
        setBusy(true);
        setError(null);
        try {
            const response = await fetch(`/admin/api/businesses/${businessId}/reception`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: !isOn }) });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
            if (response.ok && json?.ok) router.refresh();
            else setError(json?.message || t('administrators.failed'));
        } catch {
            setError(t('administrators.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Card variant="elevated" padding="lg" className="space-y-4" data-testid="admin-business-reception">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="type-section-title">{t('receptionOwner.title')}</h2>
                <Badge variant={isOn ? 'success' : 'neutral'}>{t(isOn ? 'admin.businessDetail.sections.on' : 'admin.businessDetail.sections.off')}</Badge>
            </div>
            <p className="type-caption text-[var(--text-muted)]">{t('receptionOwner.adminHint')}</p>
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            <Button type="button" size="sm" variant="outline" isLoading={busy} onClick={() => void change()}>{t(isOn ? 'sections.turnOff' : 'sections.turnOn')}</Button>
        </Card>
    );
}
