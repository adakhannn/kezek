import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField, { FieldGroup } from '../../../components/ui/FormField';
import { KeyValueRow } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import Section from '../../../components/ui/Section';
import { CheckboxRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { translatePlural, useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import {
    acceptOffer,
    aiPlanLines,
    formatCount,
    billingErrorCode,
    billingErrorMessage,
    billingKeys,
    buyerFormErrors,
    fetchBillingOverview,
    firstChooseStep,
    formatSom,
    issueInvoice,
    planName,
    planPrice,
    saveBuyer,
    type BillingOverview,
    type BillingPlan,
    type BuyerErrors,
    type BuyerForm,
    type ChooseStep,
} from './billingData';
import { dateText } from './billingUi';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageBillingChoose'>;

/**
 * The owner's choice of a plan (TARIFFS §3, §6а): the buyer (ИП or organization: name, ИНН, address),
 * then the terms shown before payment (price, period, tax, grace period and refund) with the offer
 * accepted by an unchecked box, then the invoice.
 */
export default function ManageBillingChooseScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBillingChoose'>>();
    const { t } = useLanguage();
    const query = useQuery({ queryKey: billingKeys.overview(params.bizId), queryFn: () => fetchBillingOverview(params.bizId) });

    if (query.isLoading) return <ScreenSkeleton testID="billing-choose-loading" />;
    if (query.error || !query.data) return <LoadError screen title={t('billing.error.load')} onRetry={() => void query.refetch()} />;
    const plan = query.data.plans.find((item) => item.code === params.planCode);
    if (!plan) return <LoadError screen title={t('billing.choose.planMissing')} onRetry={() => navigation.goBack()} />;
    return <ChooseFlow data={query.data} plan={plan} onRefetch={() => query.refetch()} />;
}

function ChooseFlow({ data, plan, onRefetch }: { data: BillingOverview; plan: BillingPlan; onRefetch: () => Promise<unknown> }) {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBillingChoose'>>();
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const buyer = data.entitlements?.subscription?.buyer ?? null;
    const [step, setStep] = useState<ChooseStep>(() => firstChooseStep(data));
    const [form, setForm] = useState<BuyerForm>({
        legal_name: buyer?.legal_name ?? '',
        inn: buyer?.inn ?? '',
        address: buyer?.address ?? '',
    });
    const [errors, setErrors] = useState<BuyerErrors>({});
    const [agreed, setAgreed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const cycle = params.cycle;
    const price = planPrice(plan, cycle);
    const offerAccepted = data.offer?.accepted === true;
    const status = data.entitlements?.status;
    const paid = status === 'active' || status === 'past_due';
    const current = data.plans.find((item) => item.code === data.entitlements?.plan?.code);
    // Whole days left of the trial, as the server carries them into the paid period.
    const trialEndsAt = status === 'trialing' ? Date.parse(data.entitlements?.subscription?.trial_ends_at ?? '') : NaN;
    const trialDaysCarried = Number.isFinite(trialEndsAt) ? Math.max(0, Math.floor((trialEndsAt - Date.now()) / 86_400_000)) : 0;
    // The plan would not fit what the business already has: nothing is removed, adding is blocked.
    const usage = data.entitlements?.usage;
    const staffOver = usage && plan.max_active_staff !== null && usage.active_staff > plan.max_active_staff ? usage.active_staff : 0;
    const branchesOver = usage && usage.branches > plan.max_branches ? usage.branches : 0;
    const upgrade = paid && current !== undefined && current.code !== plan.code && plan.price_month_som > current.price_month_som;
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };

    // A buyer read later (after a refetch) fills an untouched form.
    useEffect(() => {
        if (!buyer) return;
        setForm((value) => (value.legal_name || value.inn || value.address ? value : {
            legal_name: buyer.legal_name ?? '', inn: buyer.inn ?? '', address: buyer.address ?? '',
        }));
    }, [buyer]);

    const refresh = () => queryClient.invalidateQueries({ queryKey: billingKeys.overview(params.bizId) });

    const submitBuyer = async () => {
        const found = buyerFormErrors(form);
        setErrors(found);
        setError(null);
        if (Object.keys(found).length > 0) return;
        setSaving(true);
        try {
            await saveBuyer(params.bizId, form);
            await refresh();
            setStep('offer');
        } catch (cause) {
            setError(billingErrorMessage(cause, t('billing.error.save'), t));
        } finally {
            setSaving(false);
        }
    };

    const submitInvoice = async () => {
        if (!offerAccepted && !agreed) {
            setError(t('billing.offer.required'));
            return;
        }
        setError(null);
        setSaving(true);
        try {
            if (!offerAccepted) {
                if (!data.offer?.version) throw new Error(t('billing.error.unavailable'));
                await acceptOffer(params.bizId, data.offer.version);
            }
            const result = await issueInvoice(params.bizId, plan.code, cycle);
            await refresh();
            if (result.reused) showToast(t('billing.choose.reused'), 'info');
            navigation.replace('ManageBillingInvoice', { ...routeParams, invoiceId: result.invoice.id });
        } catch (cause) {
            const code = billingErrorCode(cause);
            if (code === 'buyer_missing') setStep('buyer');
            if (code === 'offer_outdated' || code === 'offer_not_accepted') {
                setAgreed(false);
                await onRefetch();
            }
            setError(billingErrorMessage(cause, t('billing.choose.error'), t));
        } finally {
            setSaving(false);
        }
    };

    const open = async (url: string | null) => {
        if (!url) return;
        try {
            await Linking.openURL(url);
        } catch {
            showToast(t('billing.offer.openError'), 'error');
        }
    };

    const summary = t('billing.choose.summary', {
        plan: planName(plan, t.locale),
        period: t(cycle === 'year' ? 'billing.terms.periodYear' : 'billing.terms.periodMonth'),
    });

    if (step === 'buyer') {
        return (
            <Screen
                keyboard
                testID="billing-choose-buyer"
                footer={<ActionBar primary={{ title: t('billing.buyer.next'), onPress: () => void submitBuyer(), loading: saving, testID: 'billing-buyer-next' }} />}
            >
                <ScreenIntro>{summary}</ScreenIntro>
                {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                <FieldGroup title={t('billing.buyer.title')} caption={t('billing.buyer.caption')}>
                    <FormField
                        label={t('billing.buyer.legalName')}
                        required
                        value={form.legal_name}
                        onChangeText={(legal_name) => setForm((value) => ({ ...value, legal_name }))}
                        error={errors.legal_name ? t(errors.legal_name) : undefined}
                        maxLength={300}
                        testID="billing-buyer-name"
                    />
                    <FormField
                        label={t('billing.buyer.inn')}
                        required
                        hint={t('billing.buyer.innHint')}
                        value={form.inn}
                        onChangeText={(inn) => setForm((value) => ({ ...value, inn: inn.replace(/\D/g, '') }))}
                        error={errors.inn ? t(errors.inn) : undefined}
                        keyboardType="number-pad"
                        maxLength={14}
                        testID="billing-buyer-inn"
                    />
                    <FormField
                        label={t('billing.buyer.address')}
                        required
                        value={form.address}
                        onChangeText={(address) => setForm((value) => ({ ...value, address }))}
                        error={errors.address ? t(errors.address) : undefined}
                        maxLength={500}
                        multiline
                        testID="billing-buyer-address"
                    />
                </FieldGroup>
            </Screen>
        );
    }

    const tax = data.tax_profile;
    const graceDays = data.terms?.grace_days ?? 7;
    const refundDays = data.terms?.refund_days ?? 14;

    return (
        <Screen
            testID="billing-choose-terms"
            footer={(
                <ActionBar
                    primary={{
                        title: t('billing.choose.issue'),
                        onPress: () => void submitInvoice(),
                        loading: saving,
                        disabled: !offerAccepted && !agreed,
                        testID: 'billing-issue',
                    }}
                />
            )}
        >
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}

            <Section title={t('billing.terms.title')} gap={space.sm}>
                <Card variant="plain" padding="md" style={styles.card}>
                    <KeyValueRow label={t('billing.terms.plan')} value={planName(plan, t.locale)} />
                    <KeyValueRow label={t('billing.terms.period')} value={t(cycle === 'year' ? 'billing.terms.periodYear' : 'billing.terms.periodMonth')} />
                    <KeyValueRow label={t('billing.terms.price')} value={formatSom(price, t)} emphasis testID="billing-terms-price" />
                    <KeyValueRow
                        label={t('billing.terms.tax')}
                        value={tax?.mode === 'vat_included'
                            ? t('billing.terms.taxVat', { vat: tax.vat_percent ?? 0, st: tax.sales_tax_percent ?? 0 })
                            : t('billing.terms.taxNone')}
                    />
                </Card>
            </Section>

            <Section title={t('billing.terms.includesTitle')} gap={space.sm}>
                <Card variant="plain" padding="md" style={styles.card}>
                    <Text style={styles.text}>
                        {t('billing.terms.limits', {
                            staff: plan.max_active_staff === null ? t('billing.plans.unlimited') : formatCount(plan.max_active_staff, t),
                            branches: formatCount(plan.max_branches, t),
                            whatsapp: plan.whatsapp_monthly_quota > 0 ? formatCount(plan.whatsapp_monthly_quota, t) : t('billing.plans.notIncluded'),
                        })}
                    </Text>
                    {aiPlanLines(plan, t).map((line) => <Text key={line} style={styles.text}>{line}</Text>)}
                    <Text style={styles.text} testID="billing-choose-weekly-digest">{t('billing.plans.weeklyDigest')}</Text>
                    <Text style={styles.muted}>{t('billing.plans.includes')}</Text>
                    <Text style={styles.muted}>{t('billing.plans.sectionsNote')}</Text>
                </Card>
            </Section>

            <Section title={t('billing.terms.rulesTitle')} gap={space.sm}>
                <Card variant="plain" padding="md" style={styles.card}>
                    <Text style={styles.text}>{t('billing.terms.start')}</Text>
                    {upgrade ? <Text style={styles.text}>{t('billing.terms.upgrade')}</Text> : null}
                    {staffOver ? (
                        <Text style={styles.text} testID="billing-terms-staff-over">
                            {t('billing.terms.staffOver', { limit: String(plan.max_active_staff), count: String(staffOver) })}
                        </Text>
                    ) : null}
                    {branchesOver ? (
                        <Text style={styles.text} testID="billing-terms-branches-over">
                            {t('billing.terms.branchesOver', { limit: String(plan.max_branches), count: String(branchesOver) })}
                        </Text>
                    ) : null}
                    {trialDaysCarried > 0 ? (
                        <Text style={styles.text} testID="billing-terms-trial-carry">
                            {t('billing.terms.trialCarry', { days: translatePlural(t, 'common.days', trialDaysCarried) })}
                        </Text>
                    ) : null}
                    <Text style={styles.text}>{t('billing.terms.grace', { days: translatePlural(t, 'common.days', graceDays) })}</Text>
                    <Text style={styles.text}>{t('billing.terms.refund', { days: translatePlural(t, 'common.days', refundDays) })}</Text>
                </Card>
            </Section>

            <Section
                title={t('billing.buyer.title')}
                actionLabel={t('billing.buyer.edit')}
                onAction={() => { setError(null); setStep('buyer'); }}
                gap={space.sm}
            >
                <Card variant="plain" padding="md" style={styles.card}>
                    <Text style={styles.text} testID="billing-terms-buyer">{form.legal_name || buyer?.legal_name || ''}</Text>
                    <Text style={styles.muted}>{`${t('billing.buyer.inn')}: ${form.inn || buyer?.inn || ''}`}</Text>
                    <Text style={styles.muted}>{form.address || buyer?.address || ''}</Text>
                </Card>
            </Section>

            <Section title={t('billing.offer.title')} gap={space.sm}>
                <Card variant="plain" padding="md" style={styles.card}>
                    {offerAccepted ? (
                        <Text style={styles.text} testID="billing-offer-accepted">
                            {t('billing.offer.accepted', { version: data.offer.version ?? '', date: dateText(data.offer.accepted_at, params.tz, t) })}
                        </Text>
                    ) : (
                        <CheckboxRow
                            label={t('billing.offer.accept')}
                            checked={agreed}
                            onChange={setAgreed}
                            testID="billing-offer-checkbox"
                        />
                    )}
                    <View style={styles.links}>
                        {data.offer?.url ? (
                            <Button title={t('billing.offer.offerLink')} onPress={() => void open(data.offer.url)} variant="ghost" size="sm" testID="billing-offer-link" />
                        ) : null}
                        {data.offer?.tariff_rules_url ? (
                            <Button title={t('billing.offer.rulesLink')} onPress={() => void open(data.offer.tariff_rules_url)} variant="ghost" size="sm" testID="billing-rules-link" />
                        ) : null}
                    </View>
                </Card>
            </Section>
        </Screen>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.sm },
    text: { ...typeScale.body, color: colors.text.primary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    links: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
