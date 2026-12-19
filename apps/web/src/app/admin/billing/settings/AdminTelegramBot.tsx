'use client';

import { useEffect, useState } from 'react';

import { AdminFormSection } from '../../_components/AdminFormSection';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { billingRequest, billingSend, type BillingApiResult } from '@/lib/billing/billingClient';

type Status = { connected: boolean; current_host: string | null; expected_host: string; pending: number; last_error: string | null };

const URL = '/admin/api/telegram/webhook';

/** Super admin: is the bot connected to this site, and the button that connects it (after a change of the address). */
export function AdminTelegramBot() {
    const { t } = useLanguage();
    const [status, setStatus] = useState<Status | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);

    const apply = (result: BillingApiResult<Status>) => {
        setFailed(!result.ok);
        if (result.ok) setStatus(result.data);
    };
    useEffect(() => {
        let active = true;
        void billingRequest<Status>(URL).then(result => { if (active) apply(result); });
        return () => { active = false; };
    }, []);

    async function connect() {
        setBusy(true);
        apply(await billingSend<Status>(URL, undefined));
        setBusy(false);
    }

    return (
        <AdminFormSection title={t('adminBilling.bot.title')} description={t('adminBilling.bot.hint')}>
            <div className="space-y-3" data-testid="admin-telegram-bot">
                {failed ? <AlertBanner variant="danger" message={t('adminBilling.bot.failed')} /> : null}
                {status ? (
                    <AlertBanner
                        variant={status.connected ? 'success' : 'warning'}
                        message={(status.connected ? t('adminBilling.bot.connected') : status.current_host ? t('adminBilling.bot.other') : t('adminBilling.bot.none'))
                            .replace('{host}', status.current_host ?? '').replace('{expected}', status.expected_host)}
                    />
                ) : null}
                {status?.last_error ? <p className="type-caption text-[var(--text-muted)]">{t('adminBilling.bot.lastError').replace('{error}', status.last_error)}</p> : null}
                <Button type="button" variant="secondary" isLoading={busy} onClick={() => void connect()}>
                    {t(status?.connected ? 'adminBilling.bot.reconnect' : 'adminBilling.bot.connect')}
                </Button>
            </div>
        </AdminFormSection>
    );
}
