'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/**
 * «Не участвовать в рейтинге лучших мастеров» (businesses.ranking_opt_out, docs/RATINGS_V2.md §3): the
 * owner keeps the whole salon out of the Kelchi masters ranking, even for masters who agreed. Saved at once.
 */
export function RankingOptOutSettingsForm({ bizId, initial }: { bizId: string; initial: boolean }) {
    const { t } = useLanguage();
    const [optOut, setOptOut] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    async function save(next: boolean) {
        const previous = optOut;
        setOptOut(next);
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/contact-settings', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ rankingOptOut: next }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
                setOptOut(previous);
                setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('ratings.settings.error', 'Не удалось сохранить. Попробуйте ещё раз.') });
                return;
            }
            setMessage({ variant: 'success', text: t('ratings.settings.saved', 'Сохранено') });
            pagesChanged();
        } catch {
            setOptOut(previous);
            setMessage({ variant: 'danger', text: t('ratings.settings.error', 'Не удалось сохранить. Попробуйте ещё раз.') });
        } finally {
            setSaving(false);
        }
    }

    return (
        <Card variant="elevated" padding="lg" data-testid="ranking-opt-out-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('ratings.settings.title', 'Рейтинг мастеров Kelchi')}</h2>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            <label className="mt-3 flex items-start gap-3">
                <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={optOut}
                    disabled={saving}
                    onChange={(event) => void save(event.target.checked)}
                    data-testid="ranking-opt-out"
                />
                <span>
                    <span className="type-label block text-[var(--text-primary)]">{t('ratings.settings.optOut', 'Не участвовать в рейтинге лучших мастеров')}</span>
                    <span className="type-caption block text-[var(--text-secondary)]">
                        {t('ratings.settings.optOutHint', 'Ваши мастера не попадут в рейтинг, даже если сами согласились.')}
                    </span>
                </span>
            </label>
        </Card>
    );
}
