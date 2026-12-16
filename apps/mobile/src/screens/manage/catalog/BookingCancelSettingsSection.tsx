import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';
import type { BookingCancelSettingDto } from '@shared-client/types';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Section from '../../../components/ui/Section';
import { RadioRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';
import { bizHeaders, isBusinessMismatch } from '../assistant/assistantApi';
import { ensureCurrentBusiness, resetCurrentBusiness } from '../currentBusiness';

type CancelBy = BookingCancelSettingDto['cancel_by'];

const ENDPOINT = '/api/dashboard/booking-cancel-setting';
export const bookingCancelSettingKey = (bizId: string) => ['manage', bizId, 'booking-cancel-setting'] as const;

/** Reads it, or writes `next`, for the business on screen: another current business answers 409 and changes nothing. */
async function callSetting(bizId: string, next?: CancelBy): Promise<BookingCancelSettingDto> {
    await ensureCurrentBusiness(bizId);
    try {
        const json = await apiRequest<Partial<BookingCancelSettingDto> & { ok?: boolean }>(ENDPOINT, next
            ? { method: 'PUT', body: JSON.stringify({ cancel_by: next }), headers: bizHeaders(bizId) }
            : { headers: bizHeaders(bizId) });
        if (!json?.ok || (json.cancel_by !== 'managers' && json.cancel_by !== 'masters')) throw new Error('Unexpected booking cancel setting response');
        return { cancel_by: json.cancel_by, can_edit: json.can_edit === true };
    } catch (error) {
        if (isBusinessMismatch(error)) resetCurrentBusiness();
        throw error;
    }
}

/**
 * «Кто может отменять записи клиентов» (docs/BOOKING_CANCELLATION.md), as on the website: the owner chooses, it is saved
 * at once, a refused save goes back. Nothing is drawn while it loads, for a role without it (403) or on an older server (404).
 */
export function BookingCancelSettingsSection({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const key = bookingCancelSettingKey(bizId);
    const query = useQuery({ queryKey: key, queryFn: () => callSetting(bizId), retry: false });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const setting = query.data;
    const status = getApiErrorStatus(query.error);
    if (query.isLoading || status === 403 || status === 404) return null;

    const choose = async (next: CancelBy) => {
        if (!setting || saving || next === setting.cancel_by) return;
        queryClient.setQueryData<BookingCancelSettingDto>(key, { ...setting, cancel_by: next });
        setSaving(true);
        setError(null);
        try {
            queryClient.setQueryData(key, await callSetting(bizId, next));
        } catch (failure) {
            queryClient.setQueryData(key, setting);
            const serverText = failure instanceof ApiError && failure.status ? (failure.details as { message?: string } | null)?.message : undefined;
            setError(isBusinessMismatch(failure) ? t('assistant.error.businessMismatch') : serverText || t('cancelRequest.settingError'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Section title={t('cancelRequest.settingTitle')} caption={t('cancelRequest.settingHint')} testID="settings-booking-cancel">
            {!setting ? (
                <FeedbackBanner
                    variant="danger"
                    message={isBusinessMismatch(query.error) ? t('assistant.error.businessMismatch') : t('cancelRequest.settingLoadError')}
                    compact
                    action={<Button title={t('reports.digest.retry')} onPress={() => void query.refetch()} variant="ghost" size="sm" />}
                />
            ) : null}
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {setting ? (
                <>
                    <RadioRow
                        label={t('cancelRequest.settingManagers')}
                        hint={t('cancelRequest.settingManagersHint')}
                        selected={setting.cancel_by === 'managers'}
                        onSelect={() => void choose('managers')}
                        disabled={saving || !setting.can_edit}
                        testID="settings-booking-cancel-managers"
                    />
                    <RadioRow
                        label={t('cancelRequest.settingMasters')}
                        hint={t('cancelRequest.settingMastersHint')}
                        selected={setting.cancel_by === 'masters'}
                        onSelect={() => void choose('masters')}
                        disabled={saving || !setting.can_edit}
                        testID="settings-booking-cancel-masters"
                    />
                    {!setting.can_edit ? <Text style={styles.caption}>{t('cancelRequest.settingOwnerOnly')}</Text> : null}
                </>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({ caption: { ...typeScale.caption, color: colors.text.secondary } });
