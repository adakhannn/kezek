import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Button from '../../components/ui/Button';
import QrCode from '../../components/ui/QrCode';
import Sheet from '../../components/ui/Sheet';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { getApiErrorCode, getApiErrorStatus, getErrorMessage, getRawErrorMessage } from '../../lib/errors';

const QR_SIZE = 240;

type State = { kind: 'busy' } | { kind: 'ready'; url: string } | { kind: 'failed'; message: string; canRetry: boolean };

/** What to tell the master: the server's refusal in its own words (already reviewed, five links), else the network text. */
function failure(error: unknown, t: Translate): State {
    const status = getApiErrorStatus(error);
    // The visit's own limit; the general request limiter answers `rate_limit_exceeded` and is worth a retry.
    const linkLimit = status === 429 && getApiErrorCode(error) === 'rate_limit';
    const message = linkLimit ? getRawErrorMessage(error) : getErrorMessage(error, t('staff.reviewQr.error'), t);
    return { kind: 'failed', message: message || t('staff.reviewQr.error'), canRetry: !linkLimit && ![403, 404, 409].includes(status ?? 0) };
}

/**
 * «QR для отзыва» on a visit done (audit P28), as the website's ReviewQrButton: the client scans it at the chair and
 * rates the visit on /r/<token> without signing in. Each press asks the server for a fresh link
 * (POST /api/bookings/[id]/review-link: at most five a visit, each for 14 days).
 */
export function ReviewQrButton({ bookingId }: { bookingId: string }) {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [state, setState] = useState<State>({ kind: 'busy' });
    const request = useRef(0);

    const show = async () => {
        const id = ++request.current;
        setOpen(true);
        setState({ kind: 'busy' });
        let next: State;
        try {
            const response = await apiRequest<{ ok?: boolean; data?: { url?: string } }>(
                `/api/bookings/${encodeURIComponent(bookingId)}/review-link`, { method: 'POST' },
            );
            next = response?.ok && response.data?.url
                ? { kind: 'ready', url: response.data.url }
                : { kind: 'failed', message: t('staff.reviewQr.error'), canRetry: true };
        } catch (error) {
            next = failure(error, t);
        }
        // Closed and pressed again meanwhile: only the last answer is shown.
        if (id === request.current) setState(next);
    };

    return (
        <>
            <Button title={t('staff.reviewQr.button')} onPress={() => void show()} variant="outline" fullWidth testID={`review-qr-${bookingId}`} />
            <Sheet visible={open} onClose={() => setOpen(false)} title={t('staff.reviewQr.title')} contentStyle={styles.content} testID="review-qr-sheet">
                {state.kind === 'busy' ? (
                    <>
                        <SkeletonBlock width={QR_SIZE} height={QR_SIZE} radius={radii.card} />
                        <Text style={styles.hint} accessibilityLiveRegion="polite">{t('staff.reviewQr.loading')}</Text>
                    </>
                ) : null}
                {state.kind === 'failed' ? (
                    <>
                        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">{state.message}</Text>
                        {state.canRetry ? <Button title={t('staff.retry')} onPress={() => void show()} variant="outline" fullWidth testID="review-qr-retry" /> : null}
                    </>
                ) : null}
                {state.kind === 'ready' ? (
                    <>
                        <View style={styles.code}>
                            <QrCode value={state.url} size={QR_SIZE} label={t('staff.reviewQr.title')} testID="review-qr-code" />
                        </View>
                        <Text style={styles.hint}>{t('staff.reviewQr.hint')}</Text>
                        <Text style={styles.link} selectable>{state.url}</Text>
                    </>
                ) : null}
            </Sheet>
        </>
    );
}

const styles = StyleSheet.create({
    content: { alignItems: 'center', gap: space.md, paddingBottom: space.lg },
    code: { borderRadius: radii.card, overflow: 'hidden' },
    hint: { ...typeScale.body, color: colors.text.primary, textAlign: 'center' },
    link: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'center' },
    error: { ...typeScale.body, color: colors.tone.danger.fg, textAlign: 'center' },
});
