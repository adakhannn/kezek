import { useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { checkCoverFile, removeBusinessCover, uploadBusinessCover } from '../../../lib/businessCover';
import { LogoUploadError } from '../../../lib/businessLogo';
import { getApiErrorStatus } from '../../../lib/errors';
import { logWarn } from '../../../lib/log';
import { displayStorageUrl } from '../../../lib/supabaseProxy';
import { catalogKeys, type BusinessSettings } from './catalogApi';
import { catalogErrorText } from './catalogErrors';

type Message = { variant: 'success' | 'danger'; text: string } | null;

const CHECK_TEXT = {
    tooLarge: 'catalog.business.cover.tooLarge',
    wrongType: 'catalog.business.cover.wrongType',
    tooSmall: 'catalog.business.cover.tooSmall',
} as const;

/**
 * «Обложка салона», the website's BusinessCoverSettingsForm: one wide photo clients see at the top of
 * the salon page and in the catalog. Picked from the library without cropping (the stored file is the
 * whole photo; clients crop it 16:9 around the centre, which this preview shows), sent through
 * POST/DELETE /api/dashboard/business-cover.
 */
export function BusinessCoverForm({ bizId, initial }: { bizId: string; initial: BusinessSettings }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [coverUrl, setCoverUrl] = useState(initial.cover_url ?? null);
    const [busy, setBusy] = useState<{ progress: number } | null>(null);
    const [message, setMessage] = useState<Message>(null);
    const [previewFailed, setPreviewFailed] = useState(false);

    const remember = (cover_url: string | null) =>
        queryClient.setQueryData<BusinessSettings>(catalogKeys.settings(bizId), (current) => current && { ...current, cover_url });

    const pick = async () => {
        if (busy) return;
        setMessage(null);
        let result: ImagePicker.ImagePickerResult;
        try {
            // No editing: the iOS editor crops to a square only, and the cover is stored uncropped.
            result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.8 });
        } catch (error) {
            logWarn('BusinessCoverForm', 'Image library failed', error);
            setMessage({ variant: 'danger', text: t('catalog.business.profile.saveError') });
            return;
        }
        const asset = result.canceled ? null : result.assets?.[0];
        if (!asset) return;
        const check = checkCoverFile({ uri: asset.uri, mimeType: asset.mimeType, fileSize: asset.fileSize, width: asset.width, height: asset.height });
        if (check !== 'ok') {
            setMessage({ variant: 'danger', text: t(CHECK_TEXT[check]) });
            return;
        }
        setBusy({ progress: 0 });
        try {
            const url = await uploadBusinessCover(bizId, { uri: asset.uri, mimeType: asset.mimeType, fileSize: asset.fileSize },
                (progress) => setBusy({ progress }));
            setCoverUrl(url);
            setPreviewFailed(false);
            remember(url);
            setMessage({ variant: 'success', text: t('catalog.business.cover.saved') });
        } catch (error) {
            logWarn('BusinessCoverForm', 'Cover upload failed', error);
            // A 4xx answer carries the server's localized reason (type, size, pixels); anything else is generic.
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
        if (busy || !coverUrl) return;
        setMessage(null);
        setBusy({ progress: 0 });
        try {
            await removeBusinessCover(bizId);
            setCoverUrl(null);
            remember(null);
            setMessage({ variant: 'success', text: t('catalog.business.cover.removed') });
        } catch (error) {
            setMessage({
                variant: 'danger',
                text: getApiErrorStatus(error) === undefined
                    ? t('catalog.business.contactSettings.networkError')
                    : catalogErrorText(error, t('catalog.business.profile.saveError'), t),
            });
        } finally {
            setBusy(null);
        }
    };

    const uploading = busy && busy.progress > 0 ? Math.round(busy.progress * 100) : null;
    const showImage = Boolean(coverUrl) && !previewFailed;

    return (
        <View style={styles.block} testID="settings-cover">
            <Section title={t('catalog.business.cover.heading')} caption={t('catalog.business.cover.intro')}>
                <View style={styles.frame} testID="settings-cover-frame">
                    {showImage ? (
                        <Image
                            source={{ uri: displayStorageUrl(coverUrl!) }}
                            style={StyleSheet.absoluteFill}
                            resizeMode="cover"
                            onError={() => setPreviewFailed(true)}
                            accessibilityLabel={t('catalog.business.cover.alt')}
                            accessibilityIgnoresInvertColors
                            testID="settings-cover-image"
                        />
                    ) : (
                        <Text style={styles.empty}>{t('catalog.business.cover.empty')}</Text>
                    )}
                </View>
                <View style={styles.actions}>
                    <Text style={styles.hint}>{t('catalog.business.cover.hint')}</Text>
                    {uploading !== null ? (
                        <Text style={styles.hint} accessibilityLiveRegion="polite">
                            {t('catalog.business.cover.uploading', { percent: String(uploading) })}
                        </Text>
                    ) : null}
                    <View style={styles.buttons}>
                        <Button
                            title={t(coverUrl ? 'catalog.business.cover.change' : 'catalog.business.cover.upload')}
                            onPress={() => void pick()}
                            variant="outline"
                            size="sm"
                            loading={!!busy}
                            disabled={!!busy}
                            testID="settings-cover-pick"
                        />
                        {coverUrl ? (
                            <Button
                                title={t('catalog.business.cover.remove')}
                                onPress={() => void remove()}
                                variant="ghost"
                                size="sm"
                                disabled={!!busy}
                                testID="settings-cover-remove"
                            />
                        ) : null}
                    </View>
                </View>
            </Section>
            {message ? <FeedbackBanner variant={message.variant} message={message.text} compact /> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.md },
    frame: {
        width: '100%',
        aspectRatio: 16 / 9,
        borderRadius: radii.lg,
        overflow: 'hidden',
        backgroundColor: colors.surface.card,
        alignItems: 'center',
        justifyContent: 'center',
    },
    empty: { ...typeScale.callout, color: colors.text.secondary },
    actions: { gap: space.xs, marginTop: space.md, alignItems: 'flex-start' },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    hint: { ...typeScale.caption, color: colors.text.secondary },
});
