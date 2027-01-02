import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import Button from '../../components/ui/Button';
import QrFrame from '../../components/ui/QrFrame';
import Sheet from '../../components/ui/Sheet';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { fetchVisitLink, queueErrorMessage } from './queueApi';

const QR_SIZE = 240;
type State = { kind: 'busy' } | { kind: 'ready'; url: string } | { kind: 'failed'; message: string };

/**
 * «QR визита» (docs/WALK_IN_QUEUE.md §17), as on the website: the client in the chair scans it, signs in and keeps this visit. It opens by
 * itself right after «Принять клиента» (`openNow`); every opening asks for a new key, and the former one stops working.
 */
export default function VisitQrButton({ staffId, entryId, openNow, keptBy }: {
    staffId: string;
    entryId: string;
    openNow: boolean;
    /** The client has taken the visit meanwhile: their name. */
    keptBy: string | null;
}) {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [state, setState] = useState<State>({ kind: 'busy' });
    const request = useRef(0);
    const show = useCallback(async () => {
        const id = ++request.current;
        setOpen(true);
        setState({ kind: 'busy' });
        let next: State;
        try {
            next = { kind: 'ready', url: await fetchVisitLink(staffId, entryId) };
        } catch (error) {
            next = { kind: 'failed', message: queueErrorMessage(error, t('queue.visitQr.error'), t) };
        }
        if (id === request.current) setState(next);
    }, [entryId, staffId, t]);
    const opened = useRef(false);
    useEffect(() => {
        if (!openNow || opened.current) return;
        opened.current = true;
        void show();
    }, [openNow, show]);

    return (
        <>
            {keptBy === null ? <Button title={t('queue.visitQr.button')} onPress={() => void show()} size="sm" variant="outline" fullWidth testID={`visit-qr-${entryId}`} /> : null}
            <Sheet visible={open} onClose={() => setOpen(false)} title={t('queue.visitQr.title')} contentStyle={styles.content} testID="visit-qr-sheet">
                {keptBy !== null ? <Text style={styles.done} accessibilityLiveRegion="polite">{t('queue.visitQr.done', { name: keptBy })}</Text>
                    : state.kind === 'busy' ? (
                        <>
                            <SkeletonBlock width={QR_SIZE} height={QR_SIZE} radius={radii.card} />
                            <Text style={styles.hint} accessibilityLiveRegion="polite">{t('queue.visitQr.loading')}</Text>
                        </>
                    ) : state.kind === 'failed' ? (
                        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">{state.message}</Text>
                    ) : (
                        <>
                            <QrFrame value={state.url} size={QR_SIZE} label={t('queue.visitQr.title')} testID="visit-qr-code" />
                            <Text style={styles.hint}>{t('queue.visitQr.hint')}</Text>
                            <Text style={styles.note}>{t('queue.visitQr.skip')}</Text>
                        </>
                    )}
            </Sheet>
        </>
    );
}

const styles = StyleSheet.create({
    content: { alignItems: 'center', gap: space.md, paddingBottom: space.lg },
    hint: { ...typeScale.body, color: colors.text.primary, textAlign: 'center' },
    note: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
    done: { ...typeScale.headline, color: colors.text.primary, textAlign: 'center' },
    error: { ...typeScale.body, color: colors.tone.danger.fg, textAlign: 'center' },
});
