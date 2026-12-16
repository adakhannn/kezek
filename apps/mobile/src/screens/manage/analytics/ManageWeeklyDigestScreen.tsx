import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import Avatar from '../../../components/ui/Avatar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import EmptyState from '../../../components/ui/EmptyState';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import Section from '../../../components/ui/Section';
import StatTile, { StatGrid } from '../../../components/ui/StatTile';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { translatePlural, useLanguage } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import type { RootStackParamList } from '../../../navigation/types';
import { formatYmd } from '../../../utils/format';
import { isBusinessMismatch } from '../assistant/assistantApi';
import { formatMoney, formatNumber } from '../opsKit/money';
import { FinanceOffNote } from '../sections/FinanceOffNote';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import { useBusinessSections } from '../sections/useBusinessSections';
import {
    bookedTimeText,
    changeHint,
    fetchWeeklyDigest,
    isDigestUnavailable,
    lapsedLockedText,
    moneyLockedText,
    staffLockedText,
    weekRangeLabel,
    weeklyDigestKey,
    type DigestMetric,
    type WeeklyDigest,
} from './weeklyDigestData';

/**
 * «Итоги недели» (the website's weekly digest, GET /api/dashboard/weekly-digest): last week against the week before,
 * regular clients who have not come for a while, next week's load per master and the model's advice. Opened from the
 * «Отчёты» card, the Monday push ({ type: 'weekly_digest', bizId } → kezek://weekly-digest/<bizId>) and the link.
 * Owner, admin and manager, as «Отчёты»; the server answers 403 to anyone else.
 */
export default function ManageWeeklyDigestScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageWeeklyDigest'>>();
    const { t } = useLanguage();
    const [refreshing, setRefreshing] = useState(false);
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };
    const query = useQuery({
        queryKey: weeklyDigestKey(params.bizId),
        queryFn: () => fetchWeeklyDigest(params.bizId),
        retry: false,
    });
    // «Отчёты» switched off by the owner (docs/BUSINESS_SECTIONS.md): the summary stays, without the way to them.
    const reportsOn = useBusinessSections({ bizId: params.bizId }).visible('reports');
    const openReports = () => navigation.navigate('ManageAnalytics', routeParams);
    const openPlans = () => navigation.navigate('ManageBilling', routeParams);
    const status = getApiErrorStatus(query.error);

    if (query.isLoading) return <ScreenSkeleton testID="weekly-digest-loading" />;
    if (status === 403) {
        return (
            <Screen testID="weekly-digest-forbidden">
                <EmptyState icon="lock-closed-outline" title={t('reports.digest.forbidden')} />
            </Screen>
        );
    }
    if (isDigestUnavailable(status)) {
        // An older server (404) or the database change not applied yet (503): nothing to retry, so no error box;
        // the screen reads as «no digest yet» with the way to the reports (reached only by an old push or link).
        return (
            <Screen testID="weekly-digest-unavailable">
                <EmptyState
                    icon="mail-outline"
                    title={t('reports.digest.empty.title')}
                    message={t('reports.digest.empty.message')}
                    action={reportsOn ? <Button title={t('reports.digest.openReports')} variant="outline" onPress={openReports} testID="weekly-digest-empty-reports" /> : undefined}
                />
            </Screen>
        );
    }
    if (query.error || !query.data) {
        return (
            <LoadError
                screen
                title={isBusinessMismatch(query.error) ? t('assistant.error.businessMismatch') : t('reports.digest.loadError')}
                onRetry={() => void query.refetch()}
            />
        );
    }

    const digest = query.data.digest;
    const onRefresh = async () => {
        setRefreshing(true);
        try {
            await query.refetch();
        } finally {
            setRefreshing(false);
        }
    };

    if (!digest) {
        return (
            <Screen refreshing={refreshing} onRefresh={onRefresh} testID="weekly-digest-screen">
                <EmptyState
                    icon="mail-outline"
                    title={t('reports.digest.empty.title')}
                    message={t('reports.digest.empty.message')}
                    action={reportsOn ? <Button title={t('reports.digest.openReports')} variant="outline" onPress={openReports} testID="weekly-digest-empty-reports" /> : undefined}
                />
            </Screen>
        );
    }

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="weekly-digest-screen">
            <ScreenIntro>{t('reports.digest.intro', { range: weekRangeLabel(digest.week_start, digest.week_end, t.locale) })}</ScreenIntro>
            <MoneySection digest={digest} onOpenPlans={openPlans} />
            <Section title={t('reports.digest.bookings')} testID="weekly-digest-bookings">
                <StatGrid>
                    <MetricTile label={t('reports.digest.bookings')} metric={digest.bookings.total} icon="calendar-outline" testID="weekly-digest-bookings-total" />
                    <MetricTile label={t('reports.digest.noShow')} metric={digest.bookings.no_show} testID="weekly-digest-no-show" />
                    <MetricTile label={t('reports.digest.cancelled')} metric={digest.bookings.cancelled} testID="weekly-digest-cancelled" />
                </StatGrid>
            </Section>
            <LapsedSection lapsed={digest.lapsed} onOpenPlans={openPlans} />
            <UpcomingSection upcoming={digest.upcoming} onOpenPlans={openPlans} />
            {digest.advice ? (
                <Section title={t('reports.digest.advice.title')} testID="weekly-digest-advice">
                    <Card variant="muted" padding="md">
                        <Text style={styles.advice}>{digest.advice}</Text>
                        <View style={styles.aiNote}>
                            <Ionicons name="sparkles-outline" size={14} color={colors.text.tertiary} />
                            <Text style={styles.aiNoteText}>{t('reports.digest.advice.note')}</Text>
                        </View>
                    </Card>
                </Section>
            ) : null}
            {reportsOn ? <Button title={t('reports.digest.openReports')} variant="outline" onPress={openReports} testID="weekly-digest-open-reports" /> : null}
        </Screen>
    );
}

