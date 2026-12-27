'use client';


import { AuthShell } from '../_components/AuthShell';

import { BusinessEntryLinks } from '@/app/_components/BusinessEntryLinks';
import { GoogleIcon, WhatsAppIcon, YandexIcon } from '@/components/auth/AuthBrandIcons';
import { TelegramBotLogin } from '@/components/auth/TelegramBotLogin';
import { TelegramLoginWidget } from '@/components/auth/TelegramLoginWidget';
import { authMethodClass } from '@/components/auth/authMethodStyles';
import { AlertBanner } from '@/components/ui/AlertBanner';
import Link from '@/components/ui/IntentLink';

type SignInPageViewProps = {
    t: (key: string, fallback?: string) => string;
    sending: boolean;
    error: string | null;
    redirectParam: string;
    signInWithGoogle: () => Promise<void>;
    signInWithYandex: () => Promise<void>;
    handleTelegramError: (err: string) => void;
    whatsAppSignInEnabled: boolean;
    /** The page stands in the window of Instagram or another app: its name, '' when unknown (lib/inAppBrowser). */
    insideApp?: string | null;
};

const LEGAL_LINK =
    'rounded-sm font-medium text-[var(--text-primary)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** «Продолжая, вы соглашаетесь с {terms} и {privacy}.» with both placeholders as links. */
function LegalCaption({ t }: { t: SignInPageViewProps['t'] }) {
    const sentence = t('auth.signIn.legal', 'Продолжая, вы соглашаетесь с {terms} и {privacy}.');
    const links: Record<string, { href: string; label: string }> = {
        terms: { href: '/terms', label: t('auth.signIn.terms', 'условиями') },
        privacy: { href: '/privacy', label: t('auth.signIn.privacy', 'политикой конфиденциальности') },
    };
    return (
        <p className="kz-type-caption text-center text-[var(--text-muted)]" data-testid="sign-in-legal">
            {sentence.split(/(\{terms\}|\{privacy\})/).map((part, index) => {
                const link = links[part.slice(1, -1)];
                return link ? (
                    <Link key={index} href={link.href} className={LEGAL_LINK}>
                        {link.label}
                    </Link>
                ) : (
                    part
                );
            })}
        </p>
    );
}

/** «Вход в Kelchi» (client design §4.8): one column, outline methods with brand icons, the legal line. */
export function SignInPageView({
    t,
    sending,
    error,
    redirectParam,
    signInWithGoogle,
    signInWithYandex,
    handleTelegramError,
    whatsAppSignInEnabled,
    insideApp = null,
}: SignInPageViewProps) {
    const redirectTo = redirectParam || '/';

    return (
        <AuthShell
            testId="sign-in"
            title={t('auth.signIn.title', 'Вход в Kelchi')}
            lead={t('auth.signIn.lead', 'Без пароля — через аккаунт, который у вас уже есть.')}
            footer={(
                <div className="space-y-6">
                    <LegalCaption t={t} />
                    {/* Not for who came from one of the two applications: they sign in to go back to it. */}
                    {redirectTo.startsWith('/business/') ? null : (
                        <section className="border-t border-[var(--border-subtle)] pt-4" data-testid="sign-in-for-business">
                            <h2 className="kz-type-caption px-3 pb-1 font-semibold text-[var(--text-secondary)]">
                                {t('cabinet.forBusiness.title', 'Для бизнеса')}
                            </h2>
                            <BusinessEntryLinks />
                        </section>
                    )}
                </div>
            )}
        >
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}

            {insideApp === null ? (
                <button type="button" onClick={signInWithGoogle} disabled={sending} className={authMethodClass}>
                    <GoogleIcon />
                    {t('auth.signIn.google', 'Продолжить с Google')}
                </button>
            ) : (
                <AlertBanner
                    variant="info"
                    title={insideApp ? t('auth.signIn.inApp.title').replace('{app}', insideApp) : t('auth.signIn.inApp.other')}
                    message={t('auth.signIn.inApp.text')}
                />
            )}

            {process.env.NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED === 'true' ? (
                <TelegramBotLogin redirectTo={redirectTo} />
            ) : (
                <div className="flex min-h-[52px] w-full items-center justify-center">
                    <TelegramLoginWidget redirectTo={redirectTo} onError={handleTelegramError} size="large" />
                </div>
            )}

            {whatsAppSignInEnabled ? (
                <Link href={`/auth/whatsapp?redirect=${encodeURIComponent(redirectTo)}`} className={authMethodClass}>
                    <WhatsAppIcon />
                    {t('auth.signIn.whatsapp', 'Продолжить с WhatsApp')}
                </Link>
            ) : null}

            <button type="button" onClick={signInWithYandex} disabled={sending} className={authMethodClass}>
                <YandexIcon />
                {t('auth.signIn.yandex', 'Продолжить с Яндекс')}
            </button>
        </AuthShell>
    );
}
