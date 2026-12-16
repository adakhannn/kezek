import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import { DateField } from '../../components/ui/DateTimeFields';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import Section from '../../components/ui/Section';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import StatTile, { StatGrid } from '../../components/ui/StatTile';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { getErrorMessage } from '../../lib/errors';
import { financeLoadErrorMessage } from './errors';
import PayoutList, { PAYOUT_KIND_LABEL, PAYOUT_METHOD_LABEL } from '../manage/finance/PayoutList';
import {
    fetchStaffPayouts,
    financePeriodRange,
    newPayoutKey,
    payoutQueryKeys,
    PAYOUT_KINDS,
    payoutFormError,
    payoutPayload,
    recordStaffPayout,
    type PayoutForm,
    type PayoutMethod,
} from '../manage/finance/payoutsData';
import type { FinancePeriod } from '../manage/finance/financeData';
import { addDaysToDate, todayInTz } from '../manage/opsKit/dates';
import { formatMoney } from '../manage/opsKit/money';

const METHODS: PayoutMethod[] = ['cash', 'card', 'transfer'];

/**
 * «Выплаты» of one master on the owner's master statistics (the website's StaffPayoutsSection):
 * «Начислено», «Выплачено» and «К выплате» of the shown period, the records of the period and the
 * «Записать выплату» form. The ledger is append-only: a mistake is fixed with a correction.
 */
export default function StaffPayoutsSection({ bizId, staffId, period, date, timeZone, readOnly = false, owed }: {
    bizId: string;
    staffId: string;
    period: FinancePeriod;
    /** The shown day anchor (YYYY-MM-DD); '' until the server named the period. */
    date: string;
    timeZone?: string | null;
    /** «Финансы» are off: the records can be read, nothing is added. */
    readOnly?: boolean;
    /** Opened from «Разделы»: the form starts with the debt; the owner still saves it himself. */
    owed?: number;
}) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const range = financePeriodRange(period, date);
    const query = useQuery({
        queryKey: payoutQueryKeys.staff(bizId, staffId, range.dateFrom, range.dateTo),
        queryFn: () => fetchStaffPayouts(staffId, range),
        enabled: !!date,
        placeholderData: keepPreviousData,
    });
    const [formOpen, setFormOpen] = useState(!!owed && owed > 0);
    const money = (value: number) => formatMoney(value, t);
    // A failed load of another period never shows the previous period's figures as this one's.
    const failed = !!query.error && (!query.data || query.isPlaceholderData);
    const report = failed ? undefined : query.data;

    return (
        <Section
            title={t('finance.payouts.title')}
            caption={t('finance.payouts.description')}
            testID="staff-payouts"
        >
            {query.isLoading && !report ? (
                <StatGrid>
                    <SkeletonBlock height={84} radius={16} />
                    <SkeletonBlock height={84} radius={16} />
                    <SkeletonBlock height={84} radius={16} />
                </StatGrid>
            ) : failed ? (
                <ErrorState
                    compact
                    title={t('finance.payouts.failed')}
                    message={financeLoadErrorMessage(query.error, '', t)}
                    onRetry={() => void query.refetch()}
                />
            ) : report ? (
                <StatGrid>
                    <StatTile label={t('finance.payouts.accrued')} value={money(report.totals.accrued)} testID="staff-payouts-accrued" />
                    <StatTile label={t('finance.payouts.paid')} value={money(report.totals.paid)} testID="staff-payouts-paid" />
                    <StatTile
                        label={t('finance.payouts.toPay')}
                        value={money(report.totals.outstanding)}
                        tone={report.totals.outstanding > 0 ? 'success' : undefined}
                        testID="staff-payouts-to-pay"
                    />
                </StatGrid>
            ) : null}
            {report && report.totals.openShifts > 0 ? <Text style={styles.warning}>{t('finance.payouts.openShifts')}</Text> : null}

            {readOnly ? null : formOpen ? (
                <PayoutFormCard
                    staffId={staffId}
                    timeZone={timeZone}
                    owed={owed}
                    onCancel={() => setFormOpen(false)}
                    onSaved={() => {
                        setFormOpen(false);
                        void queryClient.invalidateQueries({ queryKey: payoutQueryKeys.business(bizId) });
                    }}
                />
            ) : (
                <Button
                    title={t('finance.payouts.record')}
                    onPress={() => setFormOpen(true)}
                    variant="outline"
                    fullWidth
                    testID="staff-payouts-record"
                />
            )}

            {report ? (
                <>
                    <Text style={styles.overline} accessibilityRole="header">{t('finance.payouts.history')}</Text>
                    <PayoutList payouts={report.payouts} timeZone={timeZone} showAuthor testID="staff-payouts-list" />
                </>
            ) : null}
        </Section>
    );
}