function MetricTile({ label, metric, money = false, icon, testID }: {
    label: string;
    metric: DigestMetric;
    money?: boolean;
    icon?: 'calendar-outline' | 'cash-outline';
    testID?: string;
}) {
    const { t } = useLanguage();
    return (
        <StatTile
            icon={icon}
            label={label}
            value={money ? formatMoney(metric.value, t) : formatNumber(metric.value, t.locale)}
            hint={changeHint(metric, t, money)}
            testID={testID}
        />
    );
}

/** A section the plan does not include: one line naming the plan and a way to the tariffs (testID-locked, testID-plans). */
function LockedNote({ text, onOpenPlans, testID }: { text: string; onOpenPlans: () => void; testID: string }) {
    const { t } = useLanguage();
    return (
        <Card variant="muted" padding="md" testID={`${testID}-locked`}>
            <View style={styles.lockHead}>
                <Ionicons name="lock-closed-outline" size={18} color={colors.text.secondary} />
                <Text style={styles.lockText}>{text}</Text>
            </View>
            <View style={styles.lockAction}>
                <Button title={t('reports.locked.action')} variant="outline" size="sm" onPress={onOpenPlans} testID={`${testID}-plans`} />
            </View>
        </Card>
    );
}

function MoneySection({ digest, onOpenPlans }: { digest: WeeklyDigest; onOpenPlans: () => void }) {
    const { t } = useLanguage();
    const money = digest.money;
    return (
        <Section title={t('reports.digest.money')} testID="weekly-digest-money">
            {digest.finance_off ? <FinanceOffNote state={{ off: digest.finance_off, failed: false }} /> : money.locked ? (
                <LockedNote text={moneyLockedText(money.required_plan, t)} onOpenPlans={onOpenPlans} testID="weekly-digest-money" />
            ) : (
                <StatGrid>
                    <MetricTile label={t('reports.digest.turnover')} metric={money.turnover} money icon="cash-outline" testID="weekly-digest-turnover" />
                    <MetricTile label={t('reports.digest.visits')} metric={money.visits} testID="weekly-digest-visits" />
                </StatGrid>
            )}
        </Section>
    );
}

