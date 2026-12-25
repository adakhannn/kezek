'use client';

import { useCallback, useEffect, useState } from 'react';

import { COMMAND_LIMIT_MS, deskPost, oneAtATime, plainFetch } from './deskApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';

const ASK_MS = 4_000;

/** A new tablet: a code for the owner to type on their phone, and the wait for the owner's consent. Nobody signs in here. */
export function ConnectScreen({ onConnected }: { onConnected: () => Promise<void> }) {
    const { t } = useLanguage();
    const [code, setCode] = useState<string | null>(null);
    const [expired, setExpired] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function start() {
        setBusy(true);
        setError(null);
        const answer = await deskPost<{ code: string }>(plainFetch, '/pair');
        setBusy(false);
        if (!answer.ok) return setError(answer.message ?? t('reception.noConnection'));
        setExpired(false);
        setCode(answer.data.code);
    }
    const [claims] = useState(() => oneAtATime(COMMAND_LIMIT_MS));
    const ask = useCallback(async () => {
        const answer = await claims.ask((signal) => deskPost<{ status: 'waiting' | 'connected' | 'expired' }>((input, init) => plainFetch(input, { ...init, signal }), '/pair/claim'), 'tick');
        if (!answer) return;
        // The code stays: the next question brings the answer, also to a consent that has been given meanwhile.
        setError(answer.ok ? null : answer.message ?? t('reception.noConnection'));
        if (!answer.ok) return;
        if (answer.data.status === 'connected') await onConnected();
        if (answer.data.status === 'expired') { setCode(null); setExpired(true); }
    }, [claims, onConnected, t]);
    useEffect(() => {
        if (!code) return undefined;
        const timer = setInterval(() => { if (document.visibilityState === 'visible') void ask(); }, ASK_MS);
        return () => clearInterval(timer);
    }, [code, ask]);

    return (
        <section className="space-y-4" data-testid="reception-connect">
            <p className="text-[15px] text-[var(--text-primary)]">{t('reception.connect.what')}</p>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {expired ? <AlertBanner variant="warning" message={t('reception.connect.expired')} /> : null}
            {code ? (
                <div className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)] p-6">
                    <p className="text-center font-mono text-4xl font-semibold tracking-widest text-[var(--text-primary)]" data-testid="reception-code">{code.slice(0, 4)} {code.slice(4)}</p>
                    <ol className="list-decimal space-y-2 pl-5 text-[15px] text-[var(--text-primary)]">
                        <li>{t('reception.connect.step1')}</li>
                        <li>{t('reception.connect.step2')}</li>
                        <li>{t('reception.connect.step3')}</li>
                    </ol>
                    <p role="status" className="text-sm text-[var(--text-secondary)]">{t('reception.connect.waiting')}</p>
                </div>
            ) : <Button type="button" size="lg" isLoading={busy} onClick={() => void start()}>{t('reception.connect.start')}</Button>}
        </section>
    );
}
