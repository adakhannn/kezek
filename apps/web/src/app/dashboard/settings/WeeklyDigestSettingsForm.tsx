'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useWeeklyDigest } from '@/app/dashboard/analytics/WeeklyDigestCard';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { bizHeaders } from '@/lib/requestedBusinessHeader';
import type { WeeklyDigestState } from '@/lib/weeklyDigest/weeklyDigestTypes';

type Channel = 'email_enabled' | 'push_enabled';

/**
 * «Итоги недели» settings (docs/digest/WEEKLY_DIGEST.md): «на почту» (businesses.weekly_digest_email; the letter's
 * unsubscribe link turns off the same setting) and «в приложении» (businesses.weekly_digest_push). The owner (or a
 * platform admin) switches them, each saved at once; a manager sees the state read-only. Hidden where the digest does
 * not exist (403, 404, 503).
 */
export function WeeklyDigestSettingsForm({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const { state, failed, hidden, setState } = useWeeklyDigest(bizId);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    async function save(channel: Channel, next: boolean) {
        if (!state) return;
        const previous = state;
        setState({ ...state, [channel]: next });
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/weekly-digest', {
                method: 'PUT',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ [channel]: next }),
            });
            const json = (await response.json().catch(() => null)) as (WeeklyDigestState & { ok?: boolean; message?: string }) | null;
            if (!response.ok || !json?.ok) {
                setState(previous);
                setMessage({ variant: 'danger', text: json?.message || t('reports.digest.settings.error') });
                return;
            }
            setState({ email_enabled: json.email_enabled !== false, push_enabled: json.push_enabled !== false, can_edit: json.can_edit === true, digest: json.digest ?? null });
            setMessage({ variant: 'success', text: t('reports.digest.settings.saved') });
        } catch {
            setState(previous);
            setMessage({ variant: 'danger', text: t('reports.digest.settings.error') });
        } finally {
            setSaving(false);
        }
    }

    if (hidden || (!state && !failed)) return null;

    return (
        <Card variant="elevated" padding="lg" data-testid="weekly-digest-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('reports.digest.settings.title')}</h2>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('reports.digest.settings.description')}</p>
            {failed ? <AlertBanner variant="danger" message={t('reports.digest.settings.loadError')} compact className="mt-3" /> : null}
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            {state ? (
                <>
                    <label className="mt-3 flex items-start gap-3">
                        <input
                            type="checkbox"
                            className="mt-1 h-4 w-4"
                            checked={state.email_enabled}
                            disabled={saving || !state.can_edit}
                            onChange={(event) => void save('email_enabled', event.target.checked)}
                            data-testid="weekly-digest-toggle"
                        />
                        <span className="type-label block text-[var(--text-primary)]">{t('reports.digest.settings.toggle')}</span>
                    </label>
                    <label className="mt-3 flex items-start gap-3">
                        <input
                            type="checkbox"
                            className="mt-1 h-4 w-4"
                            checked={state.push_enabled}
                            disabled={saving || !state.can_edit}
                            onChange={(event) => void save('push_enabled', event.target.checked)}
                            data-testid="weekly-digest-push-toggle"
                        />
                        <span>
                            <span className="type-label block text-[var(--text-primary)]">{t('reports.digest.settings.pushToggle')}</span>
                            <span className="type-caption block text-[var(--text-secondary)]">{t('reports.digest.settings.pushCaption')}</span>
                        </span>
                    </label>
                    {!state.can_edit ? (
                        <p className="type-caption mt-2 text-[var(--text-muted)]" data-testid="weekly-digest-owner-only">{t('reports.digest.settings.ownerOnly')}</p>
                    ) : null}
                </>
            ) : null}
        </Card>
    );
}
