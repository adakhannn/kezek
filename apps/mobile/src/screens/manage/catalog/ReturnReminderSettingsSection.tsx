import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReturnReminderDashboardResponse, ReturnReminderSettingsBody } from '@shared-client/returnReminders';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import {
    parseReturnDays,
    retryReturnRemindersRead,
    returnReminderApi,
    returnReminderKeys,
} from '../../returnReminder/returnReminderApi';
import { catalogErrorText } from './catalogErrors';

type Message = { variant: 'success' | 'danger'; text: string } | null;

/**
 * The owner's «Напоминания о повторном визите» (return reminders CONTRACT §5B, the website's
 * ReturnReminderSettingsForm): on by default; the default term 7..365 days or empty = «Только по срокам услуг»;
 * the last 30 days' numbers. The read is also the probe: nothing is drawn while it loads, when the feature is
 * off (503), on an older server (404) or after a failure — the rest of the settings never wait for it.
 */
export function ReturnReminderSettingsSection({ bizId }: { bizId: string }) {
    const query = useQuery({
        queryKey: returnReminderKeys.dashboard(bizId),
        queryFn: () => returnReminderApi.dashboard(bizId),
        retry: retryReturnRemindersRead,
    });
    if (!query.data) return null;
    return <ReturnReminderSettingsForm bizId={bizId} initial={query.data} />;
}

function ReturnReminderSettingsForm({ bizId, initial }: { bizId: string; initial: ReturnReminderDashboardResponse }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [enabled, setEnabled] = useState(initial.settings.enabled);
    // Changed on the «Разделы» screen meanwhile: the same value, shown here too.
    const [shown, setShown] = useState(initial.settings.enabled);
    if (shown !== initial.settings.enabled) {
        setShown(initial.settings.enabled);
        setEnabled(initial.settings.enabled);
    }
    const [daysText, setDaysText] = useState(initial.settings.defaultDays === null ? '' : String(initial.settings.defaultDays));
    const [savedDays, setSavedDays] = useState(initial.settings.defaultDays);
    const [daysError, setDaysError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message>(null);

    const save = async (body: ReturnReminderSettingsBody, rollback?: () => void) => {
        setSaving(true);
        setMessage(null);
        try {
            const settings = await returnReminderApi.saveSettings(bizId, body);
            setEnabled(settings.enabled);
            setSavedDays(settings.defaultDays);
            setDaysText(settings.defaultDays === null ? '' : String(settings.defaultDays));
            queryClient.setQueryData<ReturnReminderDashboardResponse>(
                returnReminderKeys.dashboard(bizId),
                (current) => (current ? { ...current, settings } : current),
            );
            setMessage({ variant: 'success', text: t('returnReminders.saved') });
        } catch (error) {
            rollback?.();
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('returnReminders.saveError'), t),
            });
        } finally {
            setSaving(false);
        }
    };

    const saveDays = () => {
        const trimmed = daysText.trim();
        const days = trimmed ? parseReturnDays(trimmed) : null;
        if (trimmed && days === null) {
            setDaysError(t('returnReminders.daysError'));
            return;
        }
        setDaysError(null);
        void save({ defaultDays: days });
    };

    const daysChanged = (daysText.trim() || null) !== (savedDays === null ? null : String(savedDays));

    return (
        <Section title={t('returnReminders.ownerTitle')} caption={t('returnReminders.ownerHint')} testID="settings-return-reminders">
            <ListGroup>
                <ListRow
                    icon="repeat-outline"
                    title={t('returnReminders.enabled')}
                    numberOfLines={3}
                    switchValue={enabled}
                    onSwitchChange={(value) => {
                        const previous = enabled;
                        setEnabled(value);
                        void save({ enabled: value }, () => setEnabled(previous));
                    }}
                    disabled={saving}
                    testID="settings-return-reminders-switch"
                />
            </ListGroup>
            {enabled ? (
                <View style={styles.days}>
                    <FormField
                        label={t('returnReminders.defaultDays')}
                        value={daysText}
                        onChangeText={(value) => {
                            setDaysText(value.replace(/[^0-9]/g, ''));
                            setDaysError(null);
                        }}
                        placeholder={t('returnReminders.defaultEmpty')}
                        hint={t('returnReminders.defaultHint')}
                        error={daysError ?? undefined}
                        keyboardType="number-pad"
                        maxLength={3}
                        testID="settings-return-reminders-days"
                    />
                    <Button
                        title={t('returnReminders.save')}
                        onPress={saveDays}
                        loading={saving}
                        disabled={saving || !daysChanged}
                        variant="outline"
                        fullWidth
                        testID="settings-return-reminders-save"
                    />
                </View>
            ) : null}
            <Text style={styles.stats} testID="settings-return-reminders-stats">
                {t('returnReminders.stats', { sent: initial.stats.sent, booked: initial.stats.booked })}
            </Text>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    days: { gap: space.sm },
    stats: { ...typeScale.caption, color: colors.text.secondary },
});
