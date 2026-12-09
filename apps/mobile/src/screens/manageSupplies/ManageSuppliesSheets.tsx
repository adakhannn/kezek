import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SUPPLY_LIMITS, type SupplyRound } from '@shared-client/supplies';

import Button from '../../components/ui/Button';
import { DateField } from '../../components/ui/DateTimeFields';
import FormField from '../../components/ui/FormField';
import Sheet from '../../components/ui/Sheet';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage } from '../../i18n';

/** Planned date (optional, from today) and a note for the whole purchase. */
export function RoundSheet({ visible, round, today, timeZone, busy, onClose, onSave }: {
    visible: boolean;
    round: SupplyRound;
    today: string;
    timeZone: string;
    busy: boolean;
    onClose: () => void;
    onSave: (patch: { plannedDate: string | null; note: string | null }) => void;
}) {
    const { t } = useLanguage();
    const [date, setDate] = useState('');
    const [note, setNote] = useState('');

    useEffect(() => {
        if (!visible) return;
        setDate(round.plannedDate ?? '');
        setNote(round.note ?? '');
    }, [visible, round.plannedDate, round.note]);

    return (
        <Sheet visible={visible} onClose={onClose} title={t('manageSupplies.roundTitle')} scrollable testID="supplies-round-sheet">
            <View style={styles.form}>
                <DateField
                    label={t('manageSupplies.plannedDate')}
                    value={date}
                    onChange={setDate}
                    minDate={today}
                    timeZone={timeZone}
                    clearable
                    placeholder={t('supplies.noDate')}
                    hint={t('manageSupplies.plannedDateHint')}
                    testID="supplies-round-date"
                />
                <FormField
                    label={t('manageSupplies.note')}
                    value={note}
                    onChangeText={setNote}
                    maxLength={SUPPLY_LIMITS.noteMax}
                    placeholder={t('manageSupplies.notePlaceholder')}
                    multiline
                    testID="supplies-round-note"
                />
                <Button
                    title={t('manageSupplies.save')}
                    onPress={() => onSave({ plannedDate: date || null, note: note.trim() || null })}
                    loading={busy}
                    disabled={busy}
                    fullWidth
                    testID="supplies-round-save"
                />
            </View>
        </Sheet>
    );
}

/** A total amount in som: digits with an optional decimal part; empty = not given. */
export function parseTotalAmount(text: string): number | null | 'invalid' {
    const value = text.replace(/\s/g, '').replace(',', '.');
    if (!value) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(value)) return 'invalid';
    const amount = Number(value);
    return amount <= SUPPLY_LIMITS.totalAmountMax ? amount : 'invalid';
}

/**
 * «Завершить закупку»: what happens to the list (bought and removed stay in history, the rest moves on),
 * an optional total and the next planned date, prefilled with the server's suggestion and left empty if wished.
 */
export function FinishSheet({ visible, round, today, timeZone, carryCount, busy, onClose, onFinish }: {
    visible: boolean;
    round: SupplyRound;
    today: string;
    timeZone: string;
    /** Pending and not-found items that move on to the next purchase. */
    carryCount: number;
    busy: boolean;
    onClose: () => void;
    onFinish: (values: { totalAmount: number | null; nextDate: string | null }) => void;
}) {
    const { t } = useLanguage();
    const [amount, setAmount] = useState('');
    const [nextDate, setNextDate] = useState('');
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (!visible) return;
        setAmount('');
        setTouched(false);
        setNextDate(round.suggestedNextDate ?? '');
    }, [visible, round.suggestedNextDate]);

    const parsed = parseTotalAmount(amount);
    const amountError = touched && parsed === 'invalid' ? t('manageSupplies.amountInvalid') : undefined;
    const tomorrow = (() => {
        const next = new Date(`${today}T12:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        return next.toISOString().slice(0, 10);
    })();

    return (
        <Sheet visible={visible} onClose={onClose} title={t('manageSupplies.finishTitle')} scrollable testID="supplies-finish-sheet">
            <View style={styles.form}>
                <Text style={styles.text}>{t('manageSupplies.finishBody')}</Text>
                {carryCount > 0 ? (
                    <Text style={styles.text}>{translatePlural(t, 'manageSupplies.carryCount', carryCount)}</Text>
                ) : null}
                <FormField
                    label={t('manageSupplies.totalAmount')}
                    value={amount}
                    onChangeText={setAmount}
                    keyboardType="decimal-pad"
                    suffix={t('cabinet.format.currency')}
                    placeholder="0"
                    error={amountError}
                    hint={t('manageSupplies.totalAmountHint')}
                    testID="supplies-finish-amount"
                />
                <DateField
                    label={t('manageSupplies.nextDate')}
                    value={nextDate}
                    onChange={setNextDate}
                    minDate={tomorrow}
                    timeZone={timeZone}
                    clearable
                    placeholder={t('supplies.noDate')}
                    hint={t('manageSupplies.nextDateHint')}
                    testID="supplies-finish-date"
                />
                <Button
                    title={t('manageSupplies.finish')}
                    onPress={() => {
                        setTouched(true);
                        if (parsed === 'invalid') return;
                        onFinish({ totalAmount: parsed, nextDate: nextDate || null });
                    }}
                    loading={busy}
                    disabled={busy}
                    fullWidth
                    testID="supplies-finish-submit"
                />
            </View>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    form: { gap: space.sm, paddingBottom: space.lg },
    text: { ...typeScale.body, color: colors.text.secondary },
});