function LapsedSection({ lapsed, onOpenPlans }: { lapsed: WeeklyDigest['lapsed']; onOpenPlans: () => void }) {
    const { t } = useLanguage();
    if (lapsed.locked) {
        return (
            <Section title={t('reports.digest.lapsed.title')} testID="weekly-digest-lapsed">
                <LockedNote text={lapsedLockedText(lapsed.required_plan, t)} onOpenPlans={onOpenPlans} testID="weekly-digest-lapsed" />
            </Section>
        );
    }
    const more = lapsed.total > lapsed.clients.length;
    return (
        <Section
            title={t('reports.digest.lapsed.title')}
            caption={t('reports.digest.lapsed.caption')}
            testID="weekly-digest-lapsed"
        >
            {lapsed.clients.length === 0 ? (
                <EmptyState compact icon="happy-outline" title={t('reports.digest.lapsed.empty')} />
            ) : (
                <ListGroup>
                    {lapsed.clients.map((client, index) => (
                        <ListRow
                            key={`${client.name}-${index}`}
                            leading={<Avatar name={client.name} size={40} />}
                            title={client.name}
                            subtitle={t('reports.digest.lapsed.row', {
                                count: formatNumber(client.visits, t.locale),
                                date: formatYmd(client.last_visit, t.locale),
                                days: translatePlural(t, 'common.days', client.days_since),
                            })}
                            subtitleNumberOfLines={2}
                            testID={`weekly-digest-lapsed-${index}`}
                        />
                    ))}
                </ListGroup>
            )}
            {more ? (
                <Text style={styles.note} testID="weekly-digest-lapsed-more">
                    {t('reports.digest.lapsed.more', { count: formatNumber(lapsed.total, t.locale) })}
                </Text>
            ) : null}
        </Section>
    );
}

function UpcomingSection({ upcoming, onOpenPlans }: { upcoming: WeeklyDigest['upcoming']; onOpenPlans: () => void }) {
    const { t } = useLanguage();
    const range = weekRangeLabel(upcoming.from, upcoming.to, t.locale);
    const staff = upcoming.staff;
    return (
        <Section
            title={t('reports.digest.upcoming.title')}
            caption={t('reports.digest.upcoming.caption', {
                range,
                count: formatNumber(upcoming.bookings, t.locale),
                time: bookedTimeText(upcoming.booked_minutes, t),
            })}
            testID="weekly-digest-upcoming"
        >
            {staff.locked ? (
                // The totals in the caption stay in every plan; only the load per master is the plan's.
                <LockedNote text={staffLockedText(staff.required_plan, t)} onOpenPlans={onOpenPlans} testID="weekly-digest-staff" />
            ) : staff.rows.length === 0 ? (
                <EmptyState compact icon="calendar-clear-outline" title={t('reports.digest.upcoming.empty')} />
            ) : (
                <ListGroup>
                    {staff.rows.map((row) => {
                        const level = row.level === 'busy' ? t('reports.digest.level.busy') : row.level === 'free' ? t('reports.digest.level.free') : null;
                        return (
                            <ListRow
                                key={row.staff_id || row.name}
                                leading={<Avatar name={row.name} size={40} />}
                                title={row.name}
                                // The level is words in the subtitle, so a screen reader reads it with the row; no colour.
                                subtitle={[
                                    t('reports.digest.upcoming.row', {
                                        count: formatNumber(row.bookings, t.locale),
                                        time: bookedTimeText(row.booked_minutes, t),
                                    }),
                                    level,
                                ].filter(Boolean).join('\n')}
                                subtitleNumberOfLines={2}
                                testID={`weekly-digest-staff-${row.staff_id}`}
                            />
                        );
                    })}
                </ListGroup>
            )}
        </Section>
    );
}

const styles = StyleSheet.create({
    note: { ...typeScale.caption, color: colors.text.secondary },
    advice: { ...typeScale.body, color: colors.text.primary },
    aiNote: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.sm },
    aiNoteText: { ...typeScale.caption, color: colors.text.tertiary, flexShrink: 1 },
    lockHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    lockText: { ...typeScale.callout, color: colors.text.secondary, flexShrink: 1 },
    lockAction: { alignItems: 'flex-start', marginTop: space.md },
});
