'use client';

import { fillText } from '@shared-client/fillText';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { UnsubscribeView } from '@/lib/weeklyDigest/weeklyDigestHttpService';

export function WeeklyDigestUnsubscribeClient({ token, view }: { token: string; view: UnsubscribeView | null }) {
    const { t } = useLanguage();
    const [done, setDone] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const fill = (text: string, business: string) => fillText(text, { business });

    async function unsubscribe() {
        setBusy(true);
        setError(false);
        try {
            const response = await fetch(`/api/weekly-digest/unsubscribe/${encodeURIComponent(token)}`, { method: 'POST' });
            if (response.ok) setDone(true);
            else setError(true);
        } catch {
            setError(true);
        } finally {
            setBusy(false);
        }
    }

    let body;
    if (!view) body = <AlertBanner variant="danger" message={t('reports.digest.unsubscribe.error')} compact />;
    else if (!view.found) body = <p className="type-body text-[var(--text-secondary)]" data-testid="weekly-digest-unsubscribe-invalid">{t('reports.digest.unsubscribe.invalid')}</p>;
    else if (done) body = <p className="type-body text-[var(--text-primary)]" role="status" data-testid="weekly-digest-unsubscribe-done">{fill(t('reports.digest.unsubscribe.done'), view.business_name)}</p>;
    else if (!view.email_enabled) body = <p className="type-body text-[var(--text-primary)]" data-testid="weekly-digest-unsubscribe-off">{fill(t('reports.digest.unsubscribe.alreadyOff'), view.business_name)}</p>;
    else body = (
        <>
            <p className="type-body text-[var(--text-primary)]">{fill(t('reports.digest.unsubscribe.question'), view.business_name)}</p>
            {error ? <AlertBanner variant="danger" message={t('reports.digest.unsubscribe.error')} compact className="mt-3" /> : null}
            <Button className="mt-4" onClick={() => void unsubscribe()} disabled={busy} data-testid="weekly-digest-unsubscribe-button">
                {t('reports.digest.unsubscribe.button')}
            </Button>
        </>
    );

    return (
        <main className="mx-auto max-w-lg p-6">
            <Card variant="elevated" padding="lg">
                <h1 className="type-section-title mb-3 text-[var(--text-primary)]">{t('reports.digest.unsubscribe.title')}</h1>
                {body}
            </Card>
        </main>
    );
}
