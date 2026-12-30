'use client';

import { useEffect } from 'react';

import { FullScreenStatus } from '@/app/_components/FullScreenStatus';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

/** The person does not wait longer than this for the server and Supabase Auth. */
const PATIENCE_MS = 1_500;

/** What this browser holds of the person. The answers of the server may be late or lost, so this comes before every way out of the page. */
function forgetHere() {
    try {
        Object.keys(localStorage)
            .filter((key) => key.startsWith('sb-') || key.includes('supabase') || key.includes('auth'))
            .forEach((key) => localStorage.removeItem(key));
        sessionStorage.clear();
    } catch (error) {
        logWarn('SignOut', 'Storage clear error', error);
    }
    for (const cookie of document.cookie.split(';')) {
        document.cookie = `${cookie.split('=')[0].trim()}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
    }
}

export default function SignOutPage() {
    const { t } = useLanguage();

    useEffect(() => {
        let mounted = true;
        const leave = () => {
            if (!mounted) return;
            mounted = false;
            clearTimeout(patience);
            forgetHere();
            window.location.replace('/');
        };
        const patience = setTimeout(leave, PATIENCE_MS);
        // Either of them ends the session; one that cannot be reached keeps nobody here.
        void Promise.allSettled([fetch('/api/auth/sign-out', { method: 'POST' }), supabase.auth.signOut()]).then(leave);

        return () => {
            mounted = false;
            clearTimeout(patience);
        };
    }, []);

    return (
        <FullScreenStatus
            title={t('auth.signOut.title', 'Выходим из аккаунта…')}
            subtitle={t('auth.signOut.subtitle', 'Завершаем сеанс и очищаем данные')}
            message={t('auth.signOut.message', 'Это займёт не больше пары секунд. После выхода вы сможете снова войти с любого устройства.')}
            loading
        />
    );
}
