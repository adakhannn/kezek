import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { StyleSheet, Text, View } from 'react-native';

import ActionBar from '../../components/ui/ActionBar';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import EnterView from '../../components/ui/EnterView';
import ErrorState from '../../components/ui/ErrorState';
import SalonRating from '../../components/ui/SalonRating';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { shortAddress } from '../../utils/address';
import { formatStaffName } from '../../utils/i18n';
import { promotionDescription, promotionTitle, type BusinessPagePromotion } from './businessPageModel';
import { groupPromotionsByBranch, promotionDetail, promotionPeriod } from './promotionsModel';
import { useBusinessPageData } from './useBusinessPageData';

type PromotionsRoute = RouteProp<RootStackParamList, 'Promotions'>;

/**
 * The website's /b/<slug>/promotions (direction C §5.10): the salon's name and rating, then one card
 * per promotion (surface, radius 12, a 40 promo-soft square with the tag icon, the title, the benefit
 * in magenta, conditions ink2, the period ink3), grouped by branch only when the salon has several.
 * One ink «Выбрать услуги» in the footer opens the salon page, where services are chosen.
 */
export default function PromotionsScreen() {
    const { params } = useRoute<PromotionsRoute>();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { t, locale } = useLanguage();
    const query = useBusinessPageData(params?.slug);

    if (query.isLoading) {
        return (
            <Screen>
                <View
                    style={styles.loading}
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel={t('discovery.business.loading')}
                >
                    <SkeletonCard lines={3} />
                    <SkeletonCard lines={3} />
                </View>
            </Screen>
        );
    }

    if (query.isError) {
        return (
            <Screen>
                <ErrorState
                    title={t('discovery.business.errorTitle')}
                    message={t('discovery.business.errorMessage')}
                    retryLabel={t('discovery.business.retry')}
                    onRetry={() => void query.refetch()}
                />
            </Screen>
        );
    }

    if (!query.data) {
        return (
            <Screen>
                <EmptyState icon="search" title={t('discovery.business.notFoundTitle')} message={t('discovery.business.notFoundMessage')} />
            </Screen>
        );
    }

    const { business, branches, promotions } = query.data;
    const groups = groupPromotionsByBranch(promotions, branches);
    const canBook = branches.length > 0;
    const chooseServices = () => navigation.navigate('Business', { slug: business.slug, previewName: business.name });
    const showBranches = branches.length > 1;
    let index = 0;

    return (
        <Screen
            testID="promotions-screen"
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            gap={space.xl}
            footer={canBook && groups.length > 0 ? (
                <ActionBar primary={{ title: t('discovery.promotions.chooseServices'), onPress: chooseServices, testID: 'promotions-choose-services' }} />
            ) : undefined}
        >
            <View style={styles.header}>
                <Text style={styles.business} accessibilityRole="header" numberOfLines={2}>{business.name}</Text>
                <SalonRating review_avg={business.review_avg} review_count={business.review_count} newLabel={t('discovery.business.newSalon')} />
            </View>

            {groups.length === 0 ? (
                <EmptyState
                    icon="gift-outline"
                    title={t('discovery.promotions.emptyTitle')}
                    message={t('discovery.promotions.emptyMessage')}
                    action={canBook ? (
                        <Button title={t('discovery.promotions.chooseServices')} onPress={chooseServices} fullWidth testID="promotions-empty-choose-services" />
                    ) : undefined}
                />
            ) : (
                groups.map((group) => {
                    const cards = (
                        <View style={styles.cards}>
                            {group.promotions.map((promotion) => (
                                <EnterView key={promotion.id} index={index++}>
                                    <PromotionCard promotion={promotion} />
                                </EnterView>
                            ))}
                        </View>
                    );
                    if (!showBranches) return <View key={group.branchId} testID={`promotions-branch-${group.branchId}`}>{cards}</View>;
                    return (
                        <Section
                            key={group.branchId}
                            testID={`promotions-branch-${group.branchId}`}
                            title={group.branch ? formatStaffName(group.branch.name, locale) : undefined}
                            caption={shortAddress(group.branch?.address) ?? undefined}
                        >
                            {cards}
                        </Section>
                    );
                })
            )}
        </Screen>
    );
}

function PromotionCard({ promotion }: { promotion: BusinessPagePromotion }) {
    const { t, locale } = useLanguage();
    const title = promotionTitle(promotion, t);
    // An untitled promotion is named by its benefit: the same line is not shown twice.
    const rawDetail = promotionDetail(promotion, t);
    const detail = rawDetail && rawDetail !== title ? rawDetail : null;
    const description = promotionDescription(promotion, locale);
    const period = promotionPeriod(promotion, t);
    return (
        <View style={styles.card} testID={`promotion-${promotion.id}`}>
            <View style={styles.icon} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                <Ionicons name="pricetag-outline" size={20} color={colors.tone.promo.fg} />
            </View>
            <View style={styles.flex}>
                <Text style={styles.cardTitle}>{title}</Text>
                {detail ? <Text style={styles.detail}>{detail}</Text> : null}
                {description ? <Text style={styles.description}>{description}</Text> : null}
                {period ? <Text style={styles.period}>{period}</Text> : null}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    loading: { gap: layout.itemGap },
    header: { gap: space.xs },
    business: { ...typeScale.headline, color: colors.text.primary },
    cards: { gap: space.sm },
    card: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.md,
        padding: space.md,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    icon: {
        width: 40,
        height: 40,
        borderRadius: radii.chip,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.promo.bg,
    },
    flex: { flex: 1, minWidth: 0, gap: space.xs },
    cardTitle: { ...typeScale.headline, color: colors.text.primary },
    detail: { ...typeScale.callout, color: colors.tone.promo.fg },
    description: { ...typeScale.body, color: colors.text.secondary },
    period: { ...typeScale.caption, color: colors.text.tertiary },
});
