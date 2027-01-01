import { formatStaffName } from '@shared-client/i18n';
import { useState } from 'react';
import { Share, StyleSheet, Text, useWindowDimensions } from 'react-native';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import Button from './ui/Button';
import ListRow from './ui/ListRow';
import QrFrame from './ui/QrFrame';
import Sheet from './ui/Sheet';

/** The booking link of one master, from the server; null while nobody can book them: a code of theirs would lead to nothing. */
export type StaffQrLink = { url: string; name: string; place: string | null };

/** «Показать QR» of a master (the website's ShowQr): the client points a camera at this screen and lands on the booking. `own`: the master shows theirs. */
export function StaffQrRow({ link, own = false }: { link: StaffQrLink | null | undefined; own?: boolean }) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const { width } = useWindowDimensions();
    const [open, setOpen] = useState(false);
    if (!link) return null;
    const name = formatStaffName(link.name, locale);
    return (
        <>
            <ListRow icon="qr-code-outline" title={t('share.qr.show')} onPress={() => setOpen(true)} testID="staff-qr" />
            <Sheet visible={open} onClose={() => setOpen(false)} title={t(own ? 'share.qr.own' : 'share.qr.title')} contentStyle={styles.content} testID="staff-qr-sheet">
                <QrFrame value={link.url} size={Math.min(240, width - 140)} label={t('share.qr.alt', { name })} name={name} place={link.place} testID="staff-qr-code" />
                <Text style={styles.hint}>{t(own ? 'share.qr.hint.own' : 'share.qr.hint.master')}</Text>
                <Button
                    title={t('ops.home.bookingLink.share')}
                    onPress={() => { Share.share({ message: link.url, url: link.url }).catch(() => showToast(t('ops.home.bookingLink.shareFailed'), 'error')); }}
                    variant="outline"
                    fullWidth
                    testID="staff-qr-share"
                />
                <Text style={styles.link} selectable>{link.url}</Text>
            </Sheet>
        </>
    );
}

const styles = StyleSheet.create({
    content: { alignItems: 'center', gap: space.md, paddingBottom: space.lg },
    hint: { ...typeScale.body, color: colors.text.primary, textAlign: 'center' },
    link: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'center' },
});
