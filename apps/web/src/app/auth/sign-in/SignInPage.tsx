// apps/web/src/app/auth/sign-in/SignInPage.tsx
'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { SignInPageView } from './SignInPageView';
import { useExistingSessionRedirect } from './useExistingSessionRedirect';
import { useSignInRedirectDecision } from './useSignInRedirectDecision';
import { useSignInSubmitActions } from './useSignInSubmitActions';

import {useLanguage} from '@/app/_components/i18n/LanguageProvider';
import { getAuthReturnPath } from '@/lib/authReturnUrl';
import { getOAuthErrorMessage } from '@/lib/oauthErrorMessage';

/**
 * Off until Meta delivers (W-027): the business account there has no card, every message since 20 December 2026 was refused, and a person waited for a
 * code that does not come. A variable of its own: the older NEXT_PUBLIC_MOBILE_WHATSAPP_AUTH is «true» in production and belongs to the app too.
 */
const isWhatsAppWebSignInEnabled = (): boolean => process.env.NEXT_PUBLIC_WHATSAPP_SIGN_IN === 'true';

export default function SignInPage({ insideApp }: { insideApp: string | null }) {
    const sp = useSearchParams();
    const router = useRouter();

    const redirectParam = getAuthReturnPath(new URLSearchParams(sp.toString()));
    const {t} = useLanguage();
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(() =>
        getOAuthErrorMessage(sp.get('error'), t),
    );
    const whatsAppSignInEnabled = isWhatsAppWebSignInEnabled();

    const { decideAndGo } = useSignInRedirectDecision({ router });

    useExistingSessionRedirect({ redirectParam, decideAndGo, switchAccount: sp.get('switch') === '1' });

    const {
        handleTelegramError,
        signInWithGoogle,
        signInWithYandex,
    } = useSignInSubmitActions({
        redirectParam,
        setSending,
        setError,
    });

    return (
        <SignInPageView
            t={t}
            sending={sending}
            error={error}
            redirectParam={redirectParam}
            signInWithGoogle={signInWithGoogle}
            signInWithYandex={signInWithYandex}
            handleTelegramError={handleTelegramError}
            whatsAppSignInEnabled={whatsAppSignInEnabled}
            insideApp={insideApp}
        />
    );
}


