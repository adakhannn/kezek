import { useState } from 'react';
import { Linking, StyleSheet, Text } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { formatDayMonth } from '../../../lib/assistant/draftFormat';
import { getApiErrorStatus } from '../../../lib/errors';
import { bizHeaders, isBusinessMismatch } from '../assistant/assistantApi';
import { planName } from '../billing/billingData';
import { ensureCurrentBusiness, resetCurrentBusiness } from '../currentBusiness';

/**
 * «Чат-запись для клиентов» (businesses.client_assistant_enabled, docs/assistant/ASSISTANT.md §v3), the website's
 * ClientAssistantSettingsForm: the owner turns the salon page's «Записаться в чате» on or off (saved at once) and sees
 * this month's messages against the tariff. GET/POST /api/dashboard/client-assistant act on the current business;
 * owner or platform admin, as the website (the server answers 403 to anyone else).
 * Nothing is drawn while it loads or when the server does not have it (404): the other settings never wait for it.
 * Both calls name the business on screen (`X-Kezek-Biz-Id`): if the website made another business current meanwhile the
 * server answers 409 business_mismatch and changes nothing; the cached choice is dropped so «Повторить» sends it again.
 */
export type ClientAssistantSettings = {
    deployment_enabled: boolean;
    enabled: boolean;
    available: boolean;
    used: number;
    quota: number;
    resets_at: string | null;
    exhausted_reason: 'not_in_plan' | 'quota' | 'cost_cap' | null;
    /** The cheapest public plan with the chat (from billing_plans), or null: then the line names no plan. */
    required_plan?: { code: string; name_ru: string; name_ky: string | null; name_en: string | null } | null;
    /**
     * «Запись через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md), as on the website: connected = WhatsApp is set up in
     * Kelchi (otherwise «WhatsApp ещё не подключён»), in_plan = the tariff has the client chat, url = the salon's wa.me link.
     */
    whatsapp?: { connected: boolean; enabled: boolean; in_plan: boolean; available: boolean; url: string | null } | null;
    /** «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7); null = unread. */
    staff?: { enabled: boolean } | null;
};

type Answer = ClientAssistantSettings & { ok?: boolean; message?: string };

export const clientAssistantSettingsKey = (bizId: string) => ['manage', bizId, 'client-assistant'] as const;

/** Another business became current: forget the cached choice, so the next call makes this one current again. */
async function onBusiness<T>(bizId: string, call: () => Promise<T>): Promise<T> {
    await ensureCurrentBusiness(bizId);
    try {
        return await call();
    } catch (error) {
        if (isBusinessMismatch(error)) resetCurrentBusiness();
        throw error;
    }
}

async function readSettings(bizId: string): Promise<ClientAssistantSettings> {
    const json = await onBusiness(bizId, () => apiRequest<Answer>('/api/dashboard/client-assistant', { headers: bizHeaders(bizId) }));
    if (!json?.ok) throw new Error('Client chat settings were not read');
    return json;
}

async function saveSettings(bizId: string, body: { enabled: boolean } | { whatsapp_enabled: boolean } | { staff_enabled: boolean }): Promise<ClientAssistantSettings> {
    const json = await onBusiness(bizId, () => apiRequest<Answer>('/api/dashboard/client-assistant', {
        method: 'POST', body: JSON.stringify(body), headers: bizHeaders(bizId),
    }));
    if (!json?.ok) throw new Error('Client chat settings were not saved');
    return json;
}

