import { useState } from 'react';
import { Linking, Share, StyleSheet, Text, View } from 'react-native';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import QrCode from '../../../components/ui/QrCode';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { useShareBookingLink } from './useShareBookingLink';

/**
 * «Ваша ссылка для клиентов» on the owner home (package 3, the website's BookingLinkCard): the public
 * booking link from GET /api/dashboard/overview (built on the server from the site origin), the share
 * sheet and a QR code drawn in the app. The system share sheet carries «Копировать», so «Скопировать»
 * opens it with the bare link (a clipboard module would need a new app build).
 */
export function BookingLinkSection({ url, bizName, ready, bookable, first = false }: {
    url: string;
    bizName: string | null;
    ready: boolean;
    /** Somebody can be booked already, with a launch step left. */
    bookable: boolean;
    /** Clients can book, but nobody has come yet: the card opens the home and says what is left to do. */
    first?: boolean;
}) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const share = useShareBookingLink();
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
                <View style={styles.actions}>
                    <View style={styles.action}>
                        <Button
                            title={t('ops.home.bookingLink.copy')}
                            accessibilityHint={t('ops.home.bookingLink.copyHint')}
                            onPress={() => { Share.share({ message: url, url }).catch(failed); }}
                            size="sm"
                            fullWidth
                            testID="overview-booking-link-copy"
                        />
                    </View>
                    <View style={styles.action}>
                        <Button
                            title={t('ops.home.bookingLink.share')}
                            onPress={() => void share(url, bizName)}
                            variant="outline"
                            size="sm"
                            fullWidth
                            testID="overview-booking-link-share"
                        />
                    </View>
                    <View style={styles.action}>
                        <Button
                            title={t(qrOpen ? 'ops.home.bookingLink.qrHide' : 'ops.home.bookingLink.qr')}
                            onPress={() => setQrOpen((value) => !value)}
                            variant="outline"
                            size="sm"
                            fullWidth
                            testID="overview-booking-link-qr-toggle"
                        />
                    </View>
                    {/* What the clients will see: the first thing an owner wants to check. */}
                    {first ? (
                        <View style={styles.action}>
                            <Button
                                title={t('ops.home.bookingLink.open')}
                                onPress={() => { Linking.openURL(url).catch(failed); }}
                                variant="outline"
                                size="sm"
                                fullWidth
                                testID="overview-booking-link-open"
                            />
                        </View>
                    ) : null}
                </View>
                {qrOpen ? (
                    <View style={styles.qr}>
                        <QrCode value={url} size={220} label={t('ops.home.bookingLink.qrAlt')} testID="overview-booking-link-qr" />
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
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    action: { flexGrow: 1, flexBasis: 96 },
    qr: { alignItems: 'center', gap: space.sm, paddingTop: space.xs },
    hint: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
});
