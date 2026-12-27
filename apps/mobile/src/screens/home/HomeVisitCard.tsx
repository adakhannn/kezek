import type { ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { branchDirectionsUrl } from '../../lib/branchMap';
import { shortAddress } from '../../utils/address';
import { ticketHeadline, ticketTime } from '../queue/clientQueueApi';

import { SignButton } from './SignButton';
import { HOME } from './homeScreenStyles';
import { visitText, type HomeVisit } from './homeVisit';

/** The rope over one nail: two slopes of 120 × 31. */
const ROPE = { width: 250, height: 38, slope: 124, lean: 14.5, thick: 4.5, nail: 16 } as const;

function RopeOverNail() {
    return (
        <View pointerEvents="none" style={styles.ropePlace}>
            <View style={styles.ropeFrame}>
                <View style={[styles.slope, { left: 65 - ROPE.slope / 2, transform: [{ rotate: `-${ROPE.lean}deg` }] }]} />
                <View style={[styles.slope, { left: 185 - ROPE.slope / 2, transform: [{ rotate: `${ROPE.lean}deg` }] }]} />
                <View style={styles.nail} />
            </View>
        </View>
    );
}

function VisitSign({ label, kind, time, lines, directions, children }: {
    label: string;
    kind: string;
    time: string;
    lines: (string | null | undefined)[];
    directions: string | null;
    children: ReactNode;
}) {
    const { t } = useLanguage();
    return (
        <View style={styles.place} accessibilityLabel={label} testID="home-visit">
            <RopeOverNail />
            <View style={styles.sign}>
                <Text style={styles.kind}>{kind}</Text>
                <Text style={styles.time} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.3}>{time}</Text>
                {lines.filter(Boolean).map((line) => <Text key={line} style={styles.line}>{line}</Text>)}
                <View style={styles.actions}>
                    {children}
                    {directions ? (
                        <View style={styles.action}>
                            <SignButton
                                title={t('cabinet.details.directions')}
                                look="outlined"
                                link
                                onPress={() => { Linking.openURL(directions).catch(() => undefined); }}
                                testID="home-visit-directions"
                            />
                        </View>
                    ) : null}
                </View>
            </View>
        </View>
    );
}

/**
 * The client's own visit as the first sign of the home screen (direction §5.1): when and where, the way to it, and the booking itself. A
 * place in a live queue comes before a booking.
 */
export function HomeVisitCard({ visit, now, onOpenBooking, onOpenQueue }: {
    visit: HomeVisit;
    now: Date;
    onOpenBooking: (id: string) => void;
    onOpenQueue: (entryId: string) => void;
}) {
    const { t } = useLanguage();
    if (visit.kind === 'queue') {
        const { entry } = visit;
        const time = entry.status === 'waiting' && entry.fits_today ? ticketTime(entry) : null;
        return (
            <VisitSign
                label={t('queue.client.ticket.title')}
                kind={t('home.plate.queue')}
                time={ticketHeadline(entry, t)}
                lines={[
                    time ? t('home.visit.comeAt', { time }) : null,
                    [entry.business?.name, shortAddress(entry.branch?.address)].filter(Boolean).join(', '),
                ]}
                directions={branchDirectionsUrl({ address: entry.branch?.address })}
            >
                <View style={styles.action}>
                    <SignButton title={t('home.visit.myPlace')} look="solid" link onPress={() => onOpenQueue(entry.id)} testID="home-visit-open" />
                </View>
            </VisitSign>
        );
    }
    const text = visitText(visit, now, t);
    return (
        <VisitSign
            label={t('home.visit.own')}
            kind={text.kind}
            time={text.when}
            lines={[text.where, text.address]}
            directions={branchDirectionsUrl(visit.branch)}
        >
            <View style={styles.action}>
                <SignButton title={t('booking.done.open')} look="solid" link onPress={() => onOpenBooking(visit.id)} testID="home-visit-open" />
            </View>
        </VisitSign>
    );
}

const styles = StyleSheet.create({
    place: { marginTop: 22, marginBottom: 26 },
    ropePlace: { position: 'absolute', left: 0, right: 0, top: 3 - ROPE.height, alignItems: 'center' },
    ropeFrame: { width: ROPE.width, height: ROPE.height },
    slope: { position: 'absolute', top: 24.5 - ROPE.thick / 2, width: ROPE.slope, height: ROPE.thick, backgroundColor: colors.home.onFront },
    nail: {
        position: 'absolute',
        left: (ROPE.width - ROPE.nail) / 2,
        top: 1,
        width: ROPE.nail,
        height: ROPE.nail,
        borderRadius: ROPE.nail / 2,
        backgroundColor: colors.home.onFront,
    },
    sign: { padding: 18, borderRadius: HOME.signRadius, backgroundColor: colors.home.sign },
    kind: { ...typeScale.bodyStrong, color: colors.home.onSign },
    time: { ...typeScale.display, lineHeight: 33, letterSpacing: -1.1, marginTop: 2, color: colors.home.onSign },
    line: { ...typeScale.body, marginTop: space.xs, color: colors.home.onSign },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: 14 },
    // Side by side while the words fit, else one under another.
    action: { flexGrow: 1, flexBasis: 132 },
});
