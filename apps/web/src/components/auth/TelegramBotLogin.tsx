'use client';

import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { TelegramIcon } from './AuthBrandIcons';
import { authMethodClass } from './authMethodStyles';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Dialog } from '@/components/ui/Dialog';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { embeddingApp } from '@/lib/inAppBrowser';

type Attempt = { token: string; botDeepLink: string; code: string; expiresAt: string };
type LoginState = { status: string; account?: { id: number; name: string | null } | null };
type Translate = ReturnType<typeof useLanguage>['t'];

const SAVED_ATTEMPT = 'kezek_telegram_login';
/**
 * The attempt outlives the page: a phone may drop the page while its owner is in Telegram, and inside Instagram the page of
 * the bot takes its place. The token alone signs nobody in: the server also asks for the HttpOnly cookie of this browser.
 */
function savedAttempt(): Attempt | null {
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(SAVED_ATTEMPT) ?? 'null') as Attempt | null;
        return saved?.token && saved.botDeepLink?.startsWith('https://t.me/') && Date.parse(saved.expiresAt) > Date.now() ? saved : null;
    } catch { return null; }
}
function saveAttempt(attempt: Attempt | null) {
    try {
        if (attempt) window.sessionStorage.setItem(SAVED_ATTEMPT, JSON.stringify(attempt));
        else window.sessionStorage.removeItem(SAVED_ATTEMPT);
    } catch { /* no storage: the attempt lives as long as the page */ }
}
export function safeTelegramLoginRedirect(value: string, origin: string) {
    try {
        const url = new URL(value, origin);
        return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : '/';
    } catch { return '/'; }
}
async function requestLogin(body: object, t: Translate, signal?: AbortSignal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timeout = setTimeout(abort, 15000);
    try {
        const response = await fetch('/api/auth/telegram/web-login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), cache: 'no-store', signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.message || t('auth.botLogin.serverError', 'Не удалось связаться с сервером.'));
        return result.data;
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
}
export function TelegramBotLogin({ redirectTo = '/' }: { redirectTo?: string }) {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [attempt, setAttempt] = useState<Attempt | null>(null);
    const [state, setState] = useState<LoginState>({ status: 'pending' });
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    // Back from Telegram on a page that was loaded anew: go on with the same attempt.
    useEffect(() => {
        const saved = savedAttempt();
        if (saved) { setAttempt(saved); setOpen(true); }
    }, []);
    const buttonClass = buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true });
    async function start() {
        if (busyRef.current) return;
        busyRef.current = true; setBusy(true); setOpen(true); setError('');
        try {
            if (attempt) await requestLogin({ action: 'cancel', token: attempt.token }, t).catch(() => {});
            saveAttempt(null);
            setAttempt(null); setState({ status: 'pending' });
            const next = await requestLogin({ action: 'create' }, t);
            saveAttempt(next);
            if (alive.current) setAttempt(next);
        } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : t('auth.botLogin.error')); }
        finally { busyRef.current = false; if (alive.current) setBusy(false); }
    }
    function close() {
        if (busyRef.current) return;
        if (attempt) void requestLogin({ action: 'cancel', token: attempt.token }, t).catch(() => {});
        saveAttempt(null);
        setOpen(false); setAttempt(null); setError('');
    }
    useEffect(() => {
        if (!open || !attempt || state.status !== 'pending') return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        let failures = 0;
        async function poll() {
            if (controller.signal.aborted) return;
            if (Date.parse(attempt!.expiresAt) <= Date.now()) { setState({ status: 'expired' }); return; }
            if (document.hidden) { timer = setTimeout(poll, 3000); return; }
            try {
                const next = await requestLogin({ action: 'status', token: attempt!.token }, t, controller.signal);
                if (controller.signal.aborted) return;
                setState(next); setError(''); failures = 0;
                if (next.status !== 'pending' && next.status !== 'approved') saveAttempt(null);
                if (next.status !== 'pending') return;
            } catch {
                if (controller.signal.aborted) return;
                failures++; setError(t('auth.botLogin.retrying'));
            }
            timer = setTimeout(poll, Math.min(15000, 3000 * 2 ** failures));
        }
        timer = setTimeout(poll, 1500);
        return () => { controller.abort(); clearTimeout(timer); };
    }, [open, attempt, state.status, t]);
    async function finish(createAccount = false) {
        if (busyRef.current || !attempt || !state.account) return;
        busyRef.current = true; setBusy(true); setError('');
        try {
            // The server knows whose cabinet to open; the page the person came from goes with the question.
            const { status, redirect } = await requestLogin({ action: 'finish', token: attempt.token, telegramId: state.account.id, redirect: redirectTo, ...(createAccount ? { createAccount } : {}) }, t);
            if (status === 'new_account') {
                busyRef.current = false;
                if (alive.current) { setBusy(false); setState({ status: 'new_account', account: state.account }); }
                return;
            }
            saveAttempt(null);
            // The button stays busy until the next page opens: the attempt has been used, and a second press would be told that it is closed.
            if (alive.current) window.location.assign(safeTelegramLoginRedirect(redirect || redirectTo, window.location.origin));
        } catch (e) {
            busyRef.current = false;
            if (alive.current) { setBusy(false); setError(e instanceof Error ? e.message : t('auth.botLogin.error')); setState({ status: 'failed' }); }
        }
    }
    return <>
        <button type="button" className={authMethodClass} onClick={start} disabled={busy}><TelegramIcon />{t('auth.signIn.telegram', 'Продолжить с Telegram')}</button>
        {open && createPortal(<div className="fixed inset-0 z-[130]">
            <Dialog open onClose={close} title={t('auth.botLogin.title')} dismissible={!busy}>
                <div className="space-y-4">
                    {error && <p role="alert" className="text-sm text-[var(--status-danger)]">{error}</p>}
                    {busy && <p role="status">{t('auth.botLogin.loading')}</p>}
                    {attempt && state.status === 'pending' && <>
                        <p>{t('auth.botLogin.instructions')}</p>
                        <p className="text-center font-mono text-2xl">{attempt.code}</p>
                        <div className="mx-auto w-fit rounded-[var(--radius-card)] bg-white p-3"><QRCodeSVG value={attempt.botDeepLink} size={160} title={t('auth.botLogin.open')} /></div>
                        <a className={`${buttonClass} block`} href={attempt.botDeepLink} target={embeddingApp(navigator.userAgent) === null ? '_blank' : undefined} rel="noopener noreferrer">{t('auth.botLogin.open')}</a>
                        <p role="status" className="flex items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
                            <svg aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" viewBox="0 0 24 24" fill="none"><path d="M20 12a8 8 0 1 1-2.34-5.66" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg>
                            {t('auth.botLogin.waiting')}
                        </p>
                        <button type="button" className="min-h-11 w-full rounded-[var(--radius-control)] text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={close}>{t('auth.signIn.telegramCancel', 'Отмена')}</button>
                    </>}
                    {state.status === 'approved' && state.account && <>
                        <p>{t('auth.botLogin.account')}</p>
                        <p className="break-words font-semibold">{state.account.name || 'Telegram'} <span className="text-sm">(ID: {state.account.id})</span></p>
                        <button type="button" className={buttonClass} disabled={busy} onClick={() => void finish()}>{t('auth.botLogin.finish')}</button>
                    </>}
                    {state.status === 'new_account' && <div className="space-y-3" data-testid="telegram-first-time">
                        <h3 className="font-semibold">{t('auth.botLogin.first.title')}</h3>
                        <p className="text-sm text-[var(--text-secondary)]">{t('auth.botLogin.first.text')}</p>
                        <button type="button" className={buttonClass} disabled={busy} onClick={() => void finish(true)}>{t('auth.botLogin.first.create')}</button>
                        <button type="button" className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} disabled={busy} onClick={close}>{t('auth.botLogin.first.have')}</button>
                    </div>}
                    {['expired', 'cancelled', 'consumed'].includes(state.status) && <p role="status">{t('auth.botLogin.closed')}</p>}
                    {!busy && state.status !== 'new_account' && <button type="button" className="min-h-11 w-full rounded-[var(--radius-control)] text-sm font-medium text-[var(--accent-text)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={start}>{t('auth.botLogin.new')}</button>}
                </div>
            </Dialog>
        </div>, document.body)}
    </>;
}
