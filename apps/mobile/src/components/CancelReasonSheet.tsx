import { useCallback, useState, type ReactElement } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { buildCancelReason, CANCEL_REASON_CODES, CANCEL_REASON_TEXT_MAX, type CancelReason, type CancelReasonCode } from '@core-domain/booking';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { layout, radii, space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import Button from './ui/Button';
import MotionPressable from './ui/MotionPressable';

type Texts = {
    title: string;
    message: string;
    submitLabel: string;
    /** request: a master's «Не смогу принять» to the managers; the client sees nothing of it. */
    mode?: 'cancel' | 'request';
    /** Picked when the sheet opens. */
    initialCode?: CancelReasonCode | null;
};

type Props = Texts & {
    onClose: () => void;
    onSubmit: (reason: CancelReason) => void;
};

/**
 * Why the business cancels a client's booking (docs/BOOKING_CANCELLATION.md), as the website's dialog: one tap on a
 * reason, then the cancel button; only «Другое» needs a text. The client sees the reason, so nothing is sent without one.
 * The same list asks a master why they cannot take the visit (`mode` request).
 */
export function CancelReasonSheet({ title, message, submitLabel, mode = 'cancel', initialCode = null, onClose, onSubmit }: Props) {
    const { t } = useLanguage();
    const [code, setCode] = useState<CancelReasonCode | null>(initialCode);
    const [text, setText] = useState('');
    const reason = buildCancelReason(code, text);
    const request = mode === 'request';

    return (
        <Modal visible animationType="slide" transparent onRequestClose={onClose}>
            <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={styles.sheet} testID="cancel-reason-sheet" accessibilityViewIsModal>
                    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
                        <Text style={styles.title} accessibilityRole="header">{title}</Text>
                        <Text style={styles.hint}>{message}</Text>
                        <View accessibilityRole="radiogroup">
                            {CANCEL_REASON_CODES.map((value) => (
                                <MotionPressable
                                    key={value}
                                    onPress={() => setCode(value)}
                                    style={styles.option}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: code === value }}
                                    testID={`cancel-reason-${value}`}
                                >
                                    <Ionicons
                                        name={code === value ? 'radio-button-on' : 'radio-button-off'}
                                        size={22}
                                        color={code === value ? colors.text.primary : colors.text.tertiary}
                                    />
                                    <Text style={styles.optionText}>{t(request && value === 'master_unavailable' ? 'cancelRequest.askReason' : `cancelReason.${value}`)}</Text>
                                </MotionPressable>
                            ))}
                        </View>
                        {code === 'other' ? (
                            <>
                                <TextInput
                                    style={styles.text}
                                    value={text}
                                    onChangeText={setText}
                                    placeholder={t('cancelReason.otherLabel')}
                                    placeholderTextColor={colors.text.tertiary}
                                    accessibilityLabel={t('cancelReason.otherLabel')}
                                    multiline
                                    maxLength={CANCEL_REASON_TEXT_MAX}
                                    testID="cancel-reason-text"
                                />
                                <Text style={styles.hint}>{t(request ? 'cancelRequest.askOtherHint' : 'cancelReason.otherHint')}</Text>
                            </>
                        ) : null}
                    </ScrollView>
                    {/* One under the other: the two labels do not fit side by side on a narrow phone. */}
                    <View style={styles.actions}>
                        <Button
                            title={submitLabel}
                            variant={request ? 'primary' : 'danger'}
                            size="lg"
                            onPress={() => { if (reason) onSubmit(reason); }}
                            disabled={!reason}
                            fullWidth
                            testID="cancel-reason-submit"
                        />
                        <Button title={t(request ? 'cancelRequest.askKeep' : 'cancelReason.keep')} variant="outline" size="lg" onPress={onClose} fullWidth testID="cancel-reason-keep" />
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

type Question = Texts & { resolve: (reason: CancelReason | null) => void };

/**
 * The sheet as a question, like useConfirm: `const reason = await askReason()`, null when the person kept the booking.
 * The screen renders `sheet`; every question starts empty.
 */
export function useCancelReason(): { askReason: (texts?: Texts) => Promise<CancelReason | null>; sheet: ReactElement | null } {
    const { t } = useLanguage();
    const [question, setQuestion] = useState<Question | null>(null);

    const askReason = useCallback((texts?: Texts) => new Promise<CancelReason | null>((resolve) => {
        setQuestion({
            ...(texts ?? { title: t('cancelReason.title'), message: t('cancelReason.hint'), submitLabel: t('cancelReason.submit') }),
            resolve,
        });
    }), [t]);

    const answer = (reason: CancelReason | null) => {
        question?.resolve(reason);
        setQuestion(null);
    };

    return {
        askReason,
        sheet: question ? (
            <CancelReasonSheet
                title={question.title}
                message={question.message}
                submitLabel={question.submitLabel}
                mode={question.mode}
                initialCode={question.initialCode}
                onClose={() => answer(null)}
                onSubmit={answer}
            />
        ) : null,
    };
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '90%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.sheet,
        borderTopRightRadius: radii.sheet,
        paddingTop: space.lg,
        paddingBottom: space.xxl,
    },
    scroll: { flexGrow: 0 },
    content: { paddingHorizontal: layout.gutter, gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_TARGET },
    optionText: { ...typeScale.body, color: colors.text.primary, flex: 1 },
    text: {
        minHeight: 88,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        borderRadius: radii.card,
        backgroundColor: colors.fill.input,
        padding: space.md,
        ...typeScale.body,
        color: colors.text.primary,
        textAlignVertical: 'top',
    },
    actions: { gap: space.sm, marginTop: space.md, paddingHorizontal: layout.gutter },
});
