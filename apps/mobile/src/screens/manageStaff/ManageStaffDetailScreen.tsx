import { Fragment, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readablePhone } from '@shared-client/phoneInput';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import Avatar from '../../components/ui/Avatar';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import { StaffQrRow } from '../../components/StaffQr';
import Card from '../../components/ui/Card';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonCard, SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useOpenShare } from '../../hooks/useOpenShare';
import { translatePlural, useLanguage, type MobileI18nKey } from '../../i18n';
import type { ManageStaffRouteParams, RootStackParamList } from '../../navigation/types';
import { shortDateTime } from '../manage/opsKit/format';
import { useBusinessSections } from '../manage/sections/useBusinessSections';
import { fetchStaffDetail } from './api';
import { staffErrorMessage } from './errors';
import { staffQueryKeys } from './queryKeys';
import { RestoreStaffButton } from './RestoreStaffButton';
import { StaffAccess } from './StaffAccess';
import { StaffDismissal, StaffProfileForm, StaffServicesEditor, StaffTransferPanel } from './StaffDetailSections';
import { staffFormFromCard } from './staffForm';
import type { RatingWeights, StaffReview } from './types';
import { ui } from './ui';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageStaffDetail'>;

/** The rating advice of the website's card, by score band. */
export function ratingAdviceKey(score: number | null): MobileI18nKey {
    if (score === null) return 'manageStaff.staff.rating.advice.noScore';
    if (score < 60) return 'manageStaff.staff.rating.advice.low';
    if (score < 80) return 'manageStaff.staff.rating.advice.medium';
    return 'manageStaff.staff.rating.advice.high';
}

const FACTORS = ['reviews', 'productivity', 'loyalty', 'discipline'] as const;

/** So many reviews are on the screen at once; the rest open with a tap. */
const REVIEWS_SHOWN = 5;

