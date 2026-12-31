'use client';

import { isReturnRemindersUnavailable, type ReturnRemindersAccount } from '@shared-client/returnReminders';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { jsonInit, suppliesFetch as apiFetch } from '@/lib/supplies/suppliesView';

type State = { kind: 'loading' } | { kind: 'hidden' } | { kind: 'ready'; enabled: boolean };

/**
 * «Напоминать о повторном визите» in the client profile (return reminders CONTRACT §5B): its own
 * GET / PUT /api/me/return-reminders, saved at once (never through /api/profile/update, whose omitted
 * e-mail and SMS flags default to true). Hidden while the feature is off (503 / 404 without the route) or unreadable.
 */
export function ReturnRemindersProfileSwitch() {
    const { t } = useLanguage();
    const [state, setState] = useState<State>({ kind: 'loading' });
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    useEffect(() => {
        let alive = true;
        void apiFetch<ReturnRemindersAccount>('/api/me/return-reminders').then((result) => {
            if (!alive) return;
            if (result.ok && typeof result.data?.enabled === 'boolean') setState({ kind: 'ready', enabled: result.data.enabled });
            else setState({ kind: 'hidden' });
        });
        return () => {
            alive = false;
        };
    }, []);

    if (state.kind !== 'ready') return null;

    async function save(next: boolean) {
        const previous = state.kind === 'ready' ? state.enabled : true;
        setState({ kind: 'ready', enabled: next });
        setSaving(true);
        setMessage(null);
        const result = await apiFetch<ReturnRemindersAccount>('/api/me/return-reminders', jsonInit('PUT', { enabled: next }));
        setSaving(false);
        if (result.ok && typeof result.data?.enabled === 'boolean') {
            setState({ kind: 'ready', enabled: result.data.enabled });
            setMessage({ variant: 'success', text: t('returnReminders.saved') });
            return;
        }
        if (!result.ok && isReturnRemindersUnavailable(result.status, result.error)) {
            setState({ kind: 'hidden' });
            return;
        }
        setState({ kind: 'ready', enabled: previous });
        setMessage({ variant: 'danger', text: (!result.ok && result.message) || t('returnReminders.profileError') });
    }

    return (
        <Card tone="client" variant="elevated" padding="md" data-testid="return-reminders-profile">
            <label className="flex cursor-pointer items-center justify-between gap-3">
                <span>
                    <span className="type-body block font-medium text-[var(--text-primary)]">{t('returnReminders.profileToggle')}</span>
                    <span className="type-caption block text-[var(--text-secondary)]">{t('returnReminders.profileHint')}</span>
                </span>
                <input
                    type="checkbox"
                    checked={state.enabled}
                    disabled={saving}
                    onChange={(event) => void save(event.target.checked)}
                    className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                    data-testid="return-reminders-profile-toggle"
                />
            </label>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
        </Card>
    );
}