/** The «Записать выплату» form: kind, amount, method, reason (required for a correction) and date. */
function PayoutFormCard({ staffId, timeZone, owed, onCancel, onSaved }: {
    staffId: string;
    timeZone?: string | null;
    owed?: number;
    onCancel: () => void;
    onSaved: () => void;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const today = todayInTz(timeZone);
    const [form, setForm] = useState<PayoutForm>({ kind: 'payout', amount: owed && owed > 0 ? String(owed) : '', method: 'cash', reason: '', date: today });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // One Idempotency-Key per submission of the same form: a retry after a lost answer is recorded
    // once; any change to the form is a new payout and gets a new key.
    const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
    const update = (patch: Partial<PayoutForm>) => { setForm((current) => ({ ...current, ...patch })); setError(null); };
    const isCorrection = form.kind === 'correction';

    const submit = async () => {
        if (saving) return;
        const problem = payoutFormError(form, t);
        if (problem) { setError(problem); return; }
        const body = payoutPayload(form, timeZone);
        const fingerprint = JSON.stringify({ ...body, paidAt: form.date });
        if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: newPayoutKey() };
        setSaving(true);
        setError(null);
        try {
            await recordStaffPayout(staffId, body, attempt.current.key);
            attempt.current = null;
            showToast(t('finance.payouts.saved'), 'success');
            onSaved();
        } catch (saveError) {
            setError(getErrorMessage(saveError, t('finance.payouts.failed'), t));
        } finally {
            setSaving(false);
        }
    };

    return (
        <View style={styles.form} testID="payout-form">
            <Text style={styles.formTitle} accessibilityRole="header">{t('finance.payouts.record')}</Text>
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <View style={styles.block}>
                <Text style={styles.label}>{t('finance.payouts.kind')}</Text>
                <ChipGroup
                    layout="wrap"
                    options={PAYOUT_KINDS.map((kind) => ({ key: kind, label: t(PAYOUT_KIND_LABEL[kind]) }))}
                    value={form.kind}
                    onChange={(kind) => update({ kind })}
                    accessibilityLabel={t('finance.payouts.kind')}
                    disabled={saving}
                    testID="payout-kind"
                />
            </View>
            <FormField
                label={t('finance.payouts.amount')}
                required
                suffix={t('staff.unit.som')}
                value={form.amount}
                onChangeText={(amount) => update({ amount })}
                // A correction may be negative: the plain decimal pad has no minus on iOS.
                keyboardType={isCorrection ? 'numbers-and-punctuation' : 'decimal-pad'}
                placeholder="0"
                accessibilityLabel={`${t('finance.payouts.amount')}, ${t('staff.unit.som')}`}
                editable={!saving}
                containerStyle={styles.flush}
                testID="payout-amount"
            />
            <View style={styles.block}>
                <Text style={styles.label}>{t('finance.payouts.method')}</Text>
                <ChipGroup
                    layout="wrap"
                    options={METHODS.map((method) => ({ key: method, label: t(PAYOUT_METHOD_LABEL[method]) }))}
                    value={form.method}
                    onChange={(method) => update({ method })}
                    accessibilityLabel={t('finance.payouts.method')}
                    disabled={saving}
                    testID="payout-method"
                />
            </View>
            <FormField
                label={t('finance.payouts.reason')}
                required={isCorrection}
                placeholder={isCorrection ? undefined : t('finance.payouts.reasonOptional')}
                value={form.reason}
                onChangeText={(reason) => update({ reason })}
                maxLength={500}
                hint={t('finance.payouts.reasonHint')}
                editable={!saving}
                containerStyle={styles.flush}
                testID="payout-reason"
            />
            <DateField
                label={t('finance.payouts.date')}
                value={form.date}
                onChange={(value) => update({ date: value || today })}
                maxDate={today}
                minDate={addDaysToDate(today, -400)}
                timeZone={timeZone}
                disabled={saving}
                testID="payout-date"
            />
            <Text style={styles.note}>{t('finance.payouts.appendOnly')}</Text>
            <View style={styles.actions}>
                <View style={styles.secondary}>
                    <Button title={t('finance.payouts.cancel')} onPress={onCancel} variant="ghost" disabled={saving} fullWidth />
                </View>
                <View style={styles.primary}>
                    <Button
                        title={saving ? t('finance.payouts.saving') : t('finance.payouts.save')}
                        onPress={() => void submit()}
                        loading={saving}
                        disabled={saving}
                        fullWidth
                        testID="payout-save"
                    />
                </View>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    warning: { ...typeScale.caption, color: colors.tone.warning.fg },
    overline: { ...typeScale.overline, color: colors.text.tertiary },
    form: { backgroundColor: colors.surface.card, borderRadius: radii.lg, padding: space.lg, gap: space.md },
    formTitle: { ...typeScale.headline, color: colors.text.primary },
    block: { gap: space.xs },
    label: { ...typeScale.caption, color: colors.text.secondary },
    flush: { marginBottom: 0 },
    note: { ...typeScale.caption, color: colors.text.tertiary },
    actions: { flexDirection: 'row', gap: space.md },
    secondary: { flex: 1 },
    primary: { flex: 2 },
});
