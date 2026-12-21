'use client';

import { SPECIALTY_SLUGS, type RankingCity, type RankingPeriodKind, type SpecialtySlug } from '@shared-client/rankings';
import { useRouter } from 'next/navigation';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Select } from '@/components/ui/Select';
import { rankingPeriodText } from '@/lib/rankings/rankingText';

type Period = { period_kind: RankingPeriodKind; period_start: string };

/** The /top filters: city (open cities only, audit P2), specialty and period; each change opens the matching URL. */
export function TopFilters({
    city,
    cities,
    specialty,
    period,
    periods,
}: {
    city: RankingCity;
    cities: readonly RankingCity[];
    specialty: SpecialtySlug;
    period: Period | null;
    periods: Period[];
}) {
    const { t, locale } = useLanguage();
    const router = useRouter();

    function open(next: { city?: string; specialty?: string; period?: string }) {
        const params = new URLSearchParams();
        params.set('city', next.city ?? city);
        params.set('specialty', next.specialty ?? specialty);
        const value = next.period ?? (period ? `${period.period_kind}:${period.period_start}` : '');
        if (value) {
            const [kind, start] = value.split(':');
            params.set('period', kind);
            params.set('start', start);
        }
        router.push(`/top?${params.toString()}`);
    }

    return (
        <div className={`grid gap-3 ${periods.length > 0 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`} data-testid="top-filters">
            <Select label={t('ratings.top.city', 'Город')} value={city} onChange={(event) => open({ city: event.target.value })} data-testid="top-city">
                {cities.map((value) => (
                    <option key={value} value={value}>{t(`ratings.city.${value}`, value)}</option>
                ))}
            </Select>
            <Select label={t('ratings.top.specialty', 'Специальность')} value={specialty} onChange={(event) => open({ specialty: event.target.value })} data-testid="top-specialty">
                {SPECIALTY_SLUGS.map((value) => (
                    <option key={value} value={value}>{t(`ratings.specialty.${value}`, value)}</option>
                ))}
            </Select>
            {/* No results yet: an empty, disabled «Период» box only looks broken; the notice below explains it. */}
            {periods.length > 0 ? (
                <Select
                    label={t('ratings.top.period', 'Период')}
                    value={period ? `${period.period_kind}:${period.period_start}` : ''}
                    onChange={(event) => open({ period: event.target.value })}
                    data-testid="top-period"
                >
                    {periods.map((item) => (
                        <option key={`${item.period_kind}:${item.period_start}`} value={`${item.period_kind}:${item.period_start}`}>
                            {t(`ratings.kind.${item.period_kind}`, item.period_kind)}: {rankingPeriodText(item.period_kind, item.period_start, locale, t)}
                        </option>
                    ))}
                </Select>
            ) : null}
        </div>
    );
}
