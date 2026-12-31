import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import ListRow from '../../../components/ui/ListRow';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale, type Tone } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey, type Translate } from '../../../i18n';
import { dayLabel } from '../opsKit/format';
import {
    aiPlanLines,
    businessDay,
    formatCount,
    formatSom,
    formatTyiyn,
    PLAN_FEATURES,
    planName,
    planNameByCode,
    planPrice,
    type BillingCycle,
    type BillingPlan,
    type BillingStatus,
    type InvoiceSummary,
    type InvoiceView,
    type PlanNames,
    type UsageRow,
} from './billingData';

export const STATUS_VIEW: Record<BillingStatus, { key: MobileI18nKey; tone: Tone }> = {
    trialing: { key: 'billing.status.trialing', tone: 'accent' },
    active: { key: 'billing.status.active', tone: 'success' },
    past_due: { key: 'billing.status.past_due', tone: 'warning' },
    free: { key: 'billing.status.free', tone: 'neutral' },
};

export const INVOICE_VIEW: Record<InvoiceView, { key: MobileI18nKey; tone: Tone }> = {
    awaiting: { key: 'billing.invoiceStatus.awaiting', tone: 'warning' },
    review: { key: 'billing.invoiceStatus.review', tone: 'info' },
    rejected: { key: 'billing.invoiceStatus.rejected', tone: 'danger' },
    paid: { key: 'billing.invoiceStatus.paid', tone: 'success' },
    void: { key: 'billing.invoiceStatus.void', tone: 'neutral' },
};

const USAGE_LABEL: Record<UsageRow['key'], MobileI18nKey> = {
    active_staff: 'billing.usage.active_staff',
    branches: 'billing.usage.branches',
    whatsapp: 'billing.usage.whatsapp',
    assistant: 'billing.usage.assistant',
    client_assistant: 'billing.usage.client_assistant',
};

/** «27 декабря 2026» for an instant, on the business calendar. */
export function dateText(iso: string | null | undefined, tz: string | null | undefined, t: Translate): string {
    const day = businessDay(iso, tz);
    return day ? dayLabel(day, t.locale) : '';
}

/**
 * «5 из 12», «3 · без лимита», «не входит» for WhatsApp on a plan without it and for an AI feature that is off,
 * «лимит исчерпан до 1 января 2027» for WhatsApp or an AI feature that refuses now (its quota or the month's spending limit).
 */
export function usageValue(row: UsageRow, t: Translate, tz?: string | null): string {
    if (row.state === 'off') return t('billing.usage.notIncluded');
    if (row.state === 'quota' || row.state === 'cost_cap') return t('billing.usage.exhausted', { date: dateText(row.resetsAt, tz, t) });
    if (row.limit === null) return t('billing.usage.unlimited', { used: formatCount(row.used, t) });
    if (row.limit === 0 && row.used === 0) return t('billing.usage.notIncluded');
    return t('billing.usage.value', { used: formatCount(row.used, t), limit: formatCount(row.limit, t) });
}

/** One limit: the label, «N из M» and a bar (warning when full, danger over the limit or used up). */
export function UsageMeter({ row, tz }: { row: UsageRow; tz?: string | null }) {
    const { t } = useLanguage();
    const value = usageValue(row, t, tz);
    const exhausted = row.state === 'quota' || row.state === 'cost_cap';
    const fill = row.over || exhausted ? colors.tone.danger.fg : row.full ? colors.tone.warning.fg : colors.tone.accent.fg;
    return (
        <View style={styles.usage} accessible accessibilityLabel={`${t(USAGE_LABEL[row.key])}: ${value}`} testID={`billing-usage-${row.key}`}>
            <View style={[styles.usageHead, exhausted ? styles.usageHeadLong : null]}>
                <Text style={styles.usageLabel}>{t(USAGE_LABEL[row.key])}</Text>
                <Text style={[styles.usageValue, row.over || exhausted ? styles.over : null]}>{value}</Text>
            </View>
            {row.limit !== null && row.limit > 0 && row.state !== 'off' ? (
                <View style={styles.track}>
                    {row.share > 0 ? <View style={[styles.fill, { width: `${row.share * 100}%`, backgroundColor: fill }]} /> : null}
                </View>
            ) : null}
        </View>
    );
}

const limitText = (value: number | null, t: Translate) => (value === null ? t('billing.plans.unlimited') : formatCount(value, t));

export type PlanAction = { title: string; onPress: () => void; loading?: boolean; variant?: 'primary' | 'outline' };

