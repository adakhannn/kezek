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
import { fetchWeeklyDigest, saveWeeklyDigestEmail, weeklyDigestKey, type WeeklyDigestAnswer } from '../analytics/weeklyDigestData';

/**
 * «Итоги недели на почту» in the business settings, as on the website: the owner's switch for the Monday e-mail
 * (PUT /api/dashboard/weekly-digest { email_enabled }), saved at once; a refused save puts the switch back and says
 * why. In every plan. Read-only for someone who may read the digest but not change it (can_edit false). Nothing is
 * drawn while it loads or when the server does not have it yet (404), so the other settings never wait for it.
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
    // 404: an older server; 403: this person does not read the digest at all. Neither is a failure to show.
    if (query.isLoading || status === 404 || status === 403) return null;

    const save = async (next: boolean) => {
        if (!settings || !settings.can_edit) return;
        const key = weeklyDigestKey(bizId);
        const previous = settings;
        queryClient.setQueryData<WeeklyDigestAnswer>(key, { ...settings, email_enabled: next });
        setSaving(true);
        setError(null);
        try {
            queryClient.setQueryData(key, await saveWeeklyDigestEmail(bizId, next));
        } catch (failure) {
            queryClient.setQueryData(key, previous);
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
                            onSwitchChange={(value) => void save(value)}
                            disabled={saving || !settings.can_edit}
                            testID="settings-weekly-digest-switch"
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
