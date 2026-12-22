'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { InvitationOffer } from '@/lib/administrator/team';

const STORED = 'kezek.administratorInvitation';

/** Takes the token out of the address (history, screenshots) and keeps it for this tab: signing in comes back here. */
function takeToken(): string | null {
    const token = window.location.hash.slice(1);
    if (token) window.history.replaceState(window.history.state, '', window.location.pathname);
    try {
        if (token) window.sessionStorage.setItem(STORED, token);
        return token || window.sessionStorage.getItem(STORED);
    } catch {
        return token || null;
    }
}

function forgetToken() {
    try {
        window.sessionStorage.removeItem(STORED);
    } catch {
        // A browser that stores nothing has nothing to forget.
    }
}

type Answer<T> = { ok: true; data: T } | { ok: false; message: string | null };
async function ask<T>(path: 'preview' | 'accept', token: string): Promise<Answer<T>> {
    try {
        const response = await fetch(`/api/administrator/invitation/${path}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
        });
        const json = await response.json().catch(() => null) as { ok?: boolean; message?: string; data?: T } | null;
        return response.ok && json?.ok ? { ok: true, data: json.data as T } : { ok: false, message: json?.message ?? null };
    } catch {
        return { ok: false, message: null };
    }
}

/** What the link offers and the one button that accepts it. Nothing is given before the press; a second press answers the same. */
export function InviteClient({ signedIn }: { signedIn: boolean }) {
    const { t } = useLanguage();
    const [token, setToken] = useState<string | null | undefined>(undefined);
    const [offer, setOffer] = useState<InvitationOffer | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const started = useRef(false);

    const open = useCallback(async (value: string | null) => {
        setToken(value);
        if (!value || !signedIn) return;
        const answer = await ask<InvitationOffer>('preview', value);
        if (!answer.ok) setError(answer.message ?? t('administrator.failed'));
        else if (answer.data.accepted) {
            forgetToken();
            setDone(answer.data.business_name);
        } else setOffer(answer.data);
    }, [signedIn, t]);

    useEffect(() => {
        // Once per opened page; another account remounts it.
        if (started.current) return;
        started.current = true;
        void Promise.resolve(takeToken()).then(open);
    }, [open]);

    async function accept() {
        if (!token) return;
        setBusy(true);
        setError(null);
        const answer = await ask<{ business_name: string }>('accept', token);
        if (answer.ok) {
            forgetToken();
            setDone(answer.data.business_name);
        } else setError(answer.message ?? t('administrator.failed'));
        setBusy(false);
    }

    const text = 'text-[15px] text-[var(--text-primary)]';
    const note = 'text-sm text-[var(--text-secondary)]';

    function body() {
        if (done !== null) {
            return (
                <>
                    <p role="status" className={text}>{t('administrator.invite.done').replace('{business}', () => done)}</p>
                    <Link className={buttonStyles({ size: 'lg', fullWidth: true })} href="/administrator">{t('administrator.invite.open')}</Link>
                </>
            );
        }
        if (token === undefined) return null;
        if (token === null) return <p className={text}>{t('administrator.invite.missing')}</p>;
        if (!signedIn) {
            return (
                <>
                    <p className={text}>{t('administrator.invite.signIn')}</p>
                    <Link className={buttonStyles({ size: 'lg', fullWidth: true })} href={`/auth/sign-in?redirect=${encodeURIComponent('/administrator/invite')}`}>{t('administrator.invite.signInButton')}</Link>
                </>
            );
        }
        if (!offer || offer.accepted) return error ? null : <p role="status" className={text}>{t('administrator.invite.loading')}</p>;
        return (
            <>
                <p className={text}>{t('administrator.invite.offer').replace('{business}', () => offer.business_name)}</p>
                <p className={text}>{offer.all_branches ? t('administrator.invite.whereAll') : t('administrator.invite.where').replace('{branches}', () => offer.branches.join(', '))}</p>
                <p className={note}>{t('administrator.invite.can')}</p>
                <p className={note}>{t('administrator.closed')}</p>
                <Button type="button" size="lg" fullWidth isLoading={busy} onClick={() => void accept()}>{t('administrator.invite.accept')}</Button>
            </>
        );
    }

    return (
        <div className="mx-auto max-w-xl space-y-4" data-testid="administrator-invite">
            <PageHeader title={t('administrator.invite.title')} />
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {body()}
        </div>
    );
}
