'use client';

import { BUSINESS_AUDIENCES, type BusinessAudience } from '@shared-client/audience';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { AUDIENCE_OPTION_KEYS } from '@/lib/audienceLabels';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/**
 * «Для кого салон» (businesses.audience, docs/AUDIENCE_SPLIT.md): women, men or everyone. Clients who
 * picked the other side do not see the salon in the catalog; booking itself is never refused.
 */
export function BusinessAudienceSettingsForm({ bizId, initial }: { bizId: string; initial: BusinessAudience }) {
    const { t } = useLanguage();
    const [audience, setAudience] = useState<BusinessAudience>(initial);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    async function onSubmit(event: React.FormEvent) {
        event.preventDefault();
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/contact-settings', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ audience }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
                setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('business.audience.saveError') });
                return;
            }
            setMessage({ variant: 'success', text: t('business.audience.saved') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setSaving(false);
        }
    }

    return (
        <form onSubmit={onSubmit} className="space-y-5" data-testid="business-audience-settings">
            {message ? <AlertBanner variant={message.variant} message={message.text} /> : null}
            <Card variant="elevated" padding="lg">
                <Select
                    label={t('business.audience.heading')}
                    value={audience}
                    onChange={(event) => setAudience(event.target.value as BusinessAudience)}
                    helperText={t('business.audience.hint')}
                >
                    {BUSINESS_AUDIENCES.map((value) => (
                        <option key={value} value={value}>{t(AUDIENCE_OPTION_KEYS[value])}</option>
                    ))}
                </Select>
                <div className="mt-4 flex justify-end">
                    <Button type="submit" disabled={saving}>{t('business.audience.save')}</Button>
                </div>
            </Card>
        </form>
    );
}
