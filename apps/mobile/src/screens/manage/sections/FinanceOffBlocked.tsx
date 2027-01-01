import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { FinanceObligations } from '@shared-client/sections';

import Button from '../../../components/ui/Button';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { formatYmd } from '../../../utils/format';
import { formatMoney } from '../opsKit/money';

/**
 * Why «Финансы» cannot be switched off now, and where each reason is settled, as on the website (docs/BUSINESS_SECTIONS.md).
 * It only shows: «Записать выплату» opens the form with the sum, the owner records it himself.
 */
export default function FinanceOffBlocked({ finance, visible, onClose, onPay, onPackages, onCertificates }: {
    finance: FinanceObligations | null;
    visible: boolean;
    onClose: () => void;
    onPay: (debt: FinanceObligations['debts'][number]) => void;
    onPackages: () => void;
    onCertificates: () => void;
}) {
    const { t, locale } = useLanguage();
    if (!finance) return null;
    const shifts = finance.open_shifts.map((shift) => `${shift.name} (${formatYmd(shift.date, locale)})`).join(', ');
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <View style={styles.card} testID="finance-off-blocked">
                    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
                        <Text style={styles.title} accessibilityRole="header">{t('sections.financeOpen.title')}</Text>
                        <Text style={styles.text}>{t('sections.financeOpen.intro')}</Text>
                        {shifts ? <Text style={styles.text}>{t('sections.financeOpen.shifts', { list: shifts })}</Text> : null}
                        {finance.debts.length > 0 ? (
                            <View style={styles.block}>
                                <Text style={styles.text}>{t('sections.financeOpen.debts')}</Text>
                                {finance.debts.map((debt) => (
                                    <View key={debt.staff_id} style={styles.block}>
                                        <Text style={styles.strong}>
                                            {`${debt.name}${debt.is_active ? '' : ` (${t('sections.financeOpen.dismissed')})`}: ${formatMoney(debt.amount, t)}`}
                                        </Text>
                                        <Button
                                            title={t('sections.financeOpen.pay')}
                                            onPress={() => onPay(debt)}
                                            variant="outline"
                                            accessibilityLabel={`${t('sections.financeOpen.pay')}: ${debt.name}`}
                                            testID={`finance-off-pay-${debt.staff_id}`}
                                        />
                                    </View>
                                ))}
                                <Text style={styles.note}>{t('sections.financeOpen.debtsHint')}</Text>
                            </View>
                        ) : null}
                        {finance.prepaid_packages > 0 ? (
                            <View style={styles.block}>
                                <Text style={styles.text}>{t('sections.financeOpen.prepaid', { packages: finance.prepaid_packages, visits: finance.prepaid_visits })}</Text>
                                <Button title={t('sections.financeOpen.packages')} onPress={onPackages} variant="outline" testID="finance-off-packages" />
                            </View>
                        ) : null}
                        {finance.certificates > 0 ? (
                            <View style={styles.block}>
                                <Text style={styles.text}>{t('sections.financeOpen.certificates', { count: finance.certificates, amount: formatMoney(finance.certificates_left, t) })}</Text>
                                <Button title={t('sections.financeOpen.openCertificates')} onPress={onCertificates} variant="outline" testID="finance-off-certificates" />
                            </View>
                        ) : null}
                    </ScrollView>
                    <Button title={t('sections.financeOpen.understood')} onPress={onClose} fullWidth testID="finance-off-understood" />
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'center', padding: space.lg, backgroundColor: colors.surface.overlay },
    card: { maxHeight: '85%', backgroundColor: colors.surface.card, borderRadius: radii.xl, padding: space.lg, gap: space.lg },
    content: { gap: space.md },
    block: { gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary },
    text: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary },
    strong: { ...typeScale.bodyStrong, color: colors.text.primary },
    note: { ...typeScale.caption, color: colors.text.tertiary },
});
