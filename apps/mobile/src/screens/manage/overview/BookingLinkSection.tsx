import { useState } from 'react';
import { Linking, Share, StyleSheet, Text, View } from 'react-native';

import Button from '../../../components/ui/Button';
import ButtonRow from '../../../components/ui/ButtonRow';
import Card from '../../../components/ui/Card';
import QrFrame from '../../../components/ui/QrFrame';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useOpenShare } from '../../../hooks/useOpenShare';
import { useLanguage } from '../../../i18n';
import { useShareBookingLink } from './useShareBookingLink';

/**
 * «Ваша ссылка для клиентов» on the owner home (package 3, the website's BookingLinkCard): the public
 * booking link from GET /api/dashboard/overview (built on the server from the site origin), the share
 * sheet and a QR code drawn in the app. The system share sheet carries «Копировать», so «Скопировать»
 * opens it with the bare link (a clipboard module would need a new app build). The poster and the ready texts are on the website.
 */
export function BookingLinkSection({ url, bizName, ready, bookable, first = false, inCatalog = true }: {
    url: string;
    bizName: string | null;
    ready: boolean;
    /** Somebody can be booked already, with a launch step left. */
    bookable: boolean;
    /** Clients can book, but nobody has come yet: the card opens the home and says what is left to do. */
    first?: boolean;
    /** false: the place is not in the catalogue, this link is the only way to it. */
    inCatalog?: boolean;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const share = useShareBookingLink();
    const openShare = useOpenShare();
    const [qrOpen, setQrOpen] = useState(false);
    const failed = () => showToast(t('ops.home.bookingLink.shareFailed'), 'error');
    const caption = first
        ? 'ops.home.bookingLink.first.text'
        : ready ? 'ops.home.bookingLink.description' : bookable ? 'ops.home.bookingLink.notReady' : 'ops.home.bookingLink.notBookable';

    return (
        <Section
            title={t(first ? 'ops.home.bookingLink.first.title' : 'ops.home.bookingLink.title')}
            caption={t(caption)}
            testID="overview-booking-link"
        >
            <Card variant="plain" padding="md" style={styles.card}>
                <Text selectable style={styles.url} testID="overview-booking-link-url">{url}</Text>
                {inCatalog ? null : <Text style={styles.note} testID="overview-booking-link-only">{t('ops.home.bookingLink.linkOnly')}</Text>}
                <ButtonRow columns={2} style={styles.actions}>
                    <Button
                        title={t('ops.home.bookingLink.copy')}
                        accessibilityHint={t('ops.home.bookingLink.copyHint')}
                        onPress={() => { Share.share({ message: url, url }).catch(failed); }}
                        size="sm"
                        testID="overview-booking-link-copy"
                    />
                    <Button
                        title={t('ops.home.bookingLink.share')}
                        onPress={() => void share(url, bizName)}
                        variant="outline"
                        size="sm"
                        testID="overview-booking-link-share"
                    />
                    <Button
                        title={t(qrOpen ? 'ops.home.bookingLink.qrHide' : 'ops.home.bookingLink.qr')}
                        onPress={() => setQrOpen((value) => !value)}
                        variant="outline"
                        size="sm"
                        testID="overview-booking-link-qr-toggle"
                    />
                    <Button
                        title={t('share.open')}
                        accessibilityHint={t('share.openHint')}
                        onPress={() => void openShare.ofBusiness()}
                        variant="outline"
                        size="sm"
                        testID="overview-booking-link-texts"
                    />
                    {/* What the clients will see: the first thing an owner wants to check. */}
                    {first ? (
                        <Button
                            title={t('ops.home.bookingLink.open')}
                            onPress={() => { Linking.openURL(url).catch(failed); }}
                            variant="outline"
                            size="sm"
                            testID="overview-booking-link-open"
                        />
                    ) : null}
                </ButtonRow>
                {qrOpen ? (
                    <View style={styles.qr}>
                        <QrFrame value={url} size={220} label={t('ops.home.bookingLink.qrAlt')} name={bizName} testID="overview-booking-link-qr" />
                        <Text style={styles.hint}>{t('ops.home.bookingLink.qrSaveHint')}</Text>
                    </View>
                ) : null}
            </Card>
        </Section>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.sm },
    url: {
        ...typeScale.body,
        color: colors.text.primary,
        backgroundColor: colors.background.secondary,
        borderRadius: radii.md,
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
    },
    note: { ...typeScale.caption, color: colors.text.secondary },
    actions: { gap: space.sm },
    qr: { alignItems: 'center', gap: space.sm, paddingTop: space.xs },
    hint: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
});
