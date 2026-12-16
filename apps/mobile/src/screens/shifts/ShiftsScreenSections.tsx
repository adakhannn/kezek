import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import PreliminaryStatsBlock from '../../components/PreliminaryStatsBlock';
import { StatusPill } from '../../components/ui/Badge';
import Card from '../../components/ui/Card';
import EmptyState from '../../components/ui/EmptyState';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import StatTile, { StatGrid } from '../../components/ui/StatTile';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage } from '../../i18n';
import { rowBenefit, shiftLineNotes } from '../../lib/shiftLine';
import { localizedClientName } from '../../utils/clientName';
import { formatHours, formatNumber, formatPrice, formatTime, formatYmd } from '../../utils/format';
import FinancePeriodPicker from '../manage/finance/FinancePeriodPicker';
import { financePeriodRange } from '../manage/finance/payoutsData';
import { FinanceOffNote, useFinanceOff } from '../manage/sections/FinanceOffNote';
import MyPayoutsSection from './MyPayoutsSection';
import type { Shift, ShiftStats } from './types';

type Period = 'day' | 'month' | 'year';

type Props = {
    /** The master's staff card (their payouts are read as this card). */
    staffId: string;
    staffName: string;
    stats: ShiftStats;
    period: Period;
    /** The shown day (YYYY-MM-DD); its month or year for those periods. */
    date: string;
    onDateChange: (date: string) => void;
    loading: boolean;
    onReload: () => void;
    refreshing: boolean;
    onPeriodChange: (period: Period) => void;
    onRefresh: () => Promise<void>;
    /** businesses.tz of the master's business (NULL means Asia/Bishkek). */
    timeZone?: string | null;
};

/** The master's shifts and earnings for a day, month or year (the website's /staff/finance). */
export function ShiftsScreenSections({
    staffId,
    staffName,
    stats,
    period,
    date,
    onDateChange,
    loading,
    onReload,
    refreshing,
    onPeriodChange,
    onRefresh,
    timeZone,
}: Props) {
    const { t, locale } = useLanguage();
    const money = (amount: number) => formatPrice(amount, locale);
    // The percent sits next to the master's final amount and is that amount over the services
    // turnover (consumables go to the salon and are not part of the base).
    const masterPercent = stats.totalAmount > 0
        ? t('staff.shifts.percentOfRevenue', { percent: formatNumber((stats.totalMaster / stats.totalAmount) * 100, locale, 1) })
        : undefined;

    const range = financePeriodRange(period, date);
    const financeOff = useFinanceOff({ staffId, from: range.dateFrom, to: range.dateTo });
    const noAmounts = financeOff.off?.whole === true && stats.shifts.length === 0;

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="shifts-screen">
            {/* The header says "Смены и статистика": the screen starts with whose numbers these are. */}
            <ScreenIntro>{staffName}</ScreenIntro>

            {/* Which day / month / year these are, with arrows and the calendar (the website's period picker). */}
            <FinancePeriodPicker
                period={period}
                anchor={date}
                loading={loading}
                onPeriodChange={onPeriodChange}
                onAnchorChange={onDateChange}
                onRefresh={onReload}
            />

            <FinanceOffNote state={financeOff} />

            {noAmounts ? null : <View style={styles.kpis}>
                {/* The master's key number is what they earned; the turnover is secondary. */}
                <StatTile
                    label={t('staff.shifts.staffShare')}
                    value={money(stats.totalMaster)}
                    hint={masterPercent}
                    icon="wallet-outline"
                    tone="success"
                    testID="shifts-earnings"
                />
                {/* The salon's share is the owner's figure, not the master's (docs/FINANCE_RULES.md glossary). */}
                <StatGrid>
                    <StatTile label={t('staff.turnover')} value={money(stats.totalAmount)} icon="trending-up-outline" />
                    <StatTile label={t('staff.shifts.shiftsCount')} value={String(stats.shiftsCount)} icon="time-outline" />
                    <StatTile label={t('staff.shifts.clients')} value={String(stats.totalClients)} icon="people-outline" />
                    <StatTile label={t('staff.consumables')} value={money(stats.totalConsumables)} icon="flask-outline" />
                    <StatTile
                        label={t('staff.shifts.late')}
                        value={t('staff.minutes', { minutes: stats.totalLateMinutes })}
                        icon="alarm-outline"
                        tone={stats.totalLateMinutes > 0 ? 'warning' : undefined}
                    />
                    {(stats.totalTips ?? 0) > 0 ? (
                        <StatTile label={t('finance.tips')} value={money(stats.totalTips ?? 0)} hint={t('finance.tipHint')} icon="heart-outline" tone="success" />
                    ) : null}
                    {(stats.totalTopupAmount ?? 0) > 0 ? (
                        <StatTile label={t('finance.topup.master')} value={money(stats.totalTopupAmount ?? 0)} icon="arrow-up-circle-outline" />
                    ) : null}
                </StatGrid>
            </View>}

            <PreliminaryStatsBlock
                preliminary={stats.preliminary}
                money={money}
                masterLabel={t('staff.shifts.staffShare')}
            />

            {/* «Выплачено» / «К выплате» of the same period and the payout records (wave 2b). */}
            <MyPayoutsSection staffId={staffId} period={period} date={date} timeZone={timeZone} />

            {stats.shifts.length > 0 ? (
                <Section title={t('staff.shifts.periodTitle')}>
                    {stats.shifts.map((shift) => (
                        <ShiftCard key={shift.id} shift={shift} timeZone={timeZone} />
                    ))}
                </Section>
            ) : noAmounts ? null : (
                <EmptyState
                    icon="calendar-outline"
                    title={t('staff.shifts.emptyTitle')}
                    message={t('staff.shifts.emptyMessage')}
                />
            )}
        </Screen>
    );
}

