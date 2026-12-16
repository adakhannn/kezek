'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/** «Пришёл» on the master's own visit while «Финансы» are off (docs/BUSINESS_SECTIONS.md); the server checks both again. */
export function OwnVisitButton({ bizId, bookingId, clientName, onDone }: { bizId: string; bookingId: string; clientName: string; onDone: () => void }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [asking, setAsking] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function mark() {
        setSaving(true);
        setError(null);
        try {
            const response = await fetch(`/api/bookings/${bookingId}/mark-own-visit`, { method: 'POST', headers: bizHeaders(bizId) });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            if (response.ok && json?.ok) {
                setAsking(false);
                onDone();
            } else setError(json?.message || t('sections.ownVisit.error'));
            // In both cases the list shows what is stored: the visit may have been finished or moved meanwhile.
            router.refresh();
        } catch {
            setError(t('sections.ownVisit.error'));
        } finally {
            setSaving(false);
        }
    }

    return (
        <>
            <Button type="button" size="sm" className="min-h-11 flex-1 sm:flex-none" onClick={() => { setError(null); setAsking(true); }} data-testid="own-visit-mark">
                {t('sections.ownVisit.mark')}
            </Button>
            <ConfirmDialog
                open={asking}
                title={t('sections.ownVisit.confirm')}
                message={(
                    <div className="type-body space-y-3 text-[var(--text-secondary)]">
                        <p>{t('sections.ownVisit.confirmText').replace('{name}', clientName)}</p>
                        {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                    </div>
                )}
                confirmLabel={t('sections.ownVisit.mark')}
                cancelLabel={t('common.cancel')}
                isLoading={saving}
                onClose={() => setAsking(false)}
                onConfirm={() => void mark()}
            />
        </>
    );
}
