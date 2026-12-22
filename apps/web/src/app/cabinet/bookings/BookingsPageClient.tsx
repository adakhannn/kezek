'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

/** «Мои записи» without a session: one invitation to sign in (client design §4.6, solid primary). */
export default function BookingsPageClient() {
    const { t } = useLanguage();

    return (
        <EmptyState
            icon={
                <svg aria-hidden="true" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
            }
            title={t('cabinet.bookings.auth.title', 'Войдите, чтобы посмотреть записи')}
            description={t('cabinet.bookings.auth.desc', 'Авторизуйтесь, чтобы увидеть свои бронирования')}
            action={
                <Link href="/auth/sign-in" className={buttonStyles({ variant: 'primary', size: 'lg' })}>
                    {t('cabinet.bookings.auth.button', 'Войти')}
                </Link>
            }
        />
    );
}