/** One shift: date, state and the master's earnings; tap to see the clients of the shift. */
function ShiftCard({ shift, timeZone }: { shift: Shift; timeZone?: string | null }) {
    const { t, locale } = useLanguage();
    const money = (amount: number) => formatPrice(amount, locale);
    const hours = (value: number) => t('staff.hours', { hours: formatHours(value, locale) });
    // The shift opened on the business clock, not the phone's.
    const clock = (iso: string) => formatTime(iso, timeZone);
    const [expanded, setExpanded] = useState(shift.status === 'open');
    const isOpen = shift.status === 'open';
    // master_share is the stored final amount (the hourly minimum already applied); the minimum
    // line only explains it.
    const hasMinimum = shift.guaranteed_amount > 0 && !!shift.hourly_rate;
    const minimumApplied = hasMinimum && shift.guaranteed_amount > shift.base_master_share;

    return (
        <Card variant="plain" padding="md" style={styles.shift}>
            <Pressable
                onPress={() => setExpanded(!expanded)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                style={({ pressed }) => [styles.shiftHeader, pressed ? styles.pressed : null]}
            >
                <View style={styles.shiftMain}>
                    <View style={styles.shiftTitleRow}>
                        <Text style={styles.shiftDate}>{formatYmd(shift.shift_date, locale)}</Text>
                        <StatusPill
                            label={t(isOpen ? 'staff.status.open' : 'staff.status.closed')}
                            tone={isOpen ? 'success' : 'neutral'}
                        />
                    </View>
                    <View style={styles.metaRow}>
                        {shift.opened_at ? (
                            <Text style={styles.meta}>{t('staff.shifts.openedAt', { time: clock(shift.opened_at) })}</Text>
                        ) : null}
                        {shift.items.length > 0 ? (
                            <Text style={styles.meta}>{translatePlural(t, 'staff.shifts.clientsCount', shift.items.length)}</Text>
                        ) : null}
                    </View>
                    {shift.auto_closed ? <Text style={styles.warning}>{t('finance.autoClosed')}</Text> : null}
                </View>
                <View style={styles.shiftTotal}>
                    <Text style={styles.totalAmount}>{money(shift.master_share)}</Text>
                    <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.text.tertiary} />
                </View>
            </Pressable>

            <View style={styles.split}>
                <Text style={styles.meta}>{t('staff.shifts.turnoverAmount', { amount: money(shift.total_amount) })}</Text>
                {hasMinimum ? (
                    <>
                        <Text style={styles.meta}>{t('staff.shifts.hourlyMinimum', { amount: money(shift.guaranteed_amount) })}</Text>
                        <Text style={styles.hint}>{t('staff.shifts.hourlyMinimumHint')}</Text>
                    </>
                ) : null}
                {minimumApplied ? (
                    <Text style={[styles.meta, styles.striked]}>{t('staff.shifts.baseShare', { amount: money(shift.base_master_share) })}</Text>
                ) : null}
                {(shift.topup_amount ?? 0) > 0 ? (
                    <Text style={styles.meta}>{`${t('finance.topup.master')}: ${money(shift.topup_amount ?? 0)}`}</Text>
                ) : null}
                {(shift.tips_amount ?? 0) > 0 ? (
                    <Text style={styles.meta}>{t('finance.tipLine', { amount: money(shift.tips_amount ?? 0) })}</Text>
                ) : null}
                {/* A very short shift worked 0 hours: «0,0 ч», not hidden. */}
                {shift.hours_worked != null ? (
                    <Text style={styles.meta}>{t('staff.shifts.workedHours', { hours: hours(shift.hours_worked) })}</Text>
                ) : null}
                {shift.consumables_amount > 0 ? (
                    <Text style={styles.meta}>{t('staff.shifts.consumablesAmount', { amount: money(shift.consumables_amount) })}</Text>
                ) : null}
            </View>

            {expanded ? (
                <View style={styles.items}>
                    {shift.items.length > 0 ? (
                        <>
                            <Text style={styles.itemsTitle} accessibilityRole="header">{t('staff.shifts.clientList')}</Text>
                            {shift.items.map((item) => (
                                <View key={item.id} style={styles.item}>
                                    <Ionicons
                                        name={item.booking_id ? 'calendar-outline' : 'create-outline'}
                                        size={16}
                                        color={item.booking_id ? colors.tone.success.fg : colors.text.tertiary}
                                        style={styles.itemIcon}
                                    />
                                    <View style={styles.itemBody}>
                                        <Text style={styles.itemClient} numberOfLines={1}>
                                            {localizedClientName(item.client_name, t) ?? t('staff.shifts.clientNotSpecified')}
                                        </Text>
                                        <Text style={styles.meta} numberOfLines={1}>{item.service_name || '—'}</Text>
                                        {shiftLineNotes({ paymentMethod: item.payment_method, tipAmount: item.tip_amount, discountAmount: item.discount_amount, discountSource: (item as { discount_source?: unknown }).discount_source, serviceAmount: item.service_amount, ...rowBenefit(item) }, money, t).map((note) => (
                                            <Text key={note} style={styles.meta}>{note}</Text>
                                        ))}
                                    </View>
                                    <View style={styles.itemRight}>
                                        <Text style={styles.itemAmount}>{money(item.service_amount)}</Text>
                                        {item.consumables_amount > 0 ? (
                                            <Text style={styles.meta}>
                                                {t('staff.shifts.consumablesAmount', { amount: money(item.consumables_amount) })}
                                            </Text>
                                        ) : null}
                                        {item.created_at ? <Text style={styles.time}>{clock(item.created_at)}</Text> : null}
                                    </View>
                                </View>
                            ))}
                        </>
                    ) : (
                        <Text style={styles.meta}>{t('staff.shifts.noClients')}</Text>
                    )}
                </View>
            ) : null}
        </Card>
    );
}

