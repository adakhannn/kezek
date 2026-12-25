'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/**
 * «Просить клиентов оставить отзыв» (businesses.review_requests_enabled, docs/REVIEW_REQUESTS.md): after a
 * visit marked done the client gets a link to rate it. On by default; saved at once.
 */
export function ReviewRequestSettingsForm({ bizId, initial }: { bizId: string; initial: boolean }) {
    const { t } = useLanguage();
    const [enabled, setEnabled] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    async function save(next: boolean) {
        const previous = enabled;
        setEnabled(next);
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/contact-settings', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ reviewRequests: next }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
                setEnabled(previous);
                setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('ratings.settings.error', 'Не удалось сохранить. Попробуйте ещё раз.') });
                return;
            }
            setMessage({ variant: 'success', text: t('ratings.settings.saved', 'Сохранено') });
            pagesChanged();
        } catch {
            setEnabled(previous);
            setMessage({ variant: 'danger', text: t('ratings.settings.error', 'Не удалось сохранить. Попробуйте ещё раз.') });
        } finally {
            setSaving(false);
        }
    }

    return (
        <Card variant="elevated" padding="lg" data-testid="review-request-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('ratings.reviewRequests.settingsTitle', 'Отзывы клиентов')}</h2>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            <label className="mt-3 flex items-start gap-3">
                <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={enabled}
                    disabled={saving}
                    onChange={(event) => void save(event.target.checked)}
                    data-testid="review-requests-enabled"
                />
                <span>
                    <span className="type-label block text-[var(--text-primary)]">{t('ratings.reviewRequests.setting', 'Просить клиентов оставить отзыв')}</span>
                    <span className="type-caption block text-[var(--text-secondary)]">
                        {t('ratings.reviewRequests.settingHint', 'Через 2 часа после визита клиент получит ссылку, чтобы оценить его. Отзывы влияют на рейтинг бизнеса и мастеров.')}
                    </span>
                </span>
            </label>
        </Card>
    );
}
