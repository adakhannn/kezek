import { Modal, StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { useLanguage } from '../../i18n';
import Button from './Button';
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
                <View style={styles.dialog} accessibilityRole="alert" accessible>
                    <Text style={styles.title}>{title}</Text>
                    <Text style={styles.message}>{message}</Text>
                    {/* flex sits on a wrapper: Button passes its style to MotionPressable's inner view, so
                        flex there does not split the row (unequal widths, a shrunk label). */}
                    <View style={styles.actions}>
                        <View style={styles.actionButton}>
                            <Button
                                title={cancelLabel ?? t('cabinet.ui.cancel')}
                                onPress={onCancel}
                                variant="secondary"
                                fullWidth
                            />
                        </View>
                        <View style={styles.actionButton}>
                            <Button
                                title={confirmLabel ?? t('cabinet.ui.confirm')}
                                onPress={onConfirm}
                                variant={variant === 'danger' ? 'danger' : 'primary'}
                                fullWidth
                            />
                        </View>
                    </View>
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
        flexDirection: 'row',
        gap: colors.layout.space3,
        marginTop: colors.layout.space5,
    },
    actionButton: {
        flex: 1,
    },
});
