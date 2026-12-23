import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import Avatar from '../../../components/ui/Avatar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import ChipGroup from '../../../components/ui/ChipGroup';
import EmptyState from '../../../components/ui/EmptyState';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import StatTile, { StatGrid } from '../../../components/ui/StatTile';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey, type Translate } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { formatYmd } from '../../../utils/format';
import { fetchStaffList } from '../../manageStaff/api';
import type { PlanFeature } from '../billing/billingData';
import { clientCardRef, clientDisplayName } from '../clients/clientsData';
import { useCurrentBusinessReady } from '../opsKit/format';
import { formatMoney, formatNumber } from '../opsKit/money';
import { BarList, CHART_COLOR, Field, LoadError, ScreenSkeleton } from '../opsKit/ui';
import { FinanceOffNote, useFinanceOff } from '../sections/FinanceOffNote';
import { fetchDashboardBranches } from '../visitPackages/visitPackagesData';
import {
    chartDay,
    fetchReports,
    isEmptyReport,
    loadGrid,
    presetQueryRange,
    REPORT_PRESETS,
    unknownSourceCount,
    type ReportsLock,
    type ReportsPreset,
    type ReportsResponse,
} from './reportsData';
import { WeeklyDigestCard } from './WeeklyDigestCard';

const PRESET_LABEL: Record<ReportsPreset, MobileI18nKey> = {
    '7': 'reports.preset.7',
    '30': 'reports.preset.30',
    month: 'reports.preset.month',
    lastMonth: 'reports.preset.lastMonth',
};

/** The tariff feature that opens a locked section (docs/billing/TARIFFS.md §2). */
const LOCK_FEATURE: Record<ReportsLock, PlanFeature> = {
    money: 'analytics_full',
    clients: 'analytics_full',
    services: 'analytics_full',
    staff: 'branch_analytics',
    load: 'branch_analytics',
    filters: 'branch_analytics',
};
const FEATURE_LABEL: Record<'analytics_full' | 'branch_analytics', MobileI18nKey> = {
    analytics_full: 'billing.feature.analytics_full',
    branch_analytics: 'billing.feature.branch_analytics',
};
const featureLabel = (lock: ReportsLock, t: Translate) => t(FEATURE_LABEL[LOCK_FEATURE[lock] as 'analytics_full' | 'branch_analytics']);

const weekdayLabel = (weekday: number, t: Translate) => t(`staff.schedule.dow.${weekday}` as MobileI18nKey);

/** «12%» of a 0..1 rate; «—» when the rate has no base. */
function percent(rate: number | null, t: Translate): string {
    return rate === null ? '—' : `${formatNumber(rate * 100, t.locale, 0)}%`;
}

function periodLabel(period: ReportsResponse['period'], t: Translate): string {
    const from = formatYmd(period.from, t.locale);
    return period.from === period.to ? from : `${from} – ${formatYmd(period.to, t.locale)}`;
}

/** A short card in place of a section the plan does not include, with the way to the tariffs. */
function LockCard({ lock, onOpenPlans, testID }: { lock: ReportsLock; onOpenPlans: () => void; testID?: string }) {
    const { t } = useLanguage();
    return (
        <Card variant="muted" padding="md" testID={testID}>
            <View style={styles.lockHead}>
                <Ionicons name="lock-closed-outline" size={18} color={colors.text.secondary} />
                <Text style={styles.lockTitle}>{t('reports.locked.title')}</Text>
            </View>
            <Text style={styles.lockText}>
                {t(lock === 'filters' ? 'reports.locked.filters' : 'reports.locked.text', { feature: featureLabel(lock, t) })}
            </Text>
            <View style={styles.lockAction}>
                <Button title={t('reports.locked.action')} variant="outline" size="sm" onPress={onOpenPlans} testID={testID ? `${testID}-plans` : undefined} />
            </View>
        </Card>
    );
}

