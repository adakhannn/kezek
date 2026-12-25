'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { ConnectScreen } from './ConnectScreen';
import { Tablet } from './Tablet';
import { COMMAND_LIMIT_MS, deskPost, oneAtATime, onComeback, openScreen, plainFetch, type Why } from './deskApi';
import { POLL_MS } from './useDeskPoll';
import { usePersonalAccount } from './usePersonalAccount';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import type { DoorOpening } from '@/lib/reception/doorTypes';
import type { DeskSession } from '@/lib/reception/screenTypes';
import { supabase } from '@/lib/supabaseClient';

const SESSION_MS = 5 * 60_000;
/** Who looks at the tablet again after a minute gets its state as it is now. */
const COMEBACK_MS = 60_000;

/** The shared tablet of the reception (docs/RECEPTION_DESK.md): connecting it, then the QR and whatever a phone opens on it (Tablet.tsx). */
export function ReceptionClient({ build }: { build: string | null }) {
    const { t } = useLanguage();
    const [session, setSession] = useState<DeskSession | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const shown = useRef<DoorOpening | null>(null);
    // Somebody's own account on a tablet that everybody uses is the one thing the reception is here to avoid: what is open closes as well.
    const { account, check } = usePersonalAccount(useCallback(() => {
        if (shown.current) openScreen(shown.current.as, shown.current.id, () => undefined).lock();
        shown.current = null;
    }, []));

    const [reads] = useState(() => oneAtATime(COMMAND_LIMIT_MS));
    const read = useRef({ asked: 0, at: 0, failed: false });
    const ask = useCallback(async (why: Why) => {
        const at = Date.now();
        read.current.asked = at;
        const answer = await reads.ask((signal) => deskPost<DeskSession>((input, init) => plainFetch(input, { ...init, signal }), '/session'), why);
        if (!answer) return;
        read.current = { ...read.current, at: answer.ok ? at : read.current.at, failed: !answer.ok };
        if (answer.ok) {
            setSession(answer.data);
            setFailure(null);
        } else setFailure(answer.message ?? '');
    }, [reads]);
    const load = useCallback(() => ask('now'), [ask]);
    /** The door of the tablet was refused: the session says why. Not more often than it is read after a failure. */
    const recheck = useCallback(() => { if (Date.now() - read.current.asked >= POLL_MS) void ask('now'); }, [ask]);
    useEffect(() => {
        if (account !== 'none') return undefined;
        const due = (age: number) => read.current.failed || Date.now() - read.current.at >= age;
        const first = setTimeout(() => void ask('now'), 0);
        // A failed one is asked again every 20 seconds, and at once when the tablet is back.
        const timer = setInterval(() => { if (due(SESSION_MS)) void ask('tick'); }, POLL_MS);
        const forget = onComeback(() => { if (due(COMEBACK_MS)) void ask('wake'); });
        return () => { clearTimeout(first); clearInterval(timer); forget(); };
    }, [account, ask]);

    if (account === 'none' && session?.status === 'ready') {
        return <Tablet desk={session} failure={failure} build={build} recheck={recheck} onShown={(opened) => { shown.current = opened; }} />;
    }
    return (
        <div className="mx-auto w-full max-w-[40rem] space-y-6 px-4 py-6" data-testid="reception">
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
