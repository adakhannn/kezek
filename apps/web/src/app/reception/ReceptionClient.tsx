'use client';

import { useCallback, useEffect, useState } from 'react';

import { ConnectScreen } from './ConnectScreen';
import { LockedScreen } from './LockedScreen';
import { OpenScreen } from './OpenScreen';
import { deskPost, plainFetch } from './deskApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import type { DeskSession } from '@/lib/reception/screenTypes';
import { supabase } from '@/lib/supabaseClient';

const SESSION_MS = 5 * 60_000;
export type DeskTarget = 'day' | 'new' | 'queue';
type Open = { unlock: string; name: string | null; target: DeskTarget };

/**
 * The shared laptop of the reception (docs/RECEPTION_DESK.md): connecting, the closed screen, the open one. The number of the open screen is only
 * here, in memory: a reload closes the desk.
 */
export function ReceptionClient() {
    const { t } = useLanguage();
    const [signedIn, setSignedIn] = useState<boolean | null>(null);
    const [session, setSession] = useState<DeskSession | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [open, setOpen] = useState<Open | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const load = useCallback(async () => {
        const answer = await deskPost<DeskSession>(plainFetch, '/session');
        if (answer.ok) {
            setSession(answer.data);
            setFailure(null);
            if (answer.data.status !== 'ready') setOpen(null);
        } else setFailure(answer.message ?? '');
    }, []);
    useEffect(() => {
        // Somebody's own account on a laptop that everybody uses is the one thing the desk is here to avoid.
        supabase.auth.getSession().then(({ data }) => setSignedIn(Boolean(data.session))).catch(() => setSignedIn(false));
    }, []);
    useEffect(() => {
        if (signedIn !== false) return undefined;
        const first = setTimeout(() => void load(), 0);
        const timer = setInterval(() => void load(), SESSION_MS);
        return () => { clearTimeout(first); clearInterval(timer); };
    }, [signedIn, load]);

    const closed = useCallback((code: string | null) => {
        setOpen(null);
        setNotice(code === 'desk_locked' ? t('reception.lockedByTime') : null);
        void load();
    }, [load, t]);

    if (open && session?.status === 'ready') {
        return <OpenScreen key={open.unlock} unlock={open.unlock} name={open.name} target={open.target} desk={session} onClosed={closed} />;
    }
    if (signedIn === false && session?.status === 'ready') {
        return <LockedScreen desk={session} notice={notice} reload={load} onOpen={(next) => { setNotice(null); setOpen(next); }} />;
    }
    return (
        <div className="mx-auto w-full max-w-xl space-y-6 px-4 py-6" data-testid="reception">
            <div className="flex items-center justify-between gap-3">
                <h1 className="type-page-title text-[var(--text-primary)]">{t('reception.title')}</h1>
                <LanguageSwitcher />
            </div>
            {signedIn ? <SignOutFirst /> : signedIn === null || (!session && failure === null) ? <p role="status" className="text-[15px] text-[var(--text-secondary)]">{t('reception.loading')}</p>
                : !session ? (
                    <>
                        <AlertBanner variant="danger" message={failure || t('reception.noConnection')} />
                        <Button type="button" onClick={() => void load()}>{t('reception.retry')}</Button>
                    </>
                ) : session.status === 'blocked' || session.status === 'off' ? (
                    <div data-testid={`reception-${session.status}`}><AlertBanner variant="warning" message={t(`reception.${session.status}`).replace('{name}', () => session.device_name)} /></div>
                ) : (
                    <>
                        {session.status === 'disconnected' ? <AlertBanner variant="warning" message={t(`reception.gone.${session.reason}`)} /> : null}
                        <ConnectScreen onConnected={load} />
                    </>
                )}
        </div>
    );
}

function SignOutFirst() {
    const { t } = useLanguage();
    const [busy, setBusy] = useState(false);
    return (
        <div className="space-y-4" data-testid="reception-signed-in">
            <AlertBanner variant="warning" message={t('reception.signedIn')} />
            <Button
                type="button"
                size="lg"
                isLoading={busy}
                onClick={async () => {
                    setBusy(true);
                    // This browser only: the person stays signed in on their phone.
                    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
                    window.location.reload();
                }}
            >
                {t('reception.signOut')}
            </Button>
        </div>
    );
}
