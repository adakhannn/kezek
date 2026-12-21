import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { RANKING_CITIES, SPECIALTY_SLUGS, type RankingCity, type SpecialtySlug } from '@shared-client/rankings';

import SegmentedTabs from '../../components/SegmentedTabs';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, tabular, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { cityName, rankingPeriodText, reviewCountText, specialtyName } from '../../lib/ratingText';
import type { RootStackParamList } from '../../navigation/types';
import { formatStaffName } from '../../utils/i18n';
import { BranchFavoriteButton } from '../favorites/FavoriteHeart';
import { rankingKeys, rankingsApi, returningPercent, type RankingItem, type RankingPeriod } from './rankingsApi';

type Navigation = NativeStackNavigationProp<RootStackParamList>;

const periodKey = (period: Pick<RankingPeriod, 'period_kind' | 'period_start'>) => `${period.period_kind}:${period.period_start}`;

/** The period shown, as the website's /top: the chosen one, else the latest month, else the latest year. */
export function choosePeriod(periods: RankingPeriod[], chosen: string | null): RankingPeriod | null {
    return periods.find((period) => periodKey(period) === chosen)
        ?? periods.find((period) => period.period_kind === 'month')
        ?? periods[0]
        ?? null;
}

/** The open cities in the order of RANKING_CITIES (audit P2). */
export function openRankingCities(open: readonly RankingCity[]): RankingCity[] {
    return RANKING_CITIES.filter((city) => open.includes(city));
}

/** Without a chosen specialty: the first one with a published top in the city, else hairdressers (as /top). */
export function chooseSpecialty(period: RankingPeriod | null, city: RankingCity, chosen: SpecialtySlug | null): SpecialtySlug {
    if (chosen) return chosen;
    return period?.groups.find((group) => group.city === city && group.published)?.specialty ?? 'hair';
}

/**
 * «Лучшие мастера» (docs/RATINGS_V2.md §3), the website's /top: the frozen top-10 of a city, a specialty
 * and a month or year. Only masters who agreed, in businesses that take part. «Записаться» (outline, one
 * per row — direction C §5.9) opens the salon page on the master's branch with the master filter.
 */
export default function TopMastersScreen() {
    const navigation = useNavigation<Navigation>();
    const { t } = useLanguage();
    const [chosenCity, setCity] = useState<RankingCity>('osh');
    const [chosenSpecialty, setChosenSpecialty] = useState<SpecialtySlug | null>(null);
    const [chosenPeriod, setChosenPeriod] = useState<string | null>(null);

    const periodsQuery = useQuery({ queryKey: rankingKeys.periods, queryFn: rankingsApi.periods });
    // Audit P2: only the cities whose top is open (10+ businesses with reviews), as the site's /top.
    const cities = openRankingCities(periodsQuery.data?.openCities ?? []);
    const city = cities.includes(chosenCity) ? chosenCity : cities[0] ?? chosenCity;
    const rankingsOpen = periodsQuery.data?.rankingsOpen === true && cities.length > 0;
    const period = rankingsOpen ? choosePeriod(periodsQuery.data?.periods ?? [], chosenPeriod) : null;
    const specialty = chooseSpecialty(period, city, chosenSpecialty);
    const topQuery = useQuery({
        queryKey: rankingKeys.top(period?.period_kind ?? '', period?.period_start ?? '', city, specialty),
        queryFn: () => rankingsApi.top({ kind: period!.period_kind, start: period!.period_start, city, specialty }),
        enabled: !!period,
    });

    const refresh = () => {
        void periodsQuery.refetch();
        if (period) void topQuery.refetch();
    };

    const book = (item: RankingItem) =>
        navigation.navigate('Business', {
            slug: item.business.slug,
            previewName: item.business.name,
            ...(item.branch_id ? { branch: item.branch_id } : {}),
            staff: item.staff_id,
        });

    const intro = <ScreenIntro>{t('ratings.top.subtitle')}</ScreenIntro>;
    const footnote = <Text style={styles.footnote}>{t('ratings.top.howItWorks')}</Text>;

    if (periodsQuery.isLoading) {
        return (
            <Screen testID="top-masters-loading">
                {intro}
                <View accessibilityLabel={t('common.loading')}>
                    <SkeletonList rows={5} />
                </View>
            </Screen>
        );
    }

    if (periodsQuery.isError) {
        return (
            <Screen>
                <ErrorState title={t('ratings.top.error')} onRetry={() => void periodsQuery.refetch()} testID="top-masters-error" />
            </Screen>
        );
    }

    if (!rankingsOpen) {
        // Every entry is hidden then; the screen is still safe to reach (an older entry, a quick tap).
        return (
            <Screen refreshing={periodsQuery.isRefetching} onRefresh={refresh} testID="top-masters">
                {intro}
                <View testID="top-not-open">
                    <EmptyState icon="trophy-outline" title={t('ratings.top.notOpen')} />
                </View>
            </Screen>
        );
    }

    if (!period) {
        return (
            <Screen refreshing={periodsQuery.isRefetching} onRefresh={refresh} testID="top-masters">
                {intro}
                <View testID="top-no-periods">
                    <EmptyState icon="trophy-outline" title={t('ratings.top.noPeriods')} />
                </View>
                {footnote}
            </Screen>
        );
    }

    const periods = periodsQuery.data?.periods ?? [];
    const top = topQuery.data;

    return (
        <Screen refreshing={periodsQuery.isRefetching || topQuery.isRefetching} onRefresh={refresh} testID="top-masters">
            {intro}
            <Section title={t('ratings.top.city')}>
                <SegmentedTabs
                    tabs={cities.map((key) => ({ key, label: cityName(t, key) }))}
                    value={city}
                    onChange={setCity}
                    scrollable
                    testID="top-city"
                />
            </Section>
            <Section title={t('ratings.top.specialty')}>
                <ChipGroup
                    options={SPECIALTY_SLUGS.map((key) => ({ key, label: specialtyName(t, key) }))}
                    value={specialty}
                    onChange={setChosenSpecialty}
                    accessibilityLabel={t('ratings.top.specialty')}
                    testID="top-specialty"
                />
            </Section>
            <Section title={t('ratings.top.period')}>
                <ChipGroup
                    options={periods.map((item) => ({
                        key: periodKey(item),
                        label: `${t(`ratings.kind.${item.period_kind}`)}: ${rankingPeriodText(t, item.period_kind, item.period_start)}`,
                    }))}
                    value={periodKey(period)}
                    onChange={setChosenPeriod}
                    accessibilityLabel={t('ratings.top.period')}
                    testID="top-period"
                />
            </Section>

            {topQuery.isLoading ? (
                <View accessibilityLabel={t('common.loading')}>
                    <SkeletonList rows={5} />
                </View>
            ) : topQuery.isError || !top ? (
                <ErrorState title={t('ratings.top.error')} onRetry={() => void topQuery.refetch()} compact testID="top-list-error" />
            ) : top.status !== 'published' || top.items.length === 0 ? (
                <View testID="top-not-published">
                    <EmptyState
                        icon="trophy-outline"
                        title={t(top.status === 'few_participants' ? 'ratings.top.fewParticipants' : 'ratings.top.notReady')}
                        compact
                    />
                </View>
            ) : (
                <Section
                    title={`${specialtyName(t, specialty)} · ${cityName(t, city)} · ${rankingPeriodText(t, period.period_kind, period.period_start)}`}
                    gap={space.sm}
                    testID="top-list"
                >
                    {top.items.map((item) => <TopItem key={item.staff_id} item={item} onBook={() => book(item)} />)}
                </Section>
            )}
            {footnote}
        </Screen>
    );
}

