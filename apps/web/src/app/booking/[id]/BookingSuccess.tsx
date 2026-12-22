'use client';

import { usePathname, useRouter } from 'next/navigation';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { whenLine, type FlowLocale } from '@/app/b/[slug]/flow/bookingFormat';
import { buttonStyles } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { StatusChip } from '@/components/ui/StatusChip';
import { SuccessCheck } from '@/components/ui/SuccessCheck';
import { formatDateInTz, getBusinessTimezone } from '@/lib/time';
import { transliterate } from '@/lib/transliterate';

type BookingSuccessProps = {
    startAt: Date;
    endAt: Date | null;
    status: string;
    salonName: string | null;
    masterName: string;
    timeZone: string | null;
    /** Booked without an account: no «Открыть запись» (this page is all there is), «Сохраните запись» follows instead. */
    guest?: boolean;
};

/**
 * «Вы записаны» (direction C §5.5: display title, the visit in `time`, salon · master in `caption`): shown once on the booking page right after the booking flow
 * created the booking (`?created=1`). «Открыть запись» drops the flag and leaves the plain details.
 */
export function BookingSuccess({ startAt, endAt, status, salonName, masterName, timeZone, guest = false }: BookingSuccessProps) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const pathname = usePathname();
    const tz = getBusinessTimezone(timeZone);
    const flowLocale: FlowLocale = locale === 'ky' || locale === 'en' ? locale : 'ru';
    const when = whenLine(formatDateInTz(startAt, tz), startAt.toISOString(), endAt ? endAt.toISOString() : null, tz, flowLocale);
    const master = locale === 'en' ? transliterate(masterName) : masterName;
    const who = [salonName?.trim() || null, master && master !== '—' ? master : null].filter(Boolean).join(' · ');
    const statusKey = status === 'no_show' ? 'noShow' : status;

    return (
        <section className="flex flex-col items-center gap-3 py-2 text-center" aria-labelledby="booking-success-title" data-testid="booking-success">
            <SuccessCheck />
            <h1
                id="booking-success-title"
                // The title fades in at ~200 ms of the 420 ms ring (§3 `success`); reduced motion collapses both.
                style={{ animationDelay: 'calc(var(--motion-success) * 0.48)' }}
                className="kz-fade-in kz-type-display text-[var(--text-primary)]"
            >
                {t('booking.success.title', 'Вы записаны')}
            </h1>
            <p className="kz-type-time text-[var(--text-primary)]" data-testid="booking-success-when">{when}</p>
            {who ? <p className="kz-type-caption text-[var(--text-secondary)]" data-testid="booking-success-who">{who}</p> : null}
            <StatusChip status={status} label={t(`booking.status.${statusKey}`, status)} />
            {status === 'hold' ? (
                <p className="kz-type-caption max-w-sm text-[var(--text-secondary)]">
                    {guest ? t('booking.success.pendingGuest') : t('booking.success.pending', 'Ждём подтверждения записи — мы сообщим.')}
                </p>
            ) : null}
            {guest ? null : (
                <div className="mt-2 flex w-full max-w-sm flex-col gap-2">
                    <button
                        type="button"
                        className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}
                        onClick={() => router.replace(pathname, { scroll: true })}
                        data-testid="booking-success-open"
                    >
                        {t('booking.success.open', 'Открыть запись')}
                    </button>
                    <Link href="/" className={buttonStyles({ variant: 'ghost', size: 'lg', fullWidth: true })}>
                        {t('booking.success.home', 'На главную')}
                    </Link>
                </div>
            )}
        </section>
    );
}