/** /dashboard/staff/[id]: the card of a master in the order it is needed: can they be booked, how do they get in, the details, the work, the dismissal. */
export default function ManageStaffDetailScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageStaffDetail'>>();
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const tz = resolveBusinessTimeZone(params.tz);
    const [refreshing, setRefreshing] = useState(false);

    const detail = useQuery({
        queryKey: staffQueryKeys.detail(params.bizId, params.staffId),
        queryFn: () => fetchStaffDetail(params.bizId, params.staffId),
    });
    const card = detail.data?.staff;
    const walkIn = detail.data?.walkIn;
    // Only of the card's own fields: an invitation made below reads the card again, and what is typed in the form stays.
    const formInitial = useMemo(() => (card ? staffFormFromCard(card, walkIn) : null), [card, walkIn]);
    const financeIsOff = useBusinessSections({ bizId: params.bizId }).isOff('finance');
    const openShare = useOpenShare();

    if (detail.isLoading) {
        return (
            <Screen testID="manage-staff-detail-loading">
                <SkeletonCard lines={3} />
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }
    if (!detail.data || !formInitial) {
        return (
            <Screen>
                <ErrorState
                    title={t('manageStaff.loadError')}
                    message={staffErrorMessage(detail.error, t('staff.checkConnection'), t)}
                    onRetry={() => void detail.refetch()}
                />
            </Screen>
        );
    }

    const { staff, branches, reviews, ratingScore, access, hasSchedule } = detail.data;
    // Audit P2: the work index only where the city's ranking is open, as the website.
    const ratingWeights = detail.data.workIndexOpen === true ? detail.data.ratingWeights : null;
    const activeBranches = branches.filter((branch) => branch.is_active);
    const branchName = branches.find((branch) => branch.id === staff.branch_id)?.name;
    const business = { bizId: params.bizId, bizName: params.bizName, tz: params.tz };
    const routeParams: ManageStaffRouteParams = { ...business, staffId: staff.id, staffName: staff.full_name };
    const openSchedule = () => navigation.navigate('ManageStaffSchedule', routeParams);

    const refresh = async () => {
        setRefreshing(true);
        try { await detail.refetch(); } finally { setRefreshing(false); }
    };

    return (
        <Screen keyboard refreshing={refreshing} onRefresh={refresh} testID="manage-staff-detail">
            <View style={styles.head}>
                <Avatar name={staff.full_name} uri={staff.avatar_url} size={56} />
                <View style={styles.headWords}>
                    <Text style={styles.name} accessibilityRole="header">{staff.full_name}</Text>
                    <Text style={styles.note}>{[branchName ?? t('manageStaff.staff.card.branchNotSet'), readablePhone(staff.phone)].filter(Boolean).join(' · ')}</Text>
                </View>
            </View>

            {staff.is_active ? null : (
                <FeedbackBanner
                    variant="info"
                    title={t('manageStaff.staff.detail.hidden.title')}
                    message={t('manageStaff.staff.detail.hidden.text')}
                    action={<RestoreStaffButton {...business} staffId={staff.id} name={staff.full_name} />}
                />
            )}
            {staff.is_active && hasSchedule === false ? (
                <FeedbackBanner
                    variant="warning"
                    title={t('manageStaff.staff.detail.noSchedule.title')}
                    message={t('manageStaff.staff.detail.noSchedule.text')}
                    action={<Button title={t('manageStaff.staff.detail.noSchedule.action')} onPress={openSchedule} variant="outline" size="sm" testID="staff-set-schedule" />}
                />
            ) : null}

            <ListGroup inset>
                <ListRow icon="calendar-outline" title={t('manageStaff.staff.detail.nav.schedule')} onPress={openSchedule} />
                <ListRow
                    icon="time-outline"
                    iconTone="info"
                    title={t('manageStaff.staff.detail.nav.slots')}
                    onPress={() => navigation.navigate('ManageStaffSlots', routeParams)}
                />
                {financeIsOff ? null : (
                    <ListRow
                        icon="wallet-outline"
                        iconTone="success"
                        title={t('manageStaff.staff.detail.nav.finance')}
                        onPress={() => navigation.navigate('ManageStaffFinance', routeParams)}
                    />
                )}
                <StaffQrRow link={detail.data?.qr} />
                {/* A link nobody can book by is of no use: first the schedule, as on the website. */}
                {staff.is_active && hasSchedule !== false ? (
                    <ListRow
                        icon="qr-code-outline"
                        title={t('share.openMaster')}
                        onPress={() => void openShare.ofBusiness(staff.id)}
                        accessibilityHint={t('share.openHint')}
                        testID="manage-staff-share"
                    />
                ) : null}
            </ListGroup>

            <Section title={t('manageStaff.staff.detail.services.title')} caption={t('manageStaff.staff.services.hint')}>
                <StaffServicesEditor
                    bizId={params.bizId}
                    staffId={staff.id}
                    branchId={staff.branch_id}
                    onAddService={() => navigation.navigate('ManageServiceEdit', business)}
                />
            </Section>

            {access && (staff.is_active || access.has_account) ? (
                <Section title={t('manageStaff.staff.access.title')}>
                    <Card variant="plain" padding="md">
                        <StaffAccess
                            bizId={params.bizId}
                            bizName={params.bizName ?? null}
                            tz={tz}
                            staff={{ id: staff.id, name: staff.full_name }}
                            access={access}
                            active={staff.is_active}
                            onFind={() => navigation.navigate('ManageStaffNew', routeParams)}
                            onChanged={() => void queryClient.invalidateQueries({ queryKey: staffQueryKeys.business(params.bizId) })}
                        />
                    </Card>
                </Section>
            ) : null}

            <Section title={t('manageStaff.staff.detail.sections.mainInfo.title')}>
                <StaffProfileForm bizId={params.bizId} initial={formInitial} money={!financeIsOff} onSaved={() => navigation.goBack()} />
            </Section>

            {ratingWeights ? <WorkIndex score={ratingScore} weights={ratingWeights} /> : null}

            <Reviews reviews={reviews} tz={tz} />

            {activeBranches.length > 1 ? (
                <View style={ui.gap}>
                    <StaffTransferPanel
                        bizId={params.bizId}
                        staffId={staff.id}
                        currentBranchId={staff.branch_id}
                        branches={activeBranches.map(({ id, name }) => ({ id, name }))}
                    />
                    <Text style={ui.muted}>{`${t('manageStaff.staff.detail.transfer.note')} ${t('manageStaff.staff.detail.transfer.scheduleLink')}.`}</Text>
                </View>
            ) : null}

            {staff.is_active ? (
                <StaffDismissal
                    bizId={params.bizId}
                    staffId={staff.id}
                    staffName={staff.full_name}
                    onDone={() => {
                        showToast(t('manageStaff.staff.dismissed'), 'success');
                        navigation.goBack();
                    }}
                />
            ) : null}
        </Screen>
    );
}

