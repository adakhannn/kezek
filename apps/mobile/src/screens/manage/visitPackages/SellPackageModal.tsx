import { useContext, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import EmptyState from '../../../components/ui/EmptyState';
import ErrorState from '../../../components/ui/ErrorState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import { RadioRow } from '../../../components/ui/SelectionRow';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { layout, radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { getApiErrorStatus, getErrorMessage } from '../../../lib/errors';
import { planErrorMessage } from '../billing/planErrors';
import { formatMoney } from '../opsKit/money';
import { ui } from '../opsKit/ui';
import { useBusinessSections } from '../sections/useBusinessSections';
import {
    fetchPlans,
    invalidatePackageQueries,
    newSaleKey,
    planName,
    planTerms,
    saleBranches,
    sellPackage,
    type SalePaymentMethod,
} from './visitPackagesData';

const SALE_METHODS: { key: SalePaymentMethod; label: 'finance.payment.cash' | 'finance.payment.card' | 'finance.payment.transfer' }[] = [
    { key: 'cash', label: 'finance.payment.cash' },
    { key: 'card', label: 'finance.payment.card' },
    { key: 'transfer', label: 'finance.payment.transfer' },
];

/** The website's "Sell a package" dialog (QuickDesk, an existing client): one active package type for this client. */
export default function SellPackageModal({
    bizId,
    visible,
    clientId,
    clientName,
    clientPhone,
    clientEmail,
    branches,
    defaultBranchId,
    onClose,
}: {
    bizId: string;
    visible: boolean;
    clientId: string;
    clientName: string;
    /** The confirmed contact the client was found by (QuickDesk search). */
    clientPhone?: string | null;
    clientEmail?: string | null;
    /** The active branches of the business; with more than one the sale asks which branch took the money. */
    branches: { id: string; name: string }[];
    /** The branch picked on the desk, preselected when the plan is sold there. */
    defaultBranchId?: string;
    onClose: () => void;
}) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [planId, setPlanId] = useState('');
    // How the client paid for a priced plan (a prepayment); a discount card takes no money.
    const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>('cash');
    const [branchId, setBranchId] = useState('');
    const [selling, setSelling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // One key per sale attempt (API-11): a retry after a lost answer cannot sell a second package.
    const saleKey = useRef<{ attempt: string; key: string } | null>(null);
    const plans = useQuery({
        queryKey: ['manage-visit-plans', bizId],
        queryFn: fetchPlans,
        enabled: visible,
        // The sale is made at the plan's current price: read it fresh each time the dialog opens (M2).
        staleTime: 0,
    });
    // The money of a prepaid package is counted in «Финансы»: while the section is off only discount cards are sold.
    const financeIsOff = useBusinessSections(visible ? { bizId } : null).isOff('finance');
    const onSale = (plans.data ?? []).filter((plan) => plan.is_active);
    const active = financeIsOff ? onSale.filter((plan) => plan.price == null) : onSale;
    const hiddenPrepaid = active.length < onSale.length;
    const selectedPlan = active.find((plan) => plan.id === planId) ?? null;
    const priced = selectedPlan?.price != null;
    const branchChoices = saleBranches(branches, selectedPlan);

    useEffect(() => {
        if (!visible) return;
        setError(null);
        setSelling(false);
        setPaymentMethod('cash');
        // A plan picked last time may be deactivated by now (L2): start from the list as it is.
        setPlanId('');
        saleKey.current = null;
    }, [visible]);
    useEffect(() => {
        if (active.length > 0 && !active.some((plan) => plan.id === planId)) setPlanId(active[0].id);
    }, [active, planId]);
    useEffect(() => {
        if (branchChoices.some((branch) => branch.id === branchId)) return;
        if (branchChoices.length === 1) setBranchId(branchChoices[0].id);
        else setBranchId(branchChoices.some((branch) => branch.id === defaultBranchId) ? defaultBranchId ?? '' : '');
    }, [branchChoices, branchId, defaultBranchId]);

    const close = () => {
        // Android back must not close the dialog mid-sale (L3): a reopened dialog would get a new key.
        if (!selling) onClose();
    };

    const submit = async () => {
        if (!selectedPlan) {
            showToast(t('ops.packages.sell.selectPlan'), 'error');
            return;
        }
        if (branchChoices.length > 1 && !branchId) {
            setError(t('ops.packages.sell.selectBranch'));
            return;
        }
        // A new key when the plan, the payment method or the branch changes: the server would replay the first sale otherwise.
        const attempt = [selectedPlan.id, priced ? paymentMethod : '', branchId].join(':');
        if (saleKey.current?.attempt !== attempt) saleKey.current = { attempt, key: newSaleKey() };
        setSelling(true);
        setError(null);
        try {
            await sellPackage(bizId, clientId, selectedPlan.id, saleKey.current.key, {
                paymentMethod: priced ? paymentMethod : undefined,
                branchId: branchId || null,
                expectedPrice: selectedPlan.price ?? null,
                clientPhone,
                clientEmail,
            });
            saleKey.current = null;
            invalidatePackageQueries(queryClient);
            showToast(t('ops.packages.sell.success'), 'success');
            onClose();
        } catch (sellError) {
            // A 409 is final for this attempt (the price changed, the key went to another sale): the next
            // tap is a new attempt with a new key, against the plans as they are now (M7).
            if (getApiErrorStatus(sellError) === 409) {
                saleKey.current = null;
                void plans.refetch();
            }
            // Selling packages needs the Salon plan or higher (403 plan_feature_required).
            setError(planErrorMessage(sellError, t) ?? getErrorMessage(sellError, t('ops.packages.sell.failed'), t));
        } finally {
            setSelling(false);
        }
    };

    const insets = useContext(SafeAreaInsetsContext);
    const confirmTitle = selling
        ? t('ops.packages.sell.selling')
        : priced && selectedPlan?.price != null
          ? t('ops.packages.sell.confirmPrice', { price: formatMoney(selectedPlan.price, t) })
          : t('ops.packages.sell.confirm');

    return (
        <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel={t('ops.packages.sell.cancel')} />
                <View style={[styles.sheet, { paddingBottom: space.lg + (insets?.bottom ?? 0) }]}>
                    <View style={styles.handle} />
                    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} testID="sell-package-modal">
                        <View style={styles.head}>
                            <Text style={styles.title} accessibilityRole="header">{t('ops.packages.sell.title')}</Text>
                            <Text style={ui.muted}>{t('ops.packages.sell.clientLabel')}: {clientName}</Text>
                        </View>
                        {plans.isLoading ? <SkeletonList rows={2} avatar={false} /> : null}
                        {plans.error && !plans.data ? (
                            <ErrorState compact title={t('ops.packages.loadError')} onRetry={() => void plans.refetch()} testID="sell-plans-error" />
                        ) : null}
                        {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                        {hiddenPrepaid ? <FeedbackBanner variant="info" message={t('sections.financeSale')} compact /> : null}
                        {!plans.isLoading && !plans.error && active.length === 0 && !hiddenPrepaid ? (
                            <EmptyState compact icon="pricetags-outline" title={t('ops.packages.sell.noPlansTitle')} message={t('ops.packages.sell.noPlans')} />
                        ) : null}
                        {active.length > 0 ? (
                            <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={t('ops.packages.sell.choosePlan')} testID="sell-plan">
                                <Text style={ui.overline}>{t('ops.packages.sell.choosePlan')}</Text>
                                {active.map((plan) => (
                                    <RadioRow
                                        key={plan.id}
                                        label={planName(plan, locale)}
                                        hint={planTerms(plan, t)}
                                        selected={plan.id === planId}
                                        onSelect={() => setPlanId(plan.id)}
                                        disabled={selling}
                                        testID={`sell-plan-${plan.id}`}
                                    />
                                ))}
                            </View>
                        ) : null}
                        {selectedPlan && branchChoices.length > 1 ? (
                            <View style={styles.choices}>
                                <Text style={ui.overline}>{t('ops.packages.sell.branch')}</Text>
                                <ChipGroup
                                    layout="wrap"
                                    options={branchChoices.map((branch) => ({ key: branch.id, label: branch.name }))}
                                    value={branchId || null}
                                    onChange={setBranchId}
                                    accessibilityLabel={t('ops.packages.sell.branch')}
                                    disabled={selling}
                                    testID="sell-branch"
                                />
                            </View>
                        ) : null}
                        {priced ? (
                            <View style={styles.choices}>
                                <Text style={ui.overline}>{t('ops.packages.sell.paymentMethod')}</Text>
                                <ChipGroup
                                    layout="wrap"
                                    options={SALE_METHODS.map((method) => ({ key: method.key, label: t(method.label) }))}
                                    value={paymentMethod}
                                    onChange={setPaymentMethod}
                                    accessibilityLabel={t('ops.packages.sell.paymentMethod')}
                                    disabled={selling}
                                    testID="sell-payment"
                                />
                                {paymentMethod === 'transfer' ? <Text style={ui.muted}>{t('finance.payment.transferHint')}</Text> : null}
                            </View>
                        ) : null}
                    </ScrollView>
                    <View style={styles.buttons}>
                        <View style={styles.cancel}>
                            <Button title={t('ops.packages.sell.cancel')} onPress={close} variant="outline" size="lg" disabled={selling} fullWidth />
                        </View>
                        <View style={styles.confirm}>
                            <Button
                                title={confirmTitle}
                                onPress={() => void submit()}
                                size="lg"
                                loading={selling}
                                disabled={plans.isLoading || selling || active.length === 0}
                                fullWidth
                                testID="sell-confirm"
                            />
                        </View>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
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
    content: { gap: space.lg },
    head: { gap: space.xs },
    title: { ...typeScale.headline, color: colors.text.primary },
    choices: { gap: space.xs },
    buttons: { flexDirection: 'row', gap: space.md },
    cancel: { flex: 1 },
    confirm: { flex: 1 },
});
