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
import Link from 'next/link';

import { getServerLocale, getT, type I18nKey } from '../_components/i18n/server';

import { TopFilters } from './TopFilters';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { Card } from '@/components/ui/Card';
import { logError } from '@/lib/log';
import { rankingPeriodText, reviewCountText } from '@/lib/rankings/rankingText';
import { readRankingPeriods, readRankingTop, type RankingPeriodsView } from '@/lib/rankings/rankingsReadService';
import { generateAlternates } from '@/lib/seo';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';

type SearchParams = { city?: string; specialty?: string; period?: string; start?: string };

export async function generateMetadata(): Promise<Metadata> {
    const t = getT(await getServerLocale());
    return {
        title: t('ratings.top.title', 'Лучшие мастера'),
        description: t('ratings.top.subtitle', 'Рейтинг по отзывам клиентов Kezek за месяц и за год.'),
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
    const admin = getServiceClient();

    const periods = await readRankingPeriods(admin);
    if (!periods.ok) {
        logError('TopMastersPage', 'Failed to load ranking periods', periods.message);
        return <LoadFailedNotice page />;
    }
    const period = choosePeriod(periods.data, params.period, params.start);
    const city: RankingCity = isRankingCity(params.city) ? params.city : 'osh';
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
        <main className="mx-auto max-w-4xl space-y-6 px-4 py-8" data-testid="top-masters-page">
            <header className="space-y-2">
                <h1 className="type-page-title text-[var(--text-primary)]">{t('ratings.top.title', 'Лучшие мастера')}</h1>
                <p className="type-body text-[var(--text-secondary)]">{t('ratings.top.subtitle', 'Рейтинг по отзывам клиентов Kezek за месяц и за год.')}</p>
            </header>

            <TopFilters
                city={city}
                specialty={specialty}
                period={period ? { period_kind: period.period_kind, period_start: period.period_start } : null}
                periods={periods.data.periods.map((item) => ({ period_kind: item.period_kind, period_start: item.period_start }))}
            />

            {!period || !top ? (
                <Card variant="elevated" padding="lg">
                    <p className="type-body text-[var(--text-secondary)]" data-testid="top-no-periods">{t('ratings.top.noPeriods', 'Итоги ещё не подводились.')}</p>
                </Card>
            ) : top.data.status !== 'published' ? (
                <Card variant="elevated" padding="lg">
                    <p className="type-body text-[var(--text-secondary)]" data-testid="top-not-published">
                        {top.data.status === 'not_ready'
                            ? t('ratings.top.notReady', 'Итоги этого периода ещё не подведены')
                            : t('ratings.top.fewParticipants', 'Рейтинг появится, когда наберётся больше мастеров')}
                    </p>
                </Card>
            ) : (
                <section className="space-y-3">
                    <h2 className="type-section-title text-[var(--text-primary)]">
                        {tr(`ratings.specialty.${specialty}`, specialty)} · {tr(`ratings.city.${city}`, city)} · {rankingPeriodText(period.period_kind, period.period_start, locale, tr)}
                    </h2>
                    <ol className="space-y-3" data-testid="top-list">
                        {top.data.items.map((item) => {
                            const bookingHref = `/b/${encodeURIComponent(item.business.slug)}/booking?${new URLSearchParams({
                                ...(item.branch_id ? { branch: item.branch_id } : {}),
                                staff: item.staff_id,
                            }).toString()}`;
                            return (
                                <li key={item.staff_id}>
                                    <Card variant="elevated" className="flex items-center gap-4 p-4" data-testid="top-item">
                                        <span className="w-8 shrink-0 text-center text-2xl font-bold text-[var(--accent-primary)]">{item.place}</span>
                                        {item.avatar_url ? (
                                            // eslint-disable-next-line @next/next/no-img-element -- the master's photo from public storage
                                            <img src={displayAvatarUrl(item.avatar_url)} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" loading="lazy" />
                                        ) : (
                                            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--surface-emphasis)] font-semibold text-[var(--text-muted)]">
                                                {item.full_name.trim().charAt(0).toUpperCase() || 'K'}
                                            </div>
                                        )}
                                        <div className="min-w-0 flex-1">
                                            <p className="type-label truncate text-[var(--text-primary)]">{item.full_name}</p>
                                            <Link href={`/b/${encodeURIComponent(item.business.slug)}`} className="type-caption truncate text-[var(--text-secondary)] hover:underline">
                                                {item.business.name}
                                            </Link>
                                            <p className="type-caption text-[var(--text-secondary)]">
                                                <span className="font-semibold text-amber-700 dark:text-amber-300">{item.score.toFixed(1)} ★</span>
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
                                            className="shrink-0 rounded-xl bg-[var(--accent-primary)] px-3 py-2 text-sm font-medium text-[var(--text-inverse)] hover:opacity-90"
                                        >
                                            {t('ratings.top.book', 'Записаться')}
                                        </Link>
                                    </Card>
                                </li>
                            );
                        })}
                    </ol>
                </section>
            )}

            <p className="type-caption text-[var(--text-muted)]">{t('ratings.top.howItWorks', 'Как считается рейтинг.')}</p>
        </main>
    );
}
