'use client';

import {
    isReturnRemindersUnavailable,
    type ReturnReminderDashboardResponse,
    type ReturnReminderSettings,
    type ReturnReminderSettingsBody,
    type ReturnReminderSettingsResponse,
    type ReturnReminderStats,
} from '@shared-client/returnReminders';
import { useEffect, useState, type FormEvent } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { parseReturnDays } from '@/app/_components/returnReminders/returnRemindersView';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { bizHeaders } from '@/lib/requestedBusinessHeader';
import { fill, jsonInit, suppliesFetch as apiFetch } from '@/lib/supplies/suppliesView';

type State = { kind: 'loading' } | { kind: 'hidden' } | { kind: 'otherBusiness'; text: string } | { kind: 'ready'; settings: ReturnReminderSettings; stats: ReturnReminderStats };

/**
 * «Напоминания о повторном визите» (return reminders CONTRACT §5B, owner): the switch (on by default,
 * saved at once), «Напоминать через, дней» 7..365 or empty = «Только по срокам услуг», and the last 30
 * days «отправлено N, записались в течение 7 дней M». Reads GET /api/dashboard/return-reminders; hidden
 * while RETURN_REMINDERS_ENABLED is off (503) or on an older server (404).
 */
export function ReturnReminderSettingsForm({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const [state, setState] = useState<State>({ kind: 'loading' });
    const [days, setDays] = useState('');
    const [saving, setSaving] = useState<'enabled' | 'days' | null>(null);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const [daysError, setDaysError] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        void apiFetch<ReturnReminderDashboardResponse>('/api/dashboard/return-reminders', { headers: bizHeaders(bizId) }).then((result) => {
            if (!alive) return;
            if (result.ok && result.data?.settings && result.data?.stats) {
                setState({ kind: 'ready', settings: result.data.settings, stats: result.data.stats });
                setDays(result.data.settings.defaultDays === null ? '' : String(result.data.settings.defaultDays));
            } else if (!result.ok && result.error === 'business_mismatch') {
                setState({ kind: 'otherBusiness', text: result.message });
            } else {
                setState({ kind: 'hidden' });
            }
        });
        return () => {
            alive = false;
        };
    }, [bizId]);

    if (state.kind === 'otherBusiness') {
        return (
            <Card variant="elevated" padding="lg" data-testid="return-reminder-settings">
                <h2 className="type-section-title text-[var(--text-primary)]">{t('returnReminders.ownerTitle')}</h2>
                <AlertBanner variant="danger" message={state.text} compact className="mt-3" />
            </Card>
        );
    }
    if (state.kind !== 'ready') return null;
    const { settings, stats } = state;

    async function save(body: ReturnReminderSettingsBody, field: 'enabled' | 'days') {
        if (state.kind !== 'ready') return;
        const previous = state.settings;
        if (body.enabled !== undefined) setState({ ...state, settings: { ...previous, enabled: body.enabled } });
        setSaving(field);
        setMessage(null);
        const result = await apiFetch<ReturnReminderSettingsResponse>('/api/dashboard/return-reminders', jsonInit('PUT', body, bizHeaders(bizId)));
        setSaving(null);
        if (result.ok && result.data?.settings) {
            setState({ kind: 'ready', settings: result.data.settings, stats: state.stats });
            setDays(result.data.settings.defaultDays === null ? '' : String(result.data.settings.defaultDays));
            setMessage({ variant: 'success', text: t('returnReminders.saved') });
            return;
        }
        if (!result.ok && isReturnRemindersUnavailable(result.status, result.error)) {
            setState({ kind: 'hidden' });
            return;
        }
        setState({ kind: 'ready', settings: previous, stats: state.stats });
        const text = (!result.ok && result.message) || t('returnReminders.saveError');
        if (field === 'days' && !result.ok && result.error === 'validation') setDaysError(text);
        else setMessage({ variant: 'danger', text });
    }

    function submitDays(event: FormEvent) {
        event.preventDefault();
        const parsed = parseReturnDays(days);
        if (parsed === 'invalid') {
            setDaysError(t('returnReminders.daysError'));
            return;
        }
        setDaysError(null);
        void save({ defaultDays: parsed }, 'days');
    }

    const daysChanged = days.trim() !== (settings.defaultDays === null ? '' : String(settings.defaultDays));

    return (
        <Card variant="elevated" padding="lg" data-testid="return-reminder-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('returnReminders.ownerTitle')}</h2>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('returnReminders.ownerHint')}</p>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            <label className="mt-3 flex items-start gap-3">
                <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={settings.enabled}
                    disabled={saving !== null}
                    onChange={(event) => void save({ enabled: event.target.checked }, 'enabled')}
                    data-testid="return-reminders-enabled"
                />
                <span className="type-label text-[var(--text-primary)]">{t('returnReminders.enabled')}</span>
            </label>
            <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={submitDays} noValidate>
                <Input
                    label={t('returnReminders.defaultDays')}
                    inputMode="numeric"
                    value={days}
                    placeholder={t('returnReminders.defaultEmpty')}
                    onChange={(event) => {
                        setDays(event.target.value);
                        setDaysError(null);
                    }}
                    error={daysError ?? undefined}
                    helperText={days.trim() ? t('returnReminders.defaultHint') : t('returnReminders.defaultEmpty')}
                    disabled={!settings.enabled || saving !== null}
                    containerClassName="w-full max-w-[16rem]"
                    data-testid="return-reminders-default-days"
                />
                <Button type="submit" variant="outline" isLoading={saving === 'days'} disabled={!daysChanged || !settings.enabled || saving !== null} data-testid="return-reminders-save-days">
                    {t('returnReminders.save')}
                </Button>
            </form>
            <p className="type-caption mt-4 text-[var(--text-secondary)]" data-testid="return-reminders-stats">
                {fill(t('returnReminders.stats'), { sent: stats.sent, booked: stats.booked })}
            </p>
        </Card>
    );
}
