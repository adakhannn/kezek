import { Switch, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { colors } from '../../constants/colors';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import {
    retryReturnRemindersRead,
    returnReminderApi,
    returnReminderKeys,
} from '../returnReminder/returnReminderApi';
import { styles } from './profileScreenStyles';

/**
 * «Напоминать о повторном визите» in Profile (return reminders CONTRACT §5B): the «every salon» opt-out of the
 * account, read and saved with its own /api/me/return-reminders (never with the profile save, whose omitted
 * flags default to on). Shown only once the server answered: hidden while the feature is off (503), on an
 * older server (404) and after a failed read, so it never shows a wrong state. A failed change flips back.
 */
export function ReturnRemindersSwitch({ userId }: { userId: string | undefined }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const key = returnReminderKeys.account(userId ?? null);
    const query = useQuery({
        queryKey: key,
        queryFn: returnReminderApi.account,
        enabled: !!userId,
        retry: retryReturnRemindersRead,
    });
    const change = useMutation({
        mutationFn: (enabled: boolean) => returnReminderApi.setAccount(enabled),
        onMutate: (enabled) => {
            const previous = queryClient.getQueryData<boolean>(key);
            queryClient.setQueryData(key, enabled);
            return { previous };
        },
        onSuccess: (enabled) => queryClient.setQueryData(key, enabled),
        onError: (_error, _enabled, context) => {
            queryClient.setQueryData(key, context?.previous);
            showToast(t('returnReminders.profileError'), 'error');
        },
    });

    if (!userId || typeof query.data !== 'boolean') return null;
    const enabled = query.data;
    return (
        <View style={styles.switchRow} testID="profile-return-reminders">
            <View style={styles.switchLabelContainer}>
                <Text style={styles.switchLabel}>{t('returnReminders.profileToggle')}</Text>
                <Text style={styles.switchHint}>{t('returnReminders.profileHint')}</Text>
            </View>
            <Switch
                testID="profile-return-reminders-switch"
                accessibilityLabel={t('returnReminders.profileToggle')}
                value={enabled}
                disabled={change.isPending}
                onValueChange={(value) => change.mutate(value)}
                trackColor={{ false: colors.switch.trackOff, true: colors.switch.trackOn }}
                thumbColor={enabled ? colors.switch.thumbOn : colors.switch.thumbOff}
            />
        </View>
    );
}
