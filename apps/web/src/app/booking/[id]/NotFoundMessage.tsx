'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

/**
 * A booking link that leads nowhere (a deleted booking, a typo, a booking of another account).
 * Same shape as the site's 404 page; no raw booking id — a client can do nothing with it.
 */
export default function NotFoundMessage() {
    const { t } = useLanguage();

    return (
        <section className="w-full py-10 text-center sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-8">
            <h1 className="type-page-title text-[var(--text-primary)]">
                {t('booking.notFound', 'Booking not found')}
            </h1>
            <p className="type-body mt-3 text-[var(--text-secondary)]">
                {t('booking.notFoundHint', 'The link may be out of date, or the booking was made from another account.')}
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                <Link href="/cabinet" className={buttonStyles({ variant: 'primary', size: 'lg' })}>
                    {t('booking.details.backToBookings', 'My bookings')}
                </Link>
                <Link href="/" className={buttonStyles({ variant: 'outline', size: 'lg' })}>
                    {t('booking.goHome', 'Go to home')}
                </Link>
            </div>
        </section>
    );
}