/** The weekday × hour grid; a cell's brightness is its visits over the busiest cell. */
function LoadHeatmap({ load }: { load: NonNullable<ReportsResponse['load']> }) {
    const { t } = useLanguage();
    const grid = loadGrid(load);
    if (grid.max === 0) return <EmptyState compact icon="time-outline" title={t('reports.load.empty')} />;
    return (
        <Card variant="plain" padding="md" testID="reports-load-grid">
            <View style={styles.gridRow} importantForAccessibility="no-hide-descendants">
                <View style={styles.gridDay} />
                {grid.hours.map((hour, index) => (
                    <Text key={hour} style={styles.gridHour} numberOfLines={1}>{index % 3 === 0 ? String(hour) : ''}</Text>
                ))}
            </View>
            {grid.rows.map((row) => {
                const day = weekdayLabel(row.weekday, t);
                const busy = row.cells.filter((cell) => cell.visits > 0).map((cell) => `${cell.hour}:00 — ${formatNumber(cell.visits, t.locale)}`);
                return (
                    <View
                        key={row.weekday}
                        style={styles.gridRow}
                        accessible
                        accessibilityLabel={busy.length ? t('reports.load.row', { day, hours: busy.join(', ') }) : t('reports.load.rowEmpty', { day })}
                        testID={`reports-load-row-${row.weekday}`}
                    >
                        <Text style={styles.gridDayText} numberOfLines={1}>{day}</Text>
                        {row.cells.map((cell) => (
                            <View
                                key={cell.hour}
                                style={[
                                    styles.gridCell,
                                    cell.visits > 0
                                        ? { backgroundColor: CHART_COLOR.bookings, opacity: 0.2 + 0.8 * cell.share }
                                        : null,
                                ]}
                                testID={`reports-load-cell-${row.weekday}-${cell.hour}`}
                            />
                        ))}
                    </View>
                );
            })}
            <Text style={styles.gridLegend}>{t('reports.load.max', { count: formatNumber(grid.max, t.locale) })}</Text>
        </Card>
    );
}

/**
 * The website's /dashboard/analytics («Отчёты»): bookings, money (the Finance turnover), clients,
 * services, masters and load of a period, live from GET /api/dashboard/reports.
 */
