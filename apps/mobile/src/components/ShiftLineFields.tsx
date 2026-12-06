import { forwardRef } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';

import ChipGroup from './ui/ChipGroup';
import FormField from './ui/FormField';
import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import { MANUAL_PAYMENT_METHODS, PAYMENT_METHOD_LABEL, type ManualPaymentMethod, type ShiftPaymentMethod } from '../lib/shiftLine';

type PaymentMethodFieldProps = {
    value: ShiftPaymentMethod;
    onChange: (value: ManualPaymentMethod) => void;
    disabled?: boolean;
    testID?: string;
};

/**
 * «Способ оплаты» of a shift line: Наличные / Карта / Перевод as chips. A line the server marked as a
 * package visit shows «Пакет» read-only, as on the website.
 */
export function PaymentMethodField({ value, onChange, disabled, testID = 'shift-line-payment' }: PaymentMethodFieldProps) {
    const { t } = useLanguage();
    return (
        <View style={styles.block}>
            <Text style={styles.title} accessibilityRole="header">{t('finance.payment.method')}</Text>
            {value === 'package' ? (
                <View accessible accessibilityLabel={`${t('finance.payment.method')}: ${t('finance.payment.package')}`} testID={`${testID}-package`}>
                    <Text style={styles.value}>{t('finance.payment.package')}</Text>
                    <Text style={styles.hint}>{t('finance.payment.packageHint')}</Text>
                </View>
            ) : (
                <>
                    <ChipGroup
                        layout="wrap"
                        options={MANUAL_PAYMENT_METHODS.map((method) => ({ key: method, label: t(PAYMENT_METHOD_LABEL[method]) }))}
                        value={value}
                        onChange={onChange}
                        accessibilityLabel={t('finance.payment.method')}
                        disabled={disabled}
                        testID={testID}
                    />
                    {value === 'transfer' ? <Text style={styles.hint}>{t('finance.payment.transferHint')}</Text> : null}
                </>
            )}
        </View>
    );
}

type TipFieldProps = {
    value: string;
    onChangeText: (value: string) => void;
    editable?: boolean;
    onFocus?: () => void;
    onSubmitEditing?: () => void;
    returnKeyType?: 'next' | 'done';
};

/** «Чаевые»: 100% to the master, outside the turnover and the percentage. */
export const TipField = forwardRef<TextInput, TipFieldProps>(function TipField({ value, onChangeText, editable, onFocus, onSubmitEditing, returnKeyType = 'done' }, ref) {
    const { t } = useLanguage();
    const som = t('staff.unit.som');
    return (
        <FormField
            ref={ref}
            label={t('finance.tips')}
            placeholder="0"
            accessibilityLabel={`${t('finance.tips')}, ${som}`}
            hint={t('finance.tipHint')}
            suffix={som}
            value={value}
            onChangeText={onChangeText}
            keyboardType="decimal-pad"
            editable={editable}
            onFocus={onFocus}
            returnKeyType={returnKeyType}
            onSubmitEditing={onSubmitEditing}
            testID="shift-line-tip"
        />
    );
});

const styles = StyleSheet.create({
    block: { gap: space.sm, marginBottom: space.lg },
    title: { ...typeScale.overline, color: colors.text.tertiary },
    value: { ...typeScale.bodyStrong, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
});
