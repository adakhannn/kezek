import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import { isBusinessMismatch } from '../assistant/assistantApi';
import {
    fetchWeeklyDigest,
    isDigestUnavailable,
    saveWeeklyDigestChannel,
    weeklyDigestKey,
    type WeeklyDigestAnswer,
    type WeeklyDigestChannel,
} from '../analytics/weeklyDigestData';

/**
 * «Итоги недели» in the business settings, as on the website: the owner's two switches, the Monday e-mail
 * (PUT /api/dashboard/weekly-digest { email_enabled }) and the Monday push in the app ({ push_enabled }), each saved
 * at once with only its own field; a refused save puts that switch back and says why. In every plan. Read-only for
 * someone who may read the digest but not change it (can_edit false). Nothing is drawn while it loads, for a role
 * that does not read the digest (403), on an older server (404) or before the database change (503), so the other
 * settings never wait for it.
 */
export function WeeklyDigestSettingsSection({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: weeklyDigestKey(bizId),
        queryFn: () => fetchWeeklyDigest(bizId),
        retry: false,
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const settings = query.data;

    const status = getApiErrorStatus(query.error);
    // None of 403/404/503 is a failure to show: the digest simply is not there for this person or server.
    if (query.isLoading || isDigestUnavailable(status)) return null;

    const save = async (channel: WeeklyDigestChannel, next: boolean) => {
        if (!settings || !settings.can_edit) return;
        const key = weeklyDigestKey(bizId);
        queryClient.setQueryData<WeeklyDigestAnswer>(key, { ...settings, [channel]: next });
        setSaving(true);
        setError(null);
        try {
            queryClient.setQueryData(key, await saveWeeklyDigestChannel(bizId, channel, next));
        } catch (failure) {
            // Only the toggled switch goes back; the other keeps whatever it shows now.
            queryClient.setQueryData<WeeklyDigestAnswer>(key, (current) => (current ? { ...current, [channel]: !next } : current));
            const serverText = failure instanceof ApiError && failure.status ? (failure.details as { message?: string } | null)?.message : undefined;
            setError(isBusinessMismatch(failure) ? t('assistant.error.businessMismatch') : serverText || t('reports.digest.settings.error'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={t('reports.digest.settings.title')} caption={t('reports.digest.settings.caption')} testID="settings-weekly-digest">
            {!settings ? (
                <FeedbackBanner
                    variant="danger"
                    message={isBusinessMismatch(query.error) ? t('assistant.error.businessMismatch') : t('reports.digest.settings.loadError')}
                    compact
                    action={<Button title={t('reports.digest.retry')} onPress={() => void query.refetch()} variant="ghost" size="sm" testID="settings-weekly-digest-retry" />}
                />
            ) : null}
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {settings ? (
                <>
                    <ListGroup>
                        <ListRow
                            icon="mail-outline"
                            title={t('reports.digest.settings.toggle')}
                            numberOfLines={2}
                            switchValue={settings.email_enabled}
                            onSwitchChange={(value) => void save('email_enabled', value)}
                            disabled={saving || !settings.can_edit}
                            testID="settings-weekly-digest-switch"
                        />
                        <ListRow
                            icon="notifications-outline"
                            title={t('reports.digest.settings.pushToggle')}
                            subtitle={t('reports.digest.settings.pushCaption')}
                            numberOfLines={2}
                            subtitleNumberOfLines={2}
                            switchValue={settings.push_enabled}
                            onSwitchChange={(value) => void save('push_enabled', value)}
                            disabled={saving || !settings.can_edit}
                            testID="settings-weekly-digest-push-switch"
                        />
                    </ListGroup>
                    {!settings.can_edit ? (
                        <Text style={styles.caption} testID="settings-weekly-digest-read-only">{t('reports.digest.settings.readOnly')}</Text>
                    ) : null}
                </>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    caption: { ...typeScale.caption, color: colors.text.secondary },
});