export default function ManageReportsScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageAnalytics'>>();
    const { t, locale } = useLanguage();
    const business = useCurrentBusinessReady(params.bizId);
    const [preset, setPreset] = useState<ReportsPreset>('30');
    const [branchId, setBranchId] = useState('all');
    const [staffId, setStaffId] = useState('all');
    const [refreshing, setRefreshing] = useState(false);
    // The business's today as the server named it (period.today): presets never read the device clock.
    const [serverToday, setServerToday] = useState<string | null>(null);
    const range = presetQueryRange(preset, serverToday);
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };

    const query = useQuery({
        queryKey: ['manage-reports', params.bizId, range === 'wait' ? null : range?.from ?? null, range === 'wait' ? null : range?.to ?? null, branchId, staffId, locale],
        queryFn: () => fetchReports({
            range: range === 'wait' ? null : range,
            branchId: branchId === 'all' ? null : branchId,
            staffId: staffId === 'all' ? null : staffId,
            locale,
        }),
        enabled: business.ready && range !== 'wait',
        placeholderData: keepPreviousData,
    });
    const answeredToday = query.data?.period.today ?? null;
    useEffect(() => {
        if (answeredToday) setServerToday(answeredToday);
    }, [answeredToday]);
    const filtersOpen = !!query.data && !query.data.locked.includes('filters');
    const branches = useQuery({
        queryKey: ['manage-branches-list', params.bizId],
        queryFn: fetchDashboardBranches,
        enabled: business.ready && filtersOpen,
    });
    const staff = useQuery({
        queryKey: ['manage-staff-list', params.bizId],
        queryFn: () => fetchStaffList(params.bizId),
        enabled: business.ready && filtersOpen,
    });

    const financeOff = useFinanceOff({
        bizId: params.bizId, branchId: branchId === 'all' ? null : branchId, staffId: staffId === 'all' ? null : staffId,
        from: query.data?.period.from ?? '', to: query.data?.period.to ?? '',
    });

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready) return <ScreenSkeleton />;

    const data = query.data;
    // Money, services and the masters' turnover come from shifts; without them they are not zero but absent.
    const noAmounts = financeOff.off?.whole === true && !!data?.money && data.money.visits === 0 && data.money.turnover === 0;
    const openPlans = () => navigation.navigate('ManageBilling', routeParams);
    const lock = (name: ReportsLock) => <LockCard lock={name} onOpenPlans={openPlans} testID={`reports-locked-${name}`} />;
    const branchOptions = branches.data ?? [];
    const masterOptions = (staff.data?.rows ?? []).filter((row) => row.is_active !== false);
    const onRefresh = async () => {
        setRefreshing(true);
        try {
            await Promise.all([query.refetch(), filtersOpen ? branches.refetch() : null, filtersOpen ? staff.refetch() : null]);
        } finally {
            setRefreshing(false);
        }
    };

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="manage-reports-screen">
            <WeeklyDigestCard bizId={params.bizId} enabled={business.ready} onOpen={() => navigation.navigate('ManageWeeklyDigest', routeParams)} />
            <Section gap={space.md}>
                <ChipGroup
                    options={REPORT_PRESETS.map((key) => ({ key, label: t(PRESET_LABEL[key]) }))}
                    value={preset}
                    onChange={setPreset}
                    accessibilityLabel={t('reports.period')}
                    testID="reports-preset"
                />
                {data ? <Text style={styles.period} accessibilityLiveRegion="polite" testID="reports-period">{periodLabel(data.period, t)}</Text> : null}
                {filtersOpen && branchOptions.length > 1 ? (
                    <Field label={t('reports.branch')}>
                        <ChipGroup
                            options={[{ key: 'all', label: t('reports.allBranches') }, ...branchOptions.map((branch) => ({ key: branch.id, label: branch.name }))]}
                            value={branchId}
                            onChange={setBranchId}
                            accessibilityLabel={t('reports.branch')}
                            testID="reports-branch"
                        />
                    </Field>
                ) : null}
                {filtersOpen && masterOptions.length > 1 ? (
                    <Field label={t('reports.master')}>
                        <ChipGroup
                            options={[{ key: 'all', label: t('reports.allMasters') }, ...masterOptions.map((row) => ({ key: row.id, label: row.full_name }))]}
                            value={staffId}
                            onChange={setStaffId}
                            accessibilityLabel={t('reports.master')}
                            testID="reports-master"
                        />
                    </Field>
                ) : null}
                {data?.locked.includes('filters') ? lock('filters') : null}
            </Section>

            {query.isLoading && !data ? (
                <View style={styles.body} testID="reports-loading">
                    <SkeletonCard lines={2} />
                    <SkeletonCard lines={5} />
                </View>
            ) : query.error && !data ? (
                <LoadError title={t('reports.loadError')} onRetry={() => void query.refetch()} />
            ) : data && isEmptyReport(data) ? (
                <EmptyState
                    icon="stats-chart"
                    title={t('reports.empty.title')}
                    message={t('reports.empty.message')}
                    action={<Button title={t('reports.empty.action')} variant="outline" onPress={() => navigation.navigate('ManageBookings', routeParams)} />}
                />
            ) : data ? (
                <View style={[styles.body, { opacity: query.isPlaceholderData ? 0.6 : 1 }]}>
                    <FinanceOffNote state={financeOff} />
                    <BookingsSection bookings={data.bookings} />
                    {noAmounts ? null : <Section title={t('reports.money.title')} caption={data.money ? t('reports.money.caption') : undefined} testID="reports-money">
                        {data.money ? <MoneyBody money={data.money} /> : lock('money')}
                    </Section>}
                    <Section title={t('reports.clients.title')} testID="reports-clients">
                        {data.clients ? (
                            <ClientsBody
                                clients={data.clients}
                                onOpen={(key) => navigation.navigate('ManageClientCard', { ...routeParams, clientRef: clientCardRef(key) })}
                            />
                        ) : lock('clients')}
                    </Section>
                    {noAmounts ? null : <Section title={t('reports.services.title')} caption={data.services ? t('reports.services.caption') : undefined} testID="reports-services">
                        {data.services ? <ServicesBody services={data.services} /> : lock('services')}
                    </Section>}
                    {noAmounts ? null : <Section title={t('reports.staff.title')} testID="reports-staff">
                        {data.staff ? <StaffBody staff={data.staff} /> : lock('staff')}
                    </Section>}
                    <Section title={t('reports.load.title')} caption={data.load ? t('reports.load.caption') : undefined} testID="reports-load">
                        {data.load ? <LoadHeatmap load={data.load} /> : lock('load')}
                    </Section>
                </View>
            ) : null}
        </Screen>
    );
}

