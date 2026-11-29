import { useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import Avatar from '../../../components/ui/Avatar';
import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { checkLogoFile, LogoUploadError, removeBusinessLogo, uploadBusinessLogo } from '../../../lib/businessLogo';
import { getApiErrorStatus } from '../../../lib/errors';
import { logWarn } from '../../../lib/log';
import { catalogApi, catalogKeys, type BusinessSettings } from './catalogApi';
import { catalogErrorText } from './catalogErrors';

type Message = { variant: 'success' | 'danger'; text: string } | null;

/** businesses.description: at most 500 characters, counted as the server does (code points). */
export const DESCRIPTION_MAX = 500;
export const descriptionLength = (value: string) => Array.from(value.replace(/\r\n?/g, '\n').trim()).length;

/**
 * The salon description and photo (package 3), the website's BusinessProfileSettingsForm: clients
 * see them on the salon page, in the catalog and in the app. The photo goes through
 * POST/DELETE /api/dashboard/business-logo, the description through the settings route.
 */
export function BusinessProfileForm({ bizId, bizName, initial }: { bizId: string; bizName: string | null; initial: BusinessSettings }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [logoUrl, setLogoUrl] = useState(initial.logo_url ?? null);
    const [description, setDescription] = useState(initial.description ?? '');
    const [saved, setSaved] = useState(initial.description ?? '');
    const [busy, setBusy] = useState<{ kind: 'photo'; progress: number } | { kind: 'description' } | null>(null);
    const [message, setMessage] = useState<Message>(null);
    const length = descriptionLength(description);
    const tooLong = length > DESCRIPTION_MAX;

    const remember = (patch: Partial<BusinessSettings>) =>
        queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, ...patch });

    const failure = (error: unknown) => ({
        variant: 'danger' as const,
        text: getApiErrorStatus(error) === undefined
            ? t('catalog.business.contactSettings.networkError')
            : catalogErrorText(error, t('catalog.business.profile.saveError'), t),
    });

    const pick = async () => {
        if (busy) return;
        setMessage(null);
        let result: ImagePicker.ImagePickerResult;
        try {
            result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
        } catch (error) {
            logWarn('BusinessProfileForm', 'Image library failed', error);
            setMessage({ variant: 'danger', text: t('catalog.business.profile.saveError') });
            return;
        }
        const asset = result.canceled ? null : result.assets?.[0];
        if (!asset) return;
        const check = checkLogoFile({ uri: asset.uri, mimeType: asset.mimeType, fileSize: asset.fileSize });
        if (check !== 'ok') {
            setMessage({ variant: 'danger', text: t(check === 'tooLarge' ? 'catalog.business.profile.photoTooLarge' : 'catalog.business.profile.photoWrongType') });
            return;
        }
        setBusy({ kind: 'photo', progress: 0 });
        try {
            const url = await uploadBusinessLogo(bizId, { uri: asset.uri, mimeType: asset.mimeType, fileSize: asset.fileSize },
                (progress) => setBusy({ kind: 'photo', progress }));
            setLogoUrl(url);
            remember({ logo_url: url });
            setMessage({ variant: 'success', text: t('catalog.business.profile.photoSaved') });
        } catch (error) {
            logWarn('BusinessProfileForm', 'Logo upload failed', error);
            // A 4xx answer carries the server's localized reason (type, size); anything else is generic.
            const status = error instanceof LogoUploadError ? error.status : 0;
            setMessage({
                variant: 'danger',
                text: status >= 400 && status < 500 && status !== 401 && status !== 429 && !/^HTTP /.test(error instanceof Error ? error.message : '')
                    ? (error as Error).message
                    : t(status === 0 ? 'catalog.business.contactSettings.networkError' : 'catalog.business.profile.saveError'),
            });
        } finally {
            setBusy(null);
        }
    };

    const remove = async () => {
        if (busy || !logoUrl) return;
        setMessage(null);
        setBusy({ kind: 'photo', progress: 0 });
        try {
            await removeBusinessLogo(bizId);
            setLogoUrl(null);
            remember({ logo_url: null });
            setMessage({ variant: 'success', text: t('catalog.business.profile.photoRemoved') });
        } catch (error) {
            setMessage(failure(error));
        } finally {
            setBusy(null);
        }
    };

    const saveDescription = async () => {
        if (busy || tooLong) return;
        setMessage(null);
        setBusy({ kind: 'description' });
        try {
            const result = await catalogApi.saveSettings(bizId, { description });
            const next = result?.description ?? '';
            setDescription(next);
            setSaved(next);
            remember({ description: next || null });
            setMessage({ variant: 'success', text: t('catalog.business.profile.descriptionSaved') });
        } catch (error) {
            setMessage(failure(error));
        } finally {
            setBusy(null);
        }
    };

    const uploading = busy?.kind === 'photo' && busy.progress > 0 ? Math.round(busy.progress * 100) : null;

    return (
        <View style={styles.block} testID="settings-profile">
            <Section title={t('catalog.business.profile.heading')} caption={t('catalog.business.profile.intro')}>
                <View style={styles.photoRow}>
                    <Avatar name={bizName} uri={logoUrl} size={88} testID="settings-profile-logo" />
                    <View style={styles.photoBody}>
                        <Text style={styles.hint}>{t('catalog.business.profile.photoHint')}</Text>
                        {uploading !== null ? (
                            <Text style={styles.hint} accessibilityLiveRegion="polite">
                                {t('catalog.business.profile.photoUploading', { percent: String(uploading) })}
                            </Text>
                        ) : null}
                        <Button
                            title={t(logoUrl ? 'catalog.business.profile.photoChange' : 'catalog.business.profile.photoUpload')}
                            onPress={() => void pick()}
                            variant="outline"
                            size="sm"
                            loading={busy?.kind === 'photo'}
                            disabled={!!busy}
                            testID="settings-profile-photo-pick"
                        />
                        {logoUrl ? (
                            <Button
                                title={t('catalog.business.profile.photoRemove')}
                                onPress={() => void remove()}
                                variant="ghost"
                                size="sm"
                                disabled={!!busy}
                                testID="settings-profile-photo-remove"
                            />
                        ) : null}
                    </View>
                </View>
                <FormField
                    label={t('catalog.business.profile.descriptionLabel')}
                    value={description}
                    onChangeText={setDescription}
                    placeholder={t('catalog.business.profile.descriptionPlaceholder')}
                    multiline
                    numberOfLines={5}
                    error={tooLong ? t('catalog.business.profile.descriptionTooLong') : undefined}
                    hint={tooLong ? undefined : t('catalog.business.profile.descriptionCounter', { count: String(length), max: String(DESCRIPTION_MAX) })}
                    testID="settings-profile-description"
                />
            </Section>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
            <Button
                title={t('catalog.business.profile.descriptionSave')}
                onPress={() => void saveDescription()}
                loading={busy?.kind === 'description'}
                disabled={!!busy || tooLong || description === saved}
                fullWidth
                testID="settings-profile-description-save"
            />
        </View>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.md },
    photoRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg, marginBottom: space.lg },
    photoBody: { flex: 1, minWidth: 0, gap: space.xs, alignItems: 'flex-start' },
    hint: { ...typeScale.caption, color: colors.text.secondary },
});
