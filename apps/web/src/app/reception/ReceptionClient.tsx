'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { ConnectScreen } from './ConnectScreen';
import { LockedScreen } from './LockedScreen';
import { OpenScreen } from './OpenScreen';
import type { Opened } from './PinDialog';
import { COMMAND_LIMIT_MS, deskPost, oneAtATime, onComeback, openDesk, plainFetch, type Why } from './deskApi';
import { POLL_MS } from './useDeskPoll';
import { usePersonalAccount } from './usePersonalAccount';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import type { DeskSession } from '@/lib/reception/screenTypes';
import { supabase } from '@/lib/supabaseClient';

const SESSION_MS = 5 * 60_000;
/** Who looks at the laptop again after a minute gets the people and the day as they are now. */
const COMEBACK_MS = 60_000;
export type DeskTarget = 'day' | 'new' | 'queue';
type Open = Opened & { target: DeskTarget };

/**
 * The shared laptop of the reception (docs/RECEPTION_DESK.md): connecting, the closed screen, the open one. The number of the open screen is only
 * here, in memory: a reload closes the desk.
 */
export function ReceptionClient() {
    const { t } = useLanguage();
    const [session, setSession] = useState<DeskSession | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [open, setOpen] = useState<Open | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const current = useRef<Open | null>(null);
    useEffect(() => { current.current = open; }, [open]);
    // Somebody's own account on a laptop that everybody uses is the one thing the desk is here to avoid: an open screen closes as well.
    const { account, check } = usePersonalAccount(useCallback(() => {
        if (current.current) openDesk(current.current.unlock, () => undefined).lock();
        setOpen(null);
    }, []));

    const [reads] = useState(() => oneAtATime(COMMAND_LIMIT_MS));
    const read = useRef({ at: 0, failed: false });
    const ask = useCallback(async (why: Why) => {
        const at = Date.now();
        const answer = await reads.ask((signal) => deskPost<DeskSession>((input, init) => plainFetch(input, { ...init, signal }), '/session'), why);
        if (!answer) return;
        read.current = { at: answer.ok ? at : read.current.at, failed: !answer.ok };
        if (answer.ok) {
            setSession(answer.data);
            setFailure(null);
            if (answer.data.status !== 'ready') setOpen(null);
        } else setFailure(answer.message ?? '');
    }, [reads]);
    const load = useCallback(() => ask('now'), [ask]);
    useEffect(() => {
        if (account !== 'none') return undefined;
        const due = (age: number) => read.current.failed || Date.now() - read.current.at >= age;
        const first = setTimeout(() => void ask('now'), 0);
        // A failed one is asked again every 20 seconds, and at once when the computer is back.
        const timer = setInterval(() => { if (due(SESSION_MS)) void ask('tick'); }, POLL_MS);
        const forget = onComeback(() => { if (due(COMEBACK_MS)) void ask('wake'); });
        return () => { clearTimeout(first); clearInterval(timer); forget(); };
    }, [account, ask]);

    const closed = useCallback((code: string | null) => {
        setOpen(null);
        setNotice(code === 'desk_locked' ? t('reception.lockedByTime') : null);
        void load();
    }, [load, t]);

    if (account === 'none' && open && session?.status === 'ready') {
        return <OpenScreen key={open.unlock} unlock={open.unlock} name={open.name} missed={open.missed} target={open.target} desk={session} onClosed={closed} />;
    }
    if (account === 'none' && session?.status === 'ready') {
        return <LockedScreen desk={session} failure={failure} notice={notice} reload={load} onOpen={(next) => { setNotice(null); setOpen(next); }} />;
    }
    return (
        <div className="mx-auto w-full max-w-xl space-y-6 px-4 py-6" data-testid="reception">
            <div className="flex items-center justify-between gap-3">
                <h1 className="type-page-title text-[var(--text-primary)]">{t('reception.title')}</h1>
                <LanguageSwitcher />
            </div>
            {account === 'open' ? <SignOutFirst /> : account === 'unknown' ? (
                <div className="space-y-4" data-testid="reception-auth-unknown">
                    <AlertBanner variant="danger" message={t('reception.authUnknown')} />
                    <Button type="button" onClick={check}>{t('reception.retry')}</Button>
                </div>
            ) : account === null || (!session && failure === null) ? <p role="status" className="text-[15px] text-[var(--text-secondary)]">{t('reception.loading')}</p>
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
