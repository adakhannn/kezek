'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { BILLING_TIME_ZONE, planDisplayName } from '@/lib/billing/billingFormat';
import { BILLING_PAGE_HREF } from '@/lib/billing/planUpgrade';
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
    /** The cheapest public plan with the chat (from billing_plans), or null: then the line names no plan. */
    required_plan?: { code: string; name_ru: string; name_ky: string; name_en: string } | null;
    /**
     * «Запись через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md): connected = WhatsApp is set up in Kezek (otherwise
     * «WhatsApp ещё не подключён»); in_plan = the tariff has the client chat; url = the salon's wa.me link. null = unread.
     */
    whatsapp?: { connected: boolean; enabled: boolean; in_plan: boolean; available: boolean; url: string | null } | null;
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

    async function save(next: boolean, channel: 'site' | 'whatsapp' = 'site') {
        if (!settings) return;
        const previous = settings;
        setSettings(channel === 'site' ? { ...settings, enabled: next }
            : { ...settings, whatsapp: settings.whatsapp ? { ...settings.whatsapp, enabled: next } : settings.whatsapp });
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/client-assistant', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(channel === 'site' ? { enabled: next } : { whatsapp_enabled: next }),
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
            resets = new Intl.DateTimeFormat(financeIntlLocale(locale as 'ru' | 'ky' | 'en'), { day: 'numeric', month: 'long', timeZone: BILLING_TIME_ZONE }).format(new Date(settings.resets_at));
        } catch {
            resets = '';
        }
    }
    const reason = settings?.exhausted_reason;
    const reasonText = reason === 'not_in_plan' ? t('clientChat.settings.notInPlan')
        : reason === 'quota' ? t('clientChat.settings.quota')
            : reason === 'cost_cap' ? fill(t('clientChat.settings.costCap'), { date: resets }) : null;
    // Not in the plan: the plan that has it comes from the catalog, never from the copy.
    const requiredPlan = reason === 'not_in_plan' && settings?.required_plan ? planDisplayName(settings.required_plan, locale) : '';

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
                    {reasonText ? (
                        <p className="type-caption mt-2 text-[var(--text-secondary)]" data-testid="client-assistant-reason">
                            {reasonText}
                            {requiredPlan ? ` ${fill(t('clientChat.settings.availableFrom'), { plan: requiredPlan })}` : ''}
                            {reason === 'not_in_plan' ? (
                                <>
                                    {' '}
                                    <Link href={BILLING_PAGE_HREF} className="text-[var(--accent-primary)] underline" data-testid="client-assistant-billing-link">
                                        {t('clientChat.settings.billingLink')}
                                    </Link>
                                </>
                            ) : null}
                        </p>
                    ) : null}
                    {!settings.deployment_enabled ? (
                        <p className="type-caption mt-2 text-[var(--text-muted)]" data-testid="client-assistant-deployment-off">{t('clientChat.settings.deploymentOff')}</p>
                    ) : null}
                    {settings.whatsapp ? <WhatsAppRow whatsapp={settings.whatsapp} saving={saving} onChange={(next) => void save(next, 'whatsapp')} /> : null}
                </>
            ) : null}
        </Card>
    );
}

/** «Запись через WhatsApp»: the toggle (owner), «WhatsApp ещё не подключён» until Kezek connects it, the clients' link. */
function WhatsAppRow({ whatsapp, saving, onChange }: {
    whatsapp: NonNullable<Settings['whatsapp']>;
    saving: boolean;
    onChange: (next: boolean) => void;
}) {
    const { t } = useLanguage();
    // Turning on needs the connection and the tariff; turning off always works.
    const blocked = !whatsapp.enabled && (!whatsapp.connected || !whatsapp.in_plan);
    return (
        <div className="mt-4 border-t border-[var(--border-subtle)] pt-3" data-testid="client-assistant-whatsapp">
            <label className="flex items-start gap-3">
                <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={whatsapp.enabled}
                    disabled={saving || blocked}
                    onChange={(event) => onChange(event.target.checked)}
                    data-testid="client-assistant-whatsapp-toggle"
                />
                <span>
                    <span className="type-label block text-[var(--text-primary)]">{t('clientChat.settings.whatsappToggle')}</span>
                    <span className="type-caption block text-[var(--text-secondary)]">{t('clientChat.settings.whatsappHint')}</span>
                </span>
            </label>
            {!whatsapp.connected ? (
                <p className="type-caption mt-2 text-[var(--text-muted)]" data-testid="client-assistant-whatsapp-not-connected">{t('clientChat.settings.whatsappNotConnected')}</p>
            ) : !whatsapp.in_plan ? (
                <p className="type-caption mt-2 text-[var(--text-secondary)]" data-testid="client-assistant-whatsapp-not-in-plan">{t('clientChat.settings.whatsappNotInPlan')}</p>
            ) : whatsapp.url ? (
                <p className="type-caption mt-2 text-[var(--text-secondary)]">
                    {t('clientChat.settings.whatsappLink')}:{' '}
                    <a href={whatsapp.url} target="_blank" rel="noopener noreferrer" className="break-all text-[var(--accent-primary)] underline" data-testid="client-assistant-whatsapp-link">
                        {whatsapp.url}
                    </a>
                </p>
            ) : null}
        </div>
    );
}
