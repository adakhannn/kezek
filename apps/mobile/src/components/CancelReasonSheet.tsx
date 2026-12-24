import { useCallback, useState, type ReactElement } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { buildCancelReason, type CancelReason, type CancelReasonCode } from '@core-domain/booking';

import KeyboardArea from './ui/KeyboardArea';
import { colors } from '../constants/colors';
import { layout, radii, space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import CancelReasonFields from './CancelReasonFields';
import Button from './ui/Button';

type Texts = {
    title: string;
    message: string;
    submitLabel: string;
    /** The button that changes nothing; without it «Не отменять» / «Не отправлять». */
    keepLabel?: string;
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
export function CancelReasonSheet({ title, message, submitLabel, keepLabel, mode = 'cancel', initialCode = null, onClose, onSubmit }: Props) {
    const { t } = useLanguage();
    const [code, setCode] = useState<CancelReasonCode | null>(initialCode);
    const [text, setText] = useState('');
    const reason = buildCancelReason(code, text);
    const request = mode === 'request';

    return (
        <Modal visible animationType="slide" transparent onRequestClose={onClose}>
            <KeyboardArea style={styles.backdrop}>
                <View style={styles.sheet} testID="cancel-reason-sheet" accessibilityViewIsModal>
                    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
                        <Text style={styles.title} accessibilityRole="header">{title}</Text>
                        <Text style={styles.hint}>{message}</Text>
                        <CancelReasonFields code={code} text={text} onCode={setCode} onText={setText} request={request} />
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
                        <Button title={keepLabel ?? t(request ? 'cancelRequest.askKeep' : 'cancelReason.keep')} variant="outline" size="lg" onPress={onClose} fullWidth testID="cancel-reason-keep" />
                    </View>
                </View>
            </KeyboardArea>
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
                keepLabel={question.keepLabel}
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
    actions: { gap: space.sm, marginTop: space.md, paddingHorizontal: layout.gutter },
});
