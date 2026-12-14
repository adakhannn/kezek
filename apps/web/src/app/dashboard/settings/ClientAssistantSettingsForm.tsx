'use client';

import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { financeIntlLocale } from '@/lib/finance/financeFormat';

/**
 * «Чат-запись для клиентов» (businesses.client_assistant_enabled, docs/assistant/ASSISTANT.md §v3): the owner turns the
 * salon page's «Записаться в чате» on or off and sees this month's messages against the tariff. Saved at once.
 */
type Settings = {
    deployment_enabled: boolean;
    enabled: boolean;
    available: boolean;
    used: number;
    quota: number;
    resets_at: string | null;
    exhausted_reason: 'not_in_plan' | 'quota' | 'cost_cap' | null;
};

const fill = (text: string, values: Record<string, string | number>) =>
    text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

export function ClientAssistantSettingsForm() {
    const { t, locale } = useLanguage();
    const [settings, setSettings] = useState<Settings | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const response = await fetch('/api/dashboard/client-assistant', { cache: 'no-store' });
                const json = (await response.json().catch(() => null)) as (Settings & { ok?: boolean }) | null;
                if (cancelled) return;
                if (response.ok && json?.ok) setSettings(json);
                else setLoadFailed(true);
            } catch {
                if (!cancelled) setLoadFailed(true);
            }
        })();
        return () => { cancelled = true; };
    }, []);

    async function save(next: boolean) {
        if (!settings) return;
        const previous = settings;
        setSettings({ ...settings, enabled: next });
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/client-assistant', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ enabled: next }),
            });
            const json = (await response.json().catch(() => null)) as (Settings & { ok?: boolean; message?: string }) | null;
            if (!response.ok || !json?.ok) {
                setSettings(previous);
                setMessage({ variant: 'danger', text: json?.message || t('clientChat.settings.error') });
                return;
            }
            setSettings(json);
            setMessage({ variant: 'success', text: t('clientChat.settings.saved') });
        } catch {
            setSettings(previous);
            setMessage({ variant: 'danger', text: t('clientChat.settings.error') });
        } finally {
            setSaving(false);
        }
    }

    if (!settings && !loadFailed) return null;

    let resets = '';
    if (settings?.resets_at) {
        try {
            resets = new Intl.DateTimeFormat(financeIntlLocale(locale as 'ru' | 'ky' | 'en'), { day: 'numeric', month: 'long' }).format(new Date(settings.resets_at));
        } catch {
            resets = '';
        }
    }
    const reason = settings?.exhausted_reason;
    const reasonText = reason === 'not_in_plan' ? t('clientChat.settings.notInPlan')
        : reason === 'quota' ? t('clientChat.settings.quota')
            : reason === 'cost_cap' ? t('clientChat.settings.costCap') : null;

    return (
        <Card variant="elevated" padding="lg" data-testid="client-assistant-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('clientChat.settings.title')}</h2>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('clientChat.settings.description')}</p>
            {loadFailed ? <AlertBanner variant="danger" message={t('clientChat.settings.loadError')} compact className="mt-3" /> : null}
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            {settings ? (
                <>
                    <label className="mt-3 flex items-start gap-3">
                        <input
                            type="checkbox"
                            className="mt-1 h-4 w-4"
                            checked={settings.enabled}
                            disabled={saving}
                            onChange={(event) => void save(event.target.checked)}
                            data-testid="client-assistant-toggle"
                        />
                        <span className="type-label block text-[var(--text-primary)]">{t('clientChat.settings.toggle')}</span>
                    </label>
                    {settings.quota > 0 ? (
                        <p className="type-caption mt-3 text-[var(--text-secondary)]" data-testid="client-assistant-counter">
                            {fill(t('clientChat.settings.counter'), { used: settings.used, quota: settings.quota })}
                            {resets ? ` · ${fill(t('clientChat.settings.resetsAt'), { date: resets })}` : ''}
                        </p>
                    ) : null}
                    {reasonText ? <p className="type-caption mt-2 text-[var(--text-secondary)]" data-testid="client-assistant-reason">{reasonText}</p> : null}
                    {!settings.deployment_enabled ? (
                        <p className="type-caption mt-2 text-[var(--text-muted)]" data-testid="client-assistant-deployment-off">{t('clientChat.settings.deploymentOff')}</p>
                    ) : null}
                </>
            ) : null}
        </Card>
    );
}
