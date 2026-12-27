'use client';

import { ChevronRight } from 'lucide-react';

import type { HomeVisit } from '@/app/_components/home/homeModel';
import { visitText } from '@/app/_components/home/visitText';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

type GuestVisit = Extract<HomeVisit, { kind: 'booking' }>;

/**
 * «Мои записи» without a session: the nearest booking made in this browser (lib/guestVisits), so that a guest finds the way back to it,
 * and one invitation to sign in (client design §4.6, solid primary).
 */
export default function BookingsPageClient({ visit = null, now }: { visit?: GuestVisit | null; now: string }) {
    const { t } = useLanguage();

    return (
        <div className="space-y-6">
            {visit ? <GuestVisitCard visit={visit} now={now} /> : null}
            <SignInInvitation t={t} />
        </div>
    );
}

function GuestVisitCard({ visit, now }: { visit: GuestVisit; now: string }) {
    const { t, locale } = useLanguage();
    const text = visitText(visit, new Date(now), t as (key: string) => string, locale);
    return (
        <section aria-labelledby="cabinet-guest-visit">
            <h2 id="cabinet-guest-visit" className="kz-type-caption mb-2 text-[var(--text-secondary)]">{t('cabinet.list.nextVisit', 'Следующий визит')}</h2>
            <Link
                href={`/booking/${encodeURIComponent(visit.id)}`}
                className="flex items-center gap-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 transition-colors hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                data-testid="cabinet-guest-visit"
            >
                <span className="min-w-0 flex-1 space-y-0.5 break-words">
                    <span className="kz-type-caption block text-[var(--text-secondary)]">{text.kind}</span>
                    <span className="kz-type-headline kz-tabular block text-[var(--text-primary)]">{text.when}</span>
                    {[text.where, text.address].filter(Boolean).map((line) => (
                        <span key={line} className="kz-type-body block text-[var(--text-secondary)]">{line}</span>
                    ))}
                </span>
                <ChevronRight aria-hidden="true" className="h-5 w-5 flex-none text-[var(--text-muted)]" strokeWidth={1.8} />
            </Link>
        </section>
    );
}

function SignInInvitation({ t }: { t: ReturnType<typeof useLanguage>['t'] }) {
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