function BookingsSection({ bookings }: { bookings: ReportsResponse['bookings'] }) {
    const { t } = useLanguage();
    const n = (value: number) => formatNumber(value, t.locale);
    const unknown = unknownSourceCount(bookings);
    const days = bookings.byDay.filter((day) => day.total > 0);
    const maxDay = Math.max(0, ...days.map((day) => day.total));
    return (
        <Section title={t('reports.bookings.title')} testID="reports-bookings">
            <StatGrid>
                <StatTile icon="calendar-outline" label={t('reports.bookings.total')} value={n(bookings.total)} tone="accent" />
                <StatTile icon="checkmark-circle-outline" label={t('reports.bookings.done')} value={n(bookings.done)} tone="success" />
                <StatTile label={t('reports.bookings.cancelled')} value={n(bookings.cancelled)} />
                <StatTile
                    label={t('reports.bookings.noShow')}
                    value={n(bookings.noShow)}
                    hint={bookings.noShowRate === null ? undefined : t('reports.bookings.noShowRate', { percent: percent(bookings.noShowRate, t) })}
                />
                <StatTile icon="time-outline" label={t('reports.bookings.upcoming')} value={n(bookings.upcoming)} hint={t('reports.bookings.upcomingHint')} />
                <StatTile
                    label={t('reports.bookings.notClosed')}
                    value={n(bookings.notClosed)}
                    tone={bookings.notClosed > 0 ? 'warning' : undefined}
                    hint={bookings.notClosed > 0 ? t('reports.bookings.notClosedHint') : undefined}
                />
            </StatGrid>
            <Text style={styles.note} testID="reports-source">
                {t('reports.bookings.source', { online: n(bookings.online), staff: n(bookings.staffMade) })}
                {unknown > 0 ? `\n${t('reports.bookings.sourceUnknown', { count: n(unknown) })}` : ''}
            </Text>
            {bookings.byDay.length > 1 && days.length > 0 ? (
                <Card variant="plain" padding="md">
                    <Text style={styles.chartTitle}>{t('reports.bookings.byDay')}</Text>
                    <BarList
                        data={days.map((day) => ({ key: day.date, label: chartDay(day.date), value: day.total, display: n(day.total), accessibilityLabel: `${formatYmd(day.date, t.locale)}: ${day.total}` }))}
                        color={CHART_COLOR.bookings}
                        axisMax={n(maxDay)}
                        valueWidth={48}
                        testID="reports-bookings-by-day"
                    />
                    {days.length < bookings.byDay.length ? <Text style={styles.gridLegend}>{t('reports.daysHidden')}</Text> : null}
                </Card>
            ) : null}
        </Section>
    );
}

function MoneyBody({ money }: { money: NonNullable<ReportsResponse['money']> }) {
    const { t } = useLanguage();
    const days = money.byDay.filter((day) => day.turnover !== 0);
    const maxDay = Math.max(0, ...days.map((day) => day.turnover));
    return (
        <>
            <StatTile icon="cash-outline" tone="success" label={t('reports.money.turnover')} value={formatMoney(money.turnover, t)} />
            <StatGrid>
                <StatTile label={t('reports.money.visits')} value={formatNumber(money.visits, t.locale)} hint={t('reports.money.visitsHint')} />
                <StatTile label={t('reports.money.avgCheck')} value={money.avgCheck === null ? '—' : formatMoney(money.avgCheck, t)} />
            </StatGrid>
            {money.byDay.length > 1 && days.length > 0 ? (
                <Card variant="plain" padding="md">
                    <Text style={styles.chartTitle}>{t('reports.money.byDay')}</Text>
                    <BarList
                        data={days.map((day) => ({
                            key: day.date,
                            label: chartDay(day.date),
                            value: day.turnover,
                            display: formatMoney(day.turnover, t),
                            accessibilityLabel: `${formatYmd(day.date, t.locale)}: ${formatMoney(day.turnover, t)}`,
                        }))}
                        color={CHART_COLOR.revenue}
                        axisMax={formatMoney(maxDay, t)}
                        valueWidth={96}
                        testID="reports-money-by-day"
                    />
                    {days.length < money.byDay.length ? <Text style={styles.gridLegend}>{t('reports.daysHidden')}</Text> : null}
                </Card>
            ) : null}
        </>
    );
}