/** «Индекс работы»: the score, what to do about it, what it is made of. */
function WorkIndex({ score, weights }: { score: number | null; weights: RatingWeights }) {
    const { t } = useLanguage();
    return (
        <Section
            title={t('manageStaff.staff.rating.title')}
            caption={t('manageStaff.staff.rating.subtitle', { period: translatePlural(t, 'common.days', weights.windowDays) })}
            right={<Text style={styles.metric}>{score === null ? '—' : score.toFixed(1)}</Text>}
            gap={space.xs}
        >
            <Text style={ui.muted} testID="rating-index-caption">{t('ratings.index.caption')}</Text>
            <Text style={ui.text}>{t(ratingAdviceKey(score))}</Text>
            <Text style={ui.muted}>{FACTORS.map((factor) => `${t(`manageStaff.dashboard.rating.factor.${factor}`)} ${weights[factor]}%`).join(' · ')}</Text>
        </Section>
    );
}

function Reviews({ reviews, tz }: { reviews: StaffReview[]; tz: string }) {
    const { t } = useLanguage();
    const [all, setAll] = useState(false);
    const average = reviews.reduce((sum, { rating }) => sum + rating, 0) / (reviews.length || 1);
    return (
        <Section
            title={t('manageStaff.staff.detail.sections.reviews.title')}
            right={reviews.length > 0 ? <Text style={styles.metric}>{average.toFixed(1)}</Text> : undefined}
        >
            {reviews.length === 0 ? <Text style={ui.muted}>{t('manageStaff.staff.detail.reviews.empty')}</Text> : (
                <Card variant="plain" padding="none" style={styles.reviews}>
                    {(all ? reviews : reviews.slice(0, REVIEWS_SHOWN)).map((review, index) => (
                        <Fragment key={review.id}>
                            {index > 0 ? <View style={ui.hairline} /> : null}
                            <View style={styles.review}>
                                <View style={ui.row}>
                                    <Badge label={`${review.rating}/5`} tone="warning" />
                                    <Text style={[ui.text, styles.reviewer]}>{review.client_name || readablePhone(review.client_phone) || t('manageStaff.staff.detail.reviews.client')}</Text>
                                </View>
                                <Text style={ui.muted}>
                                    {[review.service_name || t('manageStaff.staff.detail.reviews.serviceMissing'), shortDateTime(review.start_at, tz)].join(' · ')}
                                </Text>
                                {review.comment ? <Text style={ui.text}>{review.comment}</Text> : null}
                            </View>
                        </Fragment>
                    ))}
                </Card>
            )}
            {!all && reviews.length > REVIEWS_SHOWN ? (
                <Button title={t('manageStaff.staff.detail.reviews.all', { count: reviews.length })} onPress={() => setAll(true)} variant="outline" size="sm" testID="staff-reviews-all" />
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    headWords: { flex: 1, minWidth: 0, gap: space.xxs },
    name: { ...typeScale.title, color: colors.text.primary },
    note: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary },
    metric: { ...typeScale.title, color: colors.text.primary },
    reviews: { paddingHorizontal: space.lg },
    review: { paddingVertical: space.md, gap: space.xs },
    reviewer: { flex: 1 },
});