const styles = StyleSheet.create({
    kpis: { gap: space.sm },
    shift: { gap: space.md },
    shiftHeader: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    pressed: { opacity: colors.interactive.pressedOpacity },
    shiftMain: { flex: 1, minWidth: 0, gap: space.xs },
    shiftTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
    shiftDate: { ...typeScale.headline, color: colors.text.primary },
    metaRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    shiftTotal: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    totalAmount: { ...typeScale.headline, color: colors.tone.success.fg },
    split: {
        gap: space.xxs,
        paddingTop: space.md,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    hint: { ...typeScale.caption, color: colors.text.tertiary },
    warning: { ...typeScale.caption, color: colors.tone.warning.fg },
    striked: { textDecorationLine: 'line-through', color: colors.text.tertiary },
    items: {
        gap: space.sm,
        paddingTop: space.md,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    itemsTitle: { ...typeScale.overline, color: colors.text.tertiary },
    item: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.xs },
    itemIcon: { marginTop: space.xxs },
    itemBody: { flex: 1, minWidth: 0, gap: space.xxs },
    itemClient: { ...typeScale.bodyStrong, color: colors.text.primary },
    itemRight: { alignItems: 'flex-end', gap: space.xxs },
    itemAmount: { ...typeScale.bodyStrong, color: colors.text.primary },
    time: { ...typeScale.caption, color: colors.text.tertiary },
});