function ClientsBody({ clients, onOpen }: { clients: NonNullable<ReportsResponse['clients']>; onOpen: (key: string) => void }) {
    const { t } = useLanguage();
    const n = (value: number) => formatNumber(value, t.locale);
    return (
        <>
            <StatGrid>
                <StatTile icon="people-outline" label={t('reports.clients.served')} value={n(clients.served)} hint={t('reports.clients.servedHint')} />
                <StatTile label={t('reports.clients.new')} value={n(clients.new)} />
                <StatTile label={t('reports.clients.returning')} value={n(clients.returning)} />
                <StatTile label={t('reports.clients.returningRate')} value={percent(clients.returningRate, t)} />
            </StatGrid>
            <Section title={t('reports.clients.lapsed')} caption={t('reports.clients.lapsedCaption')}>
                {clients.lapsed.length === 0 ? (
                    <EmptyState compact icon="happy-outline" title={t('reports.clients.lapsedEmpty')} />
                ) : (
                    <ListGroup>
                        {clients.lapsed.map((row) => (
                            <ListRow
                                key={row.key}
                                leading={<Avatar name={clientDisplayName(row.name, t)} size={40} />}
                                title={clientDisplayName(row.name, t)}
                                subtitle={t('reports.clients.lapsedRow', { date: formatYmd(row.lastVisit.slice(0, 10), t.locale), count: n(row.visits) })}
                                onPress={() => onOpen(row.key)}
                                accessibilityHint={t('reports.clients.openCard')}
                                testID={`reports-lapsed-${row.key}`}
                            />
                        ))}
                    </ListGroup>
                )}
            </Section>
        </>
    );
}

function ServicesBody({ services }: { services: NonNullable<ReportsResponse['services']> }) {
    const { t } = useLanguage();
    if (services.length === 0) return <EmptyState compact icon="cut-outline" title={t('reports.services.empty')} />;
    return (
        <ListGroup>
            {services.map((row, index) => (
                <ListRow
                    key={row.serviceId ?? `${row.name}-${index}`}
                    title={row.name}
                    subtitle={t('reports.services.visits', { count: formatNumber(row.visits, t.locale) })}
                    value={formatMoney(row.turnover, t)}
                />
            ))}
        </ListGroup>
    );
}

function StaffBody({ staff }: { staff: NonNullable<ReportsResponse['staff']> }) {
    const { t } = useLanguage();
    if (staff.length === 0) return <EmptyState compact icon="people-outline" title={t('reports.staff.empty')} />;
    return (
        <ListGroup>
            {staff.map((row) => (
                <ListRow
                    key={row.staffId}
                    leading={<Avatar name={row.name} size={40} />}
                    title={row.name}
                    subtitle={[
                        [
                            t('reports.staff.visits', { count: formatNumber(row.visits, t.locale) }),
                            row.avgCheck === null ? null : t('reports.staff.avgCheck', { amount: formatMoney(row.avgCheck, t) }),
                        ].filter(Boolean).join(' · '),
                        [
                            t('reports.staff.noShow', { count: formatNumber(row.noShow, t.locale), percent: percent(row.noShowRate, t) }),
                            row.returningRate === null ? null : t('reports.staff.returning', { percent: percent(row.returningRate, t) }),
                        ].filter(Boolean).join(' · '),
                    ].join('\n')}
                    subtitleNumberOfLines={3}
                    value={formatMoney(row.turnover, t)}
                    testID={`reports-staff-${row.staffId}`}
                />
            ))}
        </ListGroup>
    );
}

const styles = StyleSheet.create({
    body: { gap: space.xxl },
    period: { ...typeScale.callout, color: colors.text.secondary },
    note: { ...typeScale.caption, color: colors.text.secondary },
    chartTitle: { ...typeScale.overline, color: colors.text.tertiary, marginBottom: space.sm },
    lockHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    lockTitle: { ...typeScale.bodyStrong, color: colors.text.primary, flexShrink: 1 },
    lockText: { ...typeScale.callout, color: colors.text.secondary, marginTop: space.xs },
    lockAction: { alignItems: 'flex-start', marginTop: space.md },
    gridRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginBottom: 2 },
    gridDay: { width: 28 },
    gridDayText: { ...typeScale.caption, color: colors.text.secondary, width: 28 },
    gridHour: { ...typeScale.caption, color: colors.text.tertiary, flex: 1, fontVariant: ['tabular-nums'] },
    gridCell: { flex: 1, height: 22, borderRadius: radii.sm, backgroundColor: colors.fill.track },
    gridLegend: { ...typeScale.caption, color: colors.text.tertiary, marginTop: space.sm },
});
