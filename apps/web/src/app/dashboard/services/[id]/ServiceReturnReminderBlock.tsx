'use client';

import {
    RETURN_REMINDER_MODES,
    isReturnRemindersUnavailable,
    type ReturnReminderDashboardResponse,
    type ReturnReminderMode,
    type ServiceReturnReminder,
    type ServiceReturnReminderBody,
    type ServiceReturnReminderResponse,
} from '@shared-client/returnReminders';
import { useEffect, useId, useState, type FormEvent } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { parseReturnDays } from '@/app/_components/returnReminders/returnRemindersView';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { fill, jsonInit, suppliesFetch as apiFetch } from '@/lib/supplies/suppliesView';

type ServiceEditPayload = { service?: { return_reminder?: ServiceReturnReminder } };

type State =
    | { kind: 'loading' }
    | { kind: 'hidden' }
    | { kind: 'ready'; saved: ServiceReturnReminder; defaultDays: number | null };

function isMode(value: unknown): value is ReturnReminderMode {
    return typeof value === 'string' && (RETURN_REMINDER_MODES as readonly string[]).includes(value);
}

/**
 * «Напоминание о повторном визите» of a service (return reminders CONTRACT §5B, §12-14: edit screen
 * only): «Как у бизнеса (30 дн.)» / «Через N дней» / «Не напоминать», for the whole service group (every
 * branch copy). Saved by its own request, independent of the main form. Hidden while the feature is off:
 * the business settings route answers 503, or the service payload has no `return_reminder`.
 */
export function ServiceReturnReminderBlock({ serviceId }: { serviceId: string }) {
    const { t } = useLanguage();
    const name = useId();
    const [state, setState] = useState<State>({ kind: 'loading' });
    const [mode, setMode] = useState<ReturnReminderMode>('business');
    const [days, setDays] = useState('');
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const [daysError, setDaysError] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const [business, service] = await Promise.all([
                apiFetch<ReturnReminderDashboardResponse>('/api/dashboard/return-reminders'),
                apiFetch<ServiceEditPayload>(`/api/dashboard/services/${encodeURIComponent(serviceId)}`),
            ]);
            if (!alive) return;
            const current = service.ok ? service.data?.service?.return_reminder : undefined;
            if (!business.ok || !business.data?.settings || !current || !isMode(current.mode)) {
                setState({ kind: 'hidden' });
                return;
            }
            const saved = { mode: current.mode, days: current.mode === 'days' ? current.days ?? null : null };
            setState({ kind: 'ready', saved, defaultDays: business.data.settings.defaultDays ?? null });
            setMode(saved.mode);
            setDays(saved.days === null ? '' : String(saved.days));
        })();
        return () => {
            alive = false;
        };
    }, [serviceId]);

    if (state.kind !== 'ready') return null;
    const { saved, defaultDays } = state;
    const changed = mode !== saved.mode || (mode === 'days' && days.trim() !== String(saved.days ?? ''));

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (state.kind !== 'ready') return;
        let body: ServiceReturnReminderBody = { mode };
        if (mode === 'days') {
            const parsed = parseReturnDays(days);
            if (parsed === null || parsed === 'invalid') {
                setDaysError(t('returnReminders.daysError'));
                return;
            }
            body = { mode, days: parsed };
        }
        setDaysError(null);
        setSaving(true);
        setMessage(null);
        const result = await apiFetch<ServiceReturnReminderResponse>(
            `/api/dashboard/services/${encodeURIComponent(serviceId)}/return-reminder`,
            jsonInit('PUT', body),
        );
        setSaving(false);
        if (result.ok && result.data?.returnReminder && isMode(result.data.returnReminder.mode)) {
            const next = result.data.returnReminder;
            setState({ ...state, saved: { mode: next.mode, days: next.mode === 'days' ? next.days : null } });
            setMode(next.mode);
            setDays(next.mode === 'days' && next.days !== null ? String(next.days) : '');
            setMessage({ variant: 'success', text: t('returnReminders.saved') });
            return;
        }
        if (!result.ok && isReturnRemindersUnavailable(result.status, result.error)) {
            setState({ kind: 'hidden' });
            return;
        }
        const text = (!result.ok && result.message) || t('returnReminders.saveError');
        if (!result.ok && result.error === 'validation') setDaysError(text);
        else setMessage({ variant: 'danger', text });
    }

    const options: { value: ReturnReminderMode; label: string }[] = [
        {
            value: 'business',
            label: defaultDays === null
                ? t('returnReminders.service.businessNone')
                : fill(t('returnReminders.service.business'), { days: defaultDays }),
        },
        { value: 'days', label: t('returnReminders.service.days') },
        { value: 'off', label: t('returnReminders.service.off') },
    ];

    return (
        <section className="bg-white dark:bg-gray-900 rounded-2xl p-6 shadow-lg border border-gray-200 dark:border-gray-800" data-testid="service-return-reminder">
            <form onSubmit={(event) => void submit(event)} noValidate>
                <fieldset>
                    <legend className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">{t('returnReminders.service.title')}</legend>
                    <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">{t('returnReminders.service.hint')}</p>
                    {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mb-3" /> : null}
                    <div className="space-y-2">
                        {options.map((option) => (
                            <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-3">
                                <input
                                    type="radio"
                                    name={name}
                                    value={option.value}
                                    checked={mode === option.value}
                                    onChange={() => {
                                        setMode(option.value);
                                        setDaysError(null);
                                    }}
                                    className="h-4 w-4"
                                    data-testid={`service-return-reminder-${option.value}`}
                                />
                                <span className="text-sm text-gray-900 dark:text-gray-100">{option.label}</span>
                            </label>
                        ))}
                    </div>
                    {mode === 'days' ? (
                        <Input
                            label={t('returnReminders.service.daysLabel')}
                            inputMode="numeric"
                            value={days}
                            onChange={(event) => {
                                setDays(event.target.value);
                                setDaysError(null);
                            }}
                            error={daysError ?? undefined}
                            helperText={t('returnReminders.daysError')}
                            containerClassName="mt-3 w-full max-w-[16rem]"
                            data-testid="service-return-reminder-days-input"
                        />
                    ) : null}
                </fieldset>
                <Button type="submit" variant="outline" className="mt-4" isLoading={saving} disabled={!changed || saving} data-testid="service-return-reminder-save">
                    {t('returnReminders.save')}
                </Button>
            </form>
        </section>
    );
}
