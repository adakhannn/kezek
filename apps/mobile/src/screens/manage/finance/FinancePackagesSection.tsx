import { Fragment, useContext, useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInTimeZone } from 'date-fns-tz';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import ErrorState from '../../../components/ui/ErrorState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import Section from '../../../components/ui/Section';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import StatTile, { StatGrid } from '../../../components/ui/StatTile';
import { colors } from '../../../constants/colors';
import { layout, radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import { formatYmd } from '../../../utils/format';
import { formatMoney } from '../opsKit/money';
import type { FinancePeriod } from './financeData';
import {
    canRevertUse,
    cancelledPackageIds,
    fetchPackagesFinance,
    isPackagesFinanceEmpty,
    isValidRevertReason,
    revertPackageUse,
    type PackageUse,
} from './packagesFinanceData';
import { financePeriodRange } from './payoutsData';
import { useBusinessSections } from '../sections/useBusinessSections';
import { invalidatePackageQueries, packageErrorCode, packageRefusalMessage } from '../visitPackages/visitPackagesData';

const USES_SHOWN = 20;
const METHOD_LABEL: Record<string, MobileI18nKey> = {
    cash: 'finance.payment.cash',
    card: 'finance.payment.card',
    transfer: 'finance.payment.transfer',
};

/**
 * «Пакеты визитов: продажи и аванс» in Finance (the website's FinancePackagesSection): «Продажи
 * пакетов» of the period, «Аванс по пакетам (остаток)», the sales and the debited visits with
 * «Отменить списание». A sale is money of the sale day, not service turnover.
 */
export default function FinancePackagesSection({ bizId, period, anchor, branchId, timeZone, usesOnly = false }: {
    bizId: string;
    period: FinancePeriod;
    anchor: string;
    branchId: string;
    timeZone?: string | null;
    /** On the packages screen: only the visits used and their undo, without the sums of the sales. */
    usesOnly?: boolean;
}) {
    const { t, locale } = useLanguage();
    const queryClient = useQueryClient();
    const range = financePeriodRange(period, anchor);
    const query = useQuery({
        queryKey: ['manage-packages-finance', bizId, range.dateFrom, range.dateTo, branchId],
        queryFn: () => fetchPackagesFinance(range, branchId),
        enabled: !!anchor,
        placeholderData: keepPreviousData,
    });
    const [showAll, setShowAll] = useState(false);
    const [reverting, setReverting] = useState<PackageUse | null>(null);
    const money = (value: number) => formatMoney(value, t);
    const tz = resolveBusinessTimeZone(timeZone);
    const day = (iso: string) => (iso ? formatYmd(formatInTimeZone(new Date(iso), tz, 'yyyy-MM-dd'), locale) : '');
    const report = query.data;
    const sectionOff = useBusinessSections({ bizId }).isOff('visit_packages');
    const empty = !report || (usesOnly ? report.uses.length === 0 : isPackagesFinanceEmpty(report));
    // «Пакеты визитов» is switched off and there is nothing to report: no empty block. Money that exists is always shown.
    if (sectionOff && !query.error && empty) return null;

    let body;
    if (query.isLoading && !report) {
        body = (
            <StatGrid>
                <SkeletonBlock height={84} radius={16} />
                <SkeletonBlock height={84} radius={16} />
            </StatGrid>
        );
    } else if (query.error && !report) {
        body = (
            <ErrorState
                compact
                title={t('finance.packages.failed')}
                message={getErrorMessage(query.error, t('staff.checkConnection'), t)}
                onRetry={() => void query.refetch()}
            />
        );
    } else if (!report || empty) {
        body = <EmptyState compact icon="pricetags-outline" title={t('finance.packages.empty')} message={t('finance.packages.emptyHint')} />;
    } else {
        const uses = showAll ? report.uses : report.uses.slice(0, USES_SHOWN);
        // A visit of a cancelled package cannot be returned to it (S4): no «Отменить списание» there.
        const cancelled = cancelledPackageIds(report);
        const method = (value: string | null) => (value && METHOD_LABEL[value] ? t(METHOD_LABEL[value]) : null);
        body = (
            <>
                {usesOnly ? null : <StatGrid>
                    <StatTile
                        icon="pricetags-outline"
                        label={t('finance.packages.sales')}
                        value={money(report.sales.total)}
                        hint={t('finance.packages.salesCount', { count: String(report.sales.count) })}
                        testID="packages-sales"
                    />
                    <StatTile
                        icon="hourglass-outline"
                        tone="accent"
                        label={t('finance.packages.advance')}
                        value={money(report.advanceRemaining)}
                        hint={t('finance.packages.advanceHint', { count: String(report.advancePackages) })}
                        testID="packages-advance"
                    />
                    <StatTile
                        label={`${t('finance.payment.cash')} / ${t('finance.packages.nonCash')}`}
                        value={`${money(report.sales.cash)} / ${money(report.sales.card + report.sales.transfer)}`}
                    />
                    {report.refunds.count > 0 ? (
                        <StatTile
                            icon="return-down-back-outline"
                            tone="warning"
                            label={t('finance.packages.refunds')}
                            value={money(report.refunds.total)}
                            hint={t('finance.packages.refundsHint', { count: String(report.refunds.count), cash: money(report.refunds.cash) })}
                            testID="packages-refunds"
                        />
                    ) : null}
                    {report.expiredUnused > 0 ? (
                        <StatTile label={t('finance.packages.expired')} value={money(report.expiredUnused)} tone="warning" />
                    ) : null}
                </StatGrid>}

                {!usesOnly && report.salesList.length > 0 ? (
                    <>
                        <Text style={styles.overline} accessibilityRole="header">{t('finance.packages.salesList')}</Text>
                        <View style={styles.list} testID="packages-sales-list">
                            {report.salesList.map((sale, index) => (
                                <Fragment key={sale.id || String(index)}>
                                    {index > 0 ? <View style={styles.hairline} /> : null}
                                    <View style={styles.row}>
                                        <View style={styles.top}>
                                            <Text style={styles.strong} numberOfLines={1}>{sale.clientName ?? '—'}</Text>
                                            <Text style={styles.amount}>{money(sale.salePrice)}</Text>
                                        </View>
                                        <Text style={styles.muted}>
                                            {[day(sale.soldAt), sale.planName, method(sale.paymentMethod)].filter(Boolean).join(' · ')}
                                        </Text>
                                    </View>
                                </Fragment>
                            ))}
                        </View>
                    </>
                ) : null}

                {!usesOnly && report.refundsList.length > 0 ? (
                    <>
                        <Text style={styles.overline} accessibilityRole="header">{t('finance.packages.refundsList')}</Text>
                        <View style={styles.list} testID="packages-refunds-list">
                            {report.refundsList.map((refund, index) => (
                                <Fragment key={refund.id || String(index)}>
                                    {index > 0 ? <View style={styles.hairline} /> : null}
                                    <View style={styles.row} testID={`package-refund-${refund.id}`}>
                                        <View style={styles.top}>
                                            <Text style={styles.strong} numberOfLines={1}>{refund.clientName ?? '—'}</Text>
                                            <Text style={styles.amount}>{money(refund.refundAmount)}</Text>
                                        </View>
                                        <Text style={styles.muted}>
                                            {[day(refund.cancelledAt), refund.planName, method(refund.paymentMethod)].filter(Boolean).join(' · ')}
                                        </Text>
                                        {refund.reason || refund.cancelledByName ? (
                                            <Text style={styles.muted}>
                                                {refund.reason ?? ''}
                                                {refund.cancelledByName ? `${refund.reason ? ' ' : ''}(${refund.cancelledByName})` : ''}
                                            </Text>
                                        ) : null}
                                    </View>
                                </Fragment>
                            ))}
                        </View>
                    </>
                ) : null}

                {report.uses.length > 0 ? (
                    <>
                        {usesOnly ? null : <Text style={styles.overline} accessibilityRole="header">{t('finance.packages.uses')}</Text>}
                        <View style={styles.list} testID="packages-uses">
                            {uses.map((use, index) => (
                                <Fragment key={use.id || String(index)}>
                                    {index > 0 ? <View style={styles.hairline} /> : null}
                                    <View style={styles.row} testID={`package-use-${use.id}`}>
                                        <View style={styles.top}>
                                            <Text style={[styles.strong, use.revertedAt ? styles.reverted : null]} numberOfLines={1}>{use.clientName ?? '—'}</Text>
                                            {use.visitAmount != null ? (
                                                <Text style={[styles.amount, use.revertedAt ? styles.reverted : null]}>{money(use.visitAmount)}</Text>
                                            ) : null}
                                        </View>
                                        <Text style={styles.muted}>
                                            {[day(use.usedAt), use.planName, t(use.prepaid ? 'finance.packages.prepaid' : 'finance.packages.discountCard')].filter(Boolean).join(' · ')}
                                        </Text>
                                        {use.revertedAt ? (
                                            <Text style={styles.muted}>
                                                {t('finance.packages.reverted', { reason: use.revertReason ?? '' })}
                                                {use.revertedByName ? ` (${use.revertedByName})` : ''}
                                            </Text>
                                        ) : !canRevertUse(use, cancelled) ? null : (
                                            <View style={styles.revert}>
                                                <Button
                                                    title={t('finance.packages.revert')}
                                                    onPress={() => setReverting(use)}
                                                    variant="ghost"
                                                    size="sm"
                                                    accessibilityLabel={`${t('finance.packages.revert')}: ${use.clientName ?? ''}`}
                                                    testID={`package-use-revert-${use.id}`}
                                                />
                                            </View>
                                        )}
                                    </View>
                                </Fragment>
                            ))}
                        </View>
                        {report.uses.length > USES_SHOWN ? (
                            <Button
                                title={showAll ? t('finance.packages.showLess') : t('finance.packages.showAll', { count: String(report.uses.length) })}
                                onPress={() => setShowAll((value) => !value)}
                                variant="outline"
                                fullWidth
                            />
                        ) : null}
                    </>
                ) : null}
            </>
        );
    }

    return (
        <Section title={t(usesOnly ? 'finance.packages.uses' : 'finance.packages.title')} caption={usesOnly ? undefined : t('finance.packages.description')} testID="finance-packages">
            {body}
            <RevertUseModal
                bizId={bizId}
                use={reverting}
                onClose={() => setReverting(null)}
                onReverted={() => {
                    setReverting(null);
                    // A reverted use changes the sold list, the totals and the cash report too (M8).
                    invalidatePackageQueries(queryClient);
                }}
            />
        </Section>
    );
}

/** «Отменить списание»: the reason is required (3–500 characters); the server refuses a visit in a closed shift. */
function RevertUseModal({ bizId, use, onClose, onReverted }: { bizId: string; use: PackageUse | null; onClose: () => void; onReverted: () => void }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const insets = useContext(SafeAreaInsetsContext);
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setReason('');
        setError(null);
        setSaving(false);
    }, [use?.id]);

    const submit = async () => {
        if (!use || saving) return;
        if (!isValidRevertReason(reason)) { setError(t('finance.packages.revertPrompt')); return; }
        setSaving(true);
        setError(null);
        try {
            await revertPackageUse(bizId, use.id, reason);
            showToast(t('finance.packages.revertedOk'), 'success');
            onReverted();
        } catch (revertError) {
            // The package was cancelled meanwhile (409 PACKAGE_CANCELLED): say so and refresh, so the button goes away.
            if (packageErrorCode(revertError) === 'PACKAGE_CANCELLED') invalidatePackageQueries(queryClient);
            // A visit already in a closed shift: the server's own message says so (400).
            setError(packageRefusalMessage(revertError, t) ?? getErrorMessage(revertError, t('finance.packages.revertFailed'), t));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal visible={!!use} animationType="slide" transparent onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={saving ? undefined : onClose} accessibilityRole="button" accessibilityLabel={t('finance.packages.revertKeep')} />
                <View style={[styles.sheet, { paddingBottom: space.lg + (insets?.bottom ?? 0) }]}>
                    <View style={styles.handle} />
                    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="revert-use-modal">
                        <Text style={styles.title} accessibilityRole="header">{t('finance.packages.revert')}</Text>
                        {use ? <Text style={styles.muted}>{[use.clientName, use.planName].filter(Boolean).join(' · ')}</Text> : null}
                        {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                        <FormField
                            label={t('finance.packages.revertReason')}
                            required
                            value={reason}
                            onChangeText={(value) => { setReason(value); setError(null); }}
                            maxLength={500}
                            hint={t('finance.packages.revertPrompt')}
                            editable={!saving}
                            autoFocus
                            testID="revert-use-reason"
                        />
                    </ScrollView>
                    <View style={styles.buttons}>
                        <View style={styles.cancel}>
                            <Button title={t('finance.packages.revertKeep')} onPress={onClose} variant="outline" size="lg" disabled={saving} fullWidth />
                        </View>
                        <View style={styles.confirm}>
                            <Button
                                title={t('finance.packages.revert')}
                                onPress={() => void submit()}
                                size="lg"
                                variant="danger"
                                loading={saving}
                                disabled={saving}
                                fullWidth
                                testID="revert-use-confirm"
                            />
                        </View>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overline: { ...typeScale.overline, color: colors.text.tertiary },
    list: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg },
    hairline: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border.subtle },
    row: { paddingVertical: space.md, gap: space.xxs },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    strong: { ...typeScale.bodyStrong, color: colors.text.primary, flex: 1 },
    amount: { ...typeScale.bodyStrong, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    reverted: { color: colors.text.tertiary, textDecorationLine: 'line-through' },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    revert: { alignItems: 'flex-start' },
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '85%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.xxl,
        borderTopRightRadius: radii.xxl,
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        gap: space.lg,
    },
    handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: radii.pill, backgroundColor: colors.fill.track },
    content: { gap: space.md },
    title: { ...typeScale.headline, color: colors.text.primary },
    buttons: { flexDirection: 'row', gap: space.md },
    cancel: { flex: 1 },
    confirm: { flex: 1 },
});