export function ClientAssistantSettingsSection({ bizId, tz, onOpenBilling }: { bizId: string; tz?: string | null; onOpenBilling?: () => void }) {
    const { t, locale } = useLanguage();
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: clientAssistantSettingsKey(bizId),
        queryFn: () => readSettings(bizId),
        retry: false,
    });
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const settings = query.data;

    if (query.isLoading || getApiErrorStatus(query.error) === 404) return null;

    const save = async (next: boolean, channel: 'site' | 'whatsapp' | 'staff' = 'site') => {
        if (!settings) return;
        const key = clientAssistantSettingsKey(bizId);
        const previous = settings;
        queryClient.setQueryData<ClientAssistantSettings>(key, channel === 'site' ? { ...settings, enabled: next }
            : channel === 'staff' ? { ...settings, staff: { enabled: next } }
            : { ...settings, whatsapp: settings.whatsapp ? { ...settings.whatsapp, enabled: next } : settings.whatsapp });
        setSaving(true);
        setMessage(null);
        try {
            queryClient.setQueryData(key, await saveSettings(bizId, channel === 'site' ? { enabled: next } : channel === 'staff' ? { staff_enabled: next } : { whatsapp_enabled: next }));
            setMessage({ variant: 'success', text: t('clientChat.settings.saved') });
        } catch (error) {
            queryClient.setQueryData(key, previous);
            const serverText = error instanceof ApiError && error.status ? (error.details as { message?: string } | null)?.message : undefined;
            setMessage({ variant: 'danger', text: serverText || t('clientChat.settings.error') });
        } finally {
            setSaving(false);
        }
    };

    const reason = settings?.exhausted_reason;
    const resets = formatDayMonth(settings?.resets_at ?? null, locale, tz);
    // Not in the plan: the plan that has it comes from the catalog, never from the copy.
    const requiredPlan = reason === 'not_in_plan' && settings?.required_plan ? planName(settings.required_plan, locale) : '';
    const reasonText = reason === 'not_in_plan'
        ? [t('clientChat.settings.notInPlan'), requiredPlan ? t('clientChat.settings.availableFrom', { plan: requiredPlan }) : ''].filter(Boolean).join(' ')
        : reason === 'quota' ? t('clientChat.settings.quota')
            : reason === 'cost_cap' ? t('clientChat.settings.costCap', { date: resets }) : null;

    return (
        <Section title={t('clientChat.settings.title')} caption={t('clientChat.settings.description')} testID="settings-client-assistant">
            {!settings ? (
                <FeedbackBanner
                    variant="danger"
                    message={isBusinessMismatch(query.error) ? t('assistant.error.businessMismatch') : t('clientChat.settings.loadError')}
                    compact
                    action={<Button title={t('clientChat.retry')} onPress={() => void query.refetch()} variant="ghost" size="sm" testID="settings-client-assistant-retry" />}
                />
            ) : null}
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            {settings ? (
                <>
                    <ListGroup>
                        <ListRow
                            icon="chatbubbles-outline"
                            title={t('clientChat.settings.toggle')}
                            numberOfLines={3}
                            switchValue={settings.enabled}
                            onSwitchChange={(value) => void save(value)}
                            disabled={saving}
                            testID="settings-client-assistant-switch"
                        />
                    </ListGroup>
                    {settings.quota > 0 ? (
                        <Text style={styles.caption} testID="settings-client-assistant-counter">
                            {t('clientChat.settings.counter', { used: settings.used, quota: settings.quota })}
                            {resets ? ` · ${t('clientChat.settings.resetsAt', { date: resets })}` : ''}
                        </Text>
                    ) : null}
                    {reasonText ? <Text style={styles.caption} testID="settings-client-assistant-reason">{reasonText}</Text> : null}
                    {reason === 'not_in_plan' && onOpenBilling ? (
                        <Button
                            title={t('clientChat.settings.billingLink')}
                            onPress={onOpenBilling}
                            variant="ghost"
                            size="sm"
                            testID="settings-client-assistant-billing"
                        />
                    ) : null}
                    {!settings.deployment_enabled ? (
                        <Text style={styles.muted} testID="settings-client-assistant-deployment-off">{t('clientChat.settings.deploymentOff')}</Text>
                    ) : null}
                    {settings.whatsapp ? (
                        <>
                            <ListGroup>
                                <ListRow
                                    icon="logo-whatsapp"
                                    title={t('clientChat.settings.whatsappToggle')}
                                    subtitle={t('clientChat.settings.whatsappHint')}
                                    numberOfLines={2}
                                    subtitleNumberOfLines={6}
                                    switchValue={settings.whatsapp.enabled}
                                    onSwitchChange={(value) => void save(value, 'whatsapp')}
                                    // Turning on needs the connection and the tariff; turning off always works.
                                    disabled={saving || (!settings.whatsapp.enabled && (!settings.whatsapp.connected || !settings.whatsapp.in_plan))}
                                    testID="settings-client-assistant-whatsapp-switch"
                                />
                            </ListGroup>
                            {!settings.whatsapp.connected ? (
                                <Text style={styles.muted} testID="settings-client-assistant-whatsapp-not-connected">{t('clientChat.settings.whatsappNotConnected')}</Text>
                            ) : !settings.whatsapp.in_plan ? (
                                <Text style={styles.caption} testID="settings-client-assistant-whatsapp-not-in-plan">{t('clientChat.settings.whatsappNotInPlan')}</Text>
                            ) : settings.whatsapp.url ? (
                                <Button
                                    title={t('clientChat.settings.whatsappLink')}
                                    onPress={() => { void Linking.openURL(settings.whatsapp?.url ?? '').catch(() => undefined); }}
                                    variant="ghost"
                                    size="sm"
                                    testID="settings-client-assistant-whatsapp-link"
                                />
                            ) : null}
                        </>
                    ) : null}
                    {settings.staff ? (
                        <ListGroup>
                            <ListRow
                                icon="person-outline"
                                title={t('clientChat.settings.staffToggle')}
                                subtitle={t('clientChat.settings.staffHint')}
                                numberOfLines={2}
                                subtitleNumberOfLines={10}
                                switchValue={settings.staff.enabled}
                                onSwitchChange={(value) => void save(value, 'staff')}
                                disabled={saving}
                                testID="settings-client-assistant-staff-switch"
                            />
                        </ListGroup>
                    ) : null}
                </>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    caption: { ...typeScale.caption, color: colors.text.secondary },
    muted: { ...typeScale.caption, color: colors.text.tertiary },
});
