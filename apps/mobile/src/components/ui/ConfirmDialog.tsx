import { Modal, StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { useLanguage } from '../../i18n';
import Button from './Button';
import ButtonRow from './ButtonRow';
import MotionPressable from './MotionPressable';
import { FONT_FAMILY } from '../../constants/theme';

type ConfirmDialogProps = {
    visible: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    variant?: 'default' | 'danger';
    onConfirm: () => void;
    onCancel: () => void;
};

export default function ConfirmDialog({
    visible,
    title,
    message,
    confirmLabel,
    cancelLabel,
    variant = 'default',
    onConfirm,
    onCancel,
}: ConfirmDialogProps) {
    const { t } = useLanguage();
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} accessibilityViewIsModal>
            <View style={styles.overlay}>
                <MotionPressable
                    style={styles.backdrop}
                    onPress={onCancel}
                    accessibilityLabel={t('cabinet.ui.closeDialog')}
                    accessibilityHint={t('cabinet.ui.closeDialogHint')}
                >
                    <View />
                </MotionPressable>
                <View style={styles.dialog}>
                    {/* One element for the question only: around the buttons it hid them from VoiceOver. */}
                    <View accessible accessibilityRole="alert">
                        <Text style={styles.title}>{title}</Text>
                        <Text style={styles.message}>{message}</Text>
                    </View>
                    <ButtonRow mainLast style={styles.actions}>
                        <Button title={cancelLabel ?? t('cabinet.ui.cancel')} onPress={onCancel} variant="outline" />
                        <Button title={confirmLabel ?? t('cabinet.ui.confirm')} onPress={onConfirm} variant={variant === 'danger' ? 'danger' : 'primary'} />
                    </ButtonRow>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        justifyContent: 'center',
        padding: colors.layout.space5,
        backgroundColor: colors.surface.overlay,
    },
    backdrop: {
        ...StyleSheet.absoluteFillObject,
    },
    dialog: {
        borderRadius: colors.layout.radiusLg,
        backgroundColor: colors.surface.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        padding: colors.layout.space5,
        ...colors.shadow.lg,
    },
    title: {
        fontFamily: FONT_FAMILY,
        fontSize: 20,
        fontWeight: '700',
        color: colors.text.primary,
    },
    message: {
        marginTop: colors.layout.space3,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        lineHeight: 20,
        color: colors.text.secondary,
    },
    actions: {
        marginTop: colors.layout.space5,
    },
});