/** A plan of the comparison: price for the chosen period, limits, paid sections, the owner's action. */
export function PlanCard({ plan, cycle, badge, action, note }: {
    plan: BillingPlan;
    cycle: BillingCycle;
    badge?: { label: string; tone: Tone } | null;
    action?: PlanAction | null;
    note?: string | null;
}) {
    const { t, locale } = useLanguage();
    const price = planPrice(plan, cycle);
    return (
        <Card variant="plain" padding="md" style={styles.plan} testID={`billing-plan-${plan.code}`}>
            <View style={styles.planHead}>
                <Text style={styles.planName} accessibilityRole="header">{planName(plan, locale)}</Text>
                {badge ? <StatusPill label={badge.label} tone={badge.tone} /> : null}
            </View>
            <Text style={styles.price}>
                {price <= 0
                    ? t('billing.plans.free')
                    : t(cycle === 'year' ? 'billing.plans.perYear' : 'billing.plans.perMonth', { price: formatSom(price, t) })}
            </Text>
            {cycle === 'year' && price > 0 ? <Text style={styles.muted}>{t('billing.plans.yearHint')}</Text> : null}
            <View style={styles.planLines}>
                <Text style={styles.line}>{t('billing.plans.staff', { value: limitText(plan.max_active_staff, t) })}</Text>
                <Text style={styles.line}>{t('billing.plans.branches', { value: formatCount(plan.max_branches, t) })}</Text>
                <Text style={styles.line}>
                    {t('billing.plans.whatsapp', { value: plan.whatsapp_monthly_quota > 0 ? formatCount(plan.whatsapp_monthly_quota, t) : t('billing.plans.notIncluded') })}
                </Text>
                {aiPlanLines(plan, t).map((line) => <Text key={line} style={styles.line}>{line}</Text>)}
                {/* «Итоги недели на почту» is in every plan, Start included: a static line, no server field. */}
                <Text style={styles.line} testID={`billing-plan-${plan.code}-weekly-digest`}>{t('billing.plans.weeklyDigest')}</Text>
            </View>
            <View style={styles.features}>
                {PLAN_FEATURES.map((feature) => {
                    const included = plan.features.includes(feature);
                    return (
                        <View key={feature} style={styles.feature} accessible accessibilityLabel={`${t(`billing.feature.${feature}` as MobileI18nKey)}: ${t(included ? 'billing.plans.included' : 'billing.plans.notIncluded')}`}>
                            <Ionicons
                                name={included ? 'checkmark-circle' : 'remove-circle-outline'}
                                size={16}
                                color={included ? colors.tone.success.fg : colors.text.tertiary}
                            />
                            <Text style={[styles.featureText, included ? null : styles.featureOff]}>{t(`billing.feature.${feature}` as MobileI18nKey)}</Text>
                        </View>
                    );
                })}
            </View>
            {note ? <Text style={styles.muted}>{note}</Text> : null}
            {action ? (
                <Button
                    title={action.title}
                    onPress={action.onPress}
                    loading={action.loading}
                    variant={action.variant ?? 'outline'}
                    fullWidth
                    testID={`billing-plan-${plan.code}-action`}
                />
            ) : null}
        </Card>
    );
}

/** An invoice in a list: number, plan and amount, status. */
export function InvoiceRow({ invoice, view, plans, tz, onPress }: {
    invoice: InvoiceSummary;
    view: InvoiceView;
    plans: PlanNames[];
    tz?: string | null;
    onPress: () => void;
}) {
    const { t } = useLanguage();
    const status = INVOICE_VIEW[view];
    return (
        <ListRow
            icon="document-text-outline"
            iconTone={status.tone}
            title={invoice.number}
            subtitle={[planNameByCode(invoice.plan_code, plans, t), formatTyiyn(invoice.total_tyiyn, t), dateText(invoice.issued_at, tz, t)].filter(Boolean).join(' · ')}
            trailing={<StatusPill label={t(status.key)} tone={status.tone} />}
            onPress={onPress}
            numberOfLines={2}
            testID={`billing-invoice-${invoice.id}`}
        />
    );
}

const styles = StyleSheet.create({
    usage: { gap: space.xs },
    usageHead: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
    /** «лимит исчерпан до 1 января 2027» goes under the label where the line has no room for both. */
    usageHeadLong: { flexWrap: 'wrap', rowGap: 0 },
    usageLabel: { ...typeScale.callout, color: colors.text.secondary, flexShrink: 1 },
    usageValue: { ...typeScale.bodyStrong, color: colors.text.primary },
    over: { color: colors.tone.danger.fg },
    track: { height: 8, borderRadius: radii.pill, backgroundColor: colors.fill.track, overflow: 'hidden' },
    fill: { height: 8, borderRadius: radii.pill },
    plan: { gap: space.sm },
    planHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    planName: { ...typeScale.headline, color: colors.text.primary, flexShrink: 1 },
    price: { ...typeScale.metric, color: colors.text.primary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    planLines: { gap: space.xxs },
    line: { ...typeScale.callout, color: colors.text.primary },
    features: { gap: space.xs },
    feature: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    featureText: { ...typeScale.callout, color: colors.text.primary, flexShrink: 1 },
    featureOff: { color: colors.text.tertiary },
});
