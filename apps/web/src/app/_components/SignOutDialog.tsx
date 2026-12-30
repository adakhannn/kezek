'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { useLanguage } from './i18n/LanguageProvider';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { logError } from '@/lib/log';
import { SIGN_OUT_PAGE } from '@/lib/viewerMemory';

const SIGN_OUT_REQUEST = 'kezek:sign-out-request';

/** Every «Выйти» asks through here; the dialog lives in the header, so the menu it was in can close. */
export function requestSignOut() {
    window.dispatchEvent(new Event(SIGN_OUT_REQUEST));
}

function signOutNow() {
    // Not awaited: the page of signing out finishes the job on the server and clears the cookies.
    import('@/lib/supabaseClient').then(({ supabase }) => supabase.auth.signOut()).catch((err) => logError('SignOutDialog', 'Error signing out', err));
    try {
        const keys = Object.keys(localStorage).filter((key) => key.startsWith('sb-') || key.includes('supabase') || key.includes('auth'));
        keys.forEach((key) => localStorage.removeItem(key));
        sessionStorage.clear();
    } catch {
        // Storage can be unavailable in privacy mode.
    }
    window.location.href = SIGN_OUT_PAGE;
}

/** «Выйти из аккаунта?»: one mistaken tap no longer ends the session, as in the app. */
export function SignOutDialog() {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [leaving, setLeaving] = useState(false);

    useEffect(() => {
        const onRequest = () => setOpen(true);
        window.addEventListener(SIGN_OUT_REQUEST, onRequest);
        return () => window.removeEventListener(SIGN_OUT_REQUEST, onRequest);
    }, []);

    if (!open) return null;
    return createPortal(
        <ConfirmDialog
            open
            onClose={() => setOpen(false)}
            onConfirm={() => {
                setLeaving(true);
                signOutNow();
            }}
            title={t('header.signOutConfirm.title', 'Выйти из аккаунта?')}
            message={t('header.signOutConfirm.message')}
            confirmLabel={t('header.signOut', 'Выйти')}
            cancelLabel={t('common.cancel', 'Отмена')}
            isLoading={leaving}
        />,
        document.body,
    );
}
