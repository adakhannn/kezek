import {
    isRankingCity,
    isRankingPeriodKind,
    isSpecialtySlug,
    isValidPeriodStart,
    type RankingCity,
    type RankingPeriodKind,
    type SpecialtySlug,
} from '@shared-client/rankings';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { FavoriteHeart } from '../_components/favorites/FavoriteHeart';
import { FavoritesRoot } from '../_components/favorites/FavoritesRoot';
import { getServerLocale, getT, type I18nKey } from '../_components/i18n/server';

import { TopFilters } from './TopFilters';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import Link from '@/components/ui/IntentLink';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { logError } from '@/lib/log';
import { rankingPeriodText, reviewCountText } from '@/lib/rankings/rankingText';
import { readOpenRankingCities } from '@/lib/rankings/rankingsOpen';
import { readRankingPeriods, readRankingTop, type RankingPeriodsView } from '@/lib/rankings/rankingsReadService';
import { generateAlternates } from '@/lib/seo';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';

type SearchParams = { city?: string; specialty?: string; period?: string; start?: string };

export async function generateMetadata(): Promise<Metadata> {
    const t = getT(await getServerLocale());
    return {
        title: t('ratings.top.title', 'Лучшие мастера'),
        description: t('ratings.top.subtitle', 'Рейтинг по отзывам клиентов Kelchi за месяц и за год.'),
        alternates: generateAlternates('/top'),
    };
}

/** The period shown: the one asked for when it was computed, else the latest month (or year) snapshot. */
function choosePeriod(view: RankingPeriodsView, kind: string | undefined, start: string | undefined) {
    const asked = isRankingPeriodKind(kind) && typeof start === 'string' && isValidPeriodStart(kind, start)
        ? view.periods.find((period) => period.period_kind === kind && period.period_start === start)
        : undefined;
    return asked ?? view.periods.find((period) => period.period_kind === 'month') ?? view.periods[0] ?? null;
}

/**
 * «Лучшие мастера» (docs/RATINGS_V2.md §3): the frozen top-10 of a city, specialty and month or year.
 * Only masters who agreed, in businesses that take part. Lower places are never shown.
 */