function TopItem({ item, onBook }: { item: RankingItem; onBook: () => void }) {
    const { t, locale } = useLanguage();
    const name = formatStaffName(item.full_name, locale);
    const value = item.score.toFixed(1);
    const reviews = reviewCountText(t, item.reviews_count);
    const score = t('ratings.top.scoreLine', { value, reviews });
    const percent = returningPercent(item.returning_share);
    const returning = percent === null ? null : t('ratings.top.returning', { percent });
    return (
        <View style={styles.row} testID="top-item">
            <View style={styles.item}>
                <View
                    style={styles.itemInfo}
                    accessible
                    accessibilityLabel={[t('ratings.place', { place: item.place }), name, item.business.name, score, returning].filter(Boolean).join(', ')}
                >
                    <Text style={styles.place}>{item.place}</Text>
                    <Avatar name={name} uri={item.avatar_url} size={40} />
                    <View style={styles.itemText}>
                        <Text style={styles.name} numberOfLines={2}>{name}</Text>
                        <Text style={styles.meta} numberOfLines={1}>{item.business.name}</Text>
                        <Text style={styles.meta}>
                            <Text style={styles.rating}>{`★ ${value}`}</Text>
                            {` · ${reviews}`}
                        </Text>
                        {returning ? <Text style={styles.meta} testID="top-item-returning">{returning}</Text> : null}
                    </View>
                </View>
                {/* The master's salon branch can be saved (favorites CONTRACT §5A) when the card names it. */}
                {item.branch_id ? (
                    <BranchFavoriteButton branchId={item.branch_id} name={item.business.name} testID={`top-favorite-${item.staff_id}`} />
                ) : null}
                <View>
                    <Button
                        title={t('ratings.top.book')}
                        onPress={onBook}
                        size="sm"
                        variant="outline"
                        accessibilityLabel={t('ratings.top.bookA11y', { name })}
                        testID={`top-book-${item.staff_id}`}
                    />
                </View>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    // Direction C §5.9: surface rows, radius 12, 8 apart; the place number tabular ink3.
    row: { padding: space.md, borderRadius: radii.card, backgroundColor: colors.surface.card },
    item: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    itemInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
    itemText: { flex: 1, gap: space.xxs },
    place: { ...typeScale.headline, ...tabular, minWidth: 24, textAlign: 'center', color: colors.text.tertiary },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    rating: { ...tabular, color: colors.text.primary },
    footnote: { ...typeScale.caption, color: colors.text.tertiary },
});
