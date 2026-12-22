import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '../constants/colors';
import { useLanguage } from '../i18n';
import Button from './ui/Button';

type ErrorDisplayProps = {
    error: Error;
    onRetry?: () => void;
};

export default function ErrorDisplay({ error, onRetry }: ErrorDisplayProps) {
    const { t } = useLanguage();
    const isEnvError = error.message.includes('environment variables') || 
                      error.message.includes('EXPO_PUBLIC');
    // A render crash is a bug, not something the user can act on: its message (often English and
    // technical, e.g. "Rendered more hooks than…") is reported to monitoring and never shown.
    const visibleMessage = isEnvError ? error.message : t('cabinet.errorDisplay.message');

    return (
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.container} contentContainerStyle={styles.content}>
            <Ionicons name="alert-circle" size={64} color={colors.status.danger} />
            <Text style={styles.title}>{t('cabinet.errorDisplay.title')}</Text>
            <Text style={styles.message}>{visibleMessage}</Text>
            
            {isEnvError && (
                <View style={styles.envHelp}>
                    <Text style={styles.envTitle}>{t('cabinet.errorDisplay.envTitle')}</Text>
                    <Text style={styles.envText}>
                        {t('cabinet.errorDisplay.envStep1')}
                    </Text>
                    <Text style={styles.envText}>
                        {t('cabinet.errorDisplay.envStep2')}
                    </Text>
                    <Text style={styles.envCode}>
                        EXPO_PUBLIC_SUPABASE_URL=...{'\n'}
                        EXPO_PUBLIC_SUPABASE_ANON_KEY=...{'\n'}
                        EXPO_PUBLIC_API_URL=https://kezek.vercel.app
                    </Text>
                    <Text style={styles.envText}>
                        {t('cabinet.errorDisplay.envStep3')}
                    </Text>
                </View>
            )}
            
            {onRetry && (
                <Button
                    title={t('cabinet.errorDisplay.retry')}
                    onPress={onRetry}
                    style={styles.button}
                />
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.surface.canvas,
    },
    content: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 40,
    },
    title: {
        fontSize: 24,
        fontWeight: 'bold',
        color: colors.text.primary,
        marginTop: 16,
        marginBottom: 8,
        textAlign: 'center',
    },
    message: {
        fontSize: 16,
        color: colors.text.secondary,
        textAlign: 'center',
        marginBottom: 24,
    },
    envHelp: {
        backgroundColor: colors.surface.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        padding: 20,
        borderRadius: 12,
        marginTop: 16,
        marginBottom: 24,
        width: '100%',
    },
    envTitle: {
        fontSize: 16,
        fontWeight: '600',
        color: colors.text.primary,
        marginBottom: 12,
    },
    envText: {
        fontSize: 14,
        color: colors.text.secondary,
        marginBottom: 8,
        lineHeight: 20,
    },
    envCode: {
        fontSize: 12,
        fontFamily: 'monospace',
        backgroundColor: colors.surface.elevated,
        padding: 12,
        borderRadius: 8,
        color: colors.text.primary,
        marginVertical: 8,
    },
    button: {
        marginTop: 16,
    },
});