export default async function TopMastersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
    const params = await searchParams;
    const locale = await getServerLocale();
    const t = getT(locale);
    const tr = (key: string, fallback?: string) => t(key as I18nKey, fallback);
    // Audit P2: only cities with enough businesses with reviews have a public top; no open city, no page.
    const openCities = await readOpenRankingCities();
    if (openCities.length === 0) notFound();
    if (params.city !== undefined && !(isRankingCity(params.city) && openCities.includes(params.city))) notFound();
    const city: RankingCity = isRankingCity(params.city) ? params.city : openCities[0];

    const admin = getServiceClient();

    const periods = await readRankingPeriods(admin);
    if (!periods.ok) {
        logError('TopMastersPage', 'Failed to load ranking periods', periods.message);
        return <LoadFailedNotice page />;
    }
    const period = choosePeriod(periods.data, params.period, params.start);
    // Without an explicit specialty: the first one with a published top in the city, else hairdressers.
    const specialty: SpecialtySlug = isSpecialtySlug(params.specialty)
        ? params.specialty
        : period?.groups.find((group) => group.city === city && group.published)?.specialty ?? 'hair';

    const top = period
        ? await readRankingTop(admin, { kind: period.period_kind as RankingPeriodKind, start: period.period_start, city, specialty })
        : null;
    if (top && !top.ok) {
        logError('TopMastersPage', 'Failed to load the ranking', top.message);
        return <LoadFailedNotice page />;
    }

    return (
        <div className="mx-auto w-full max-w-[48rem] space-y-6 px-4 py-6 sm:py-8" data-testid="top-masters-page">
            <header className="space-y-2">
                <h1 className="kz-type-title text-[var(--text-primary)]">{t('ratings.top.title', 'Лучшие мастера')}</h1>
                <p className="kz-type-body text-[var(--text-secondary)]">{t('ratings.top.subtitle', 'Рейтинг по отзывам клиентов Kelchi за месяц и за год.')}</p>
            </header>

            <TopFilters
                city={city}
                cities={openCities}
                specialty={specialty}
                period={period ? { period_kind: period.period_kind, period_start: period.period_start } : null}
                periods={periods.data.periods.map((item) => ({ period_kind: item.period_kind, period_start: item.period_start }))}
            />

            {!period || !top ? (
                <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-5 text-center">
                    <p className="kz-type-body text-[var(--text-secondary)]" data-testid="top-no-periods">{t('ratings.top.noPeriods', 'Итоги ещё не подводились.')}</p>
                </div>
            ) : top.data.status !== 'published' ? (
                <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-5 text-center">
                    <p className="kz-type-body text-[var(--text-secondary)]" data-testid="top-not-published">
                        {top.data.status === 'not_ready'
                            ? t('ratings.top.notReady', 'Итоги этого периода ещё не подведены')
                            : t('ratings.top.fewParticipants', 'Рейтинг появится, когда наберётся больше мастеров')}
                    </p>
                </div>
            ) : (
                <section className="space-y-2">
                    <h2 className="kz-type-headline text-[var(--text-primary)]">
                        {tr(`ratings.specialty.${specialty}`, specialty)} · {tr(`ratings.city.${city}`, city)} · {rankingPeriodText(period.period_kind, period.period_start, locale, tr)}
                    </h2>
                    {/* Direction C §5.9 / M6: surface rows radius 12, 8 apart; place ink3, avatar 40, name, salon ink2,
                        «★ 4.9» ink + «· 21 отзыв» ink2 (the home rows' dot), outline «Записаться» → the salon page
                        on the master's branch with the master chosen. */}
                    <ol className="space-y-2" data-testid="top-list">
                        {top.data.items.map((item) => {
                            const bookingHref = `/b/${encodeURIComponent(item.business.slug)}?${new URLSearchParams({
                                ...(item.branch_id ? { branch: item.branch_id } : {}),
                                staff: item.staff_id,
                            }).toString()}`;
                            return (
                                <li key={item.staff_id} className="flex items-center gap-3 rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3" data-testid="top-item">
                                    <span className="kz-type-headline kz-tabular w-6 shrink-0 text-center text-[var(--text-muted)]">{item.place}</span>
                                    <PersonAvatar name={item.full_name} avatarUrl={item.avatar_url} size="md" />
                                    <div className="min-w-0 flex-1">
                                        <p className="kz-type-body-strong truncate text-[var(--text-primary)]">{item.full_name}</p>
                                        <Link href={`/b/${encodeURIComponent(item.business.slug)}`} className="kz-type-caption block truncate text-[var(--text-secondary)] hover:underline">
                                            {item.business.name}
                                        </Link>
                                        <p className="kz-type-caption text-[var(--text-secondary)]">
                                            <span className="kz-tabular font-medium text-[var(--text-primary)]">★ {item.score.toFixed(1)}</span>
                                            {' · '}
                                            {reviewCountText(item.reviews_count, locale, tr)}
                                            {item.returning_share !== null ? (
                                                <>
                                                    {' · '}
                                                    <span data-testid="top-returning">
                                                        {t('ratings.top.returning', '{percent}% клиентов возвращаются').replace('{percent}', String(Math.round(item.returning_share * 100)))}
                                                    </span>
                                                </>
                                            ) : null}
                                        </p>
                                    </div>
                                    <Link
                                        href={bookingHref}
                                        className={buttonStyles({ variant: 'outline', className: 'shrink-0' })}
                                    >
                                        {t('ratings.top.book', 'Записаться')}
                                    </Link>
                                    {/* The master's branch to favorites (favorites CONTRACT §5A), when the card has one. */}
                                    {item.branch_id ? <FavoriteHeart branchId={item.branch_id} name={item.business.name} testId="top-favorite" /> : null}
                                </li>
                            );
                        })}
                    </ol>
                </section>
            )}

            <p className="kz-type-caption text-[var(--text-muted)]">{t('ratings.top.howItWorks', 'Как считается: средняя оценка отзывов за период с поправкой на их число. От одного клиента засчитывается один отзыв мастеру за месяц, отзывы коллег мастера не учитываются. Итоги подводятся 1-го числа и больше не меняются.')}</p>
            <FavoritesRoot />
        </div>
    );
}
