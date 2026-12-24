import { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { useToast } from '../../contexts/ToastContext';
import { useEnablePush } from '../../hooks/useEnablePush';
import { useLanguage } from '../../i18n';
import { disablePushNotifications, readPushEnabled } from '../../lib/pushNotifications';
import { logWarn } from '../../lib/log';
import { styles } from './profileScreenStyles';

/**
 * "Push-уведомления" in Profile (when the app asks for the permission: lib/pushNotifications.ts). On registers this install's token,
 * off removes it.
 */
export function PushNotificationsSwitch({ userId }: { userId: string | undefined }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const { enable, busy: enabling } = useEnablePush(userId);
    const [enabled, setEnabled] = useState(false);
    const [disabling, setDisabling] = useState(false);
    const busy = enabling || disabling;

    useEffect(() => {
        let active = true;
        if (!userId) return;
        void readPushEnabled(userId).then(value => { if (active) setEnabled(value); });
        return () => { active = false; };
    }, [userId]);

    const onChange = useCallback(async (next: boolean) => {
        if (!userId || busy) return;
        if (next) {
            setEnabled(await enable());
            return;
        }
        setDisabling(true);
        try {
            await disablePushNotifications(userId);
            setEnabled(false);
        } catch (error) {
            logWarn('PushNotificationsSwitch', 'Push setting change failed', { message: error instanceof Error ? error.message : String(error) });
            showToast(t('push.error'), 'error');
        } finally {
            setDisabling(false);
        }
    }, [busy, enable, showToast, t, userId]);

    return (
        <View style={styles.switchRow}>
            <View style={styles.switchLabelContainer}>
                <Text style={styles.switchLabel}>{t('push.switch.label')}</Text>
                <Text style={styles.switchHint}>{t('push.switch.hint')}</Text>
            </View>
            <Switch
                testID="profile-push-switch"
                accessibilityLabel={t('push.switch.label')}
                value={enabled}
                disabled={!userId || busy}
                onValueChange={value => { void onChange(value); }}
                trackColor={{ false: colors.switch.trackOff, true: colors.switch.trackOn }}
                thumbColor={enabled ? colors.switch.thumbOn : colors.switch.thumbOff}
            />
        </View>
    );
}
