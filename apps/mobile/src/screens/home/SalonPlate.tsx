import { memo, useState, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { categoryName } from '@shared-client/categoryNames';
import type { HomeRow, HomeSalon } from '@shared-client/homePlates';
import { publicReviewRating } from '@shared-client/reviewRating';
import { formatVisitTime } from '@shared-client/visitFormat';

import MotionPressable from '../../components/ui/MotionPressable';
import { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, typeScale } from '../../constants/theme';
import { useLanguage, type Translate } from '../../i18n';
import { displayStorageUrl } from '../../lib/supabaseProxy';
import { shortAddress } from '../../utils/address';

import { KindIcon } from './KindIcon';
import { HOME, plateStyles } from './homeScreenStyles';
import { dayWord } from './nearestTime';

/** From one fact to the next, with the dot between them. */
const FACT_GAP = 12;

/** The place's own logo; the picture of what it does until the logo is there, and when it does not load. */
function PlatePicture({ salon }: { salon: HomeSalon }) {
    const [loaded, setLoaded] = useState<string | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    const uri = displayStorageUrl(salon.logo_url);
    return (
        <View style={plateStyles.picture}>
            {uri && loaded === uri ? null : <KindIcon slug={salon.kind?.slug} />}
            {uri && failed !== uri ? (
                <Image
                    source={{ uri }}
                    style={StyleSheet.absoluteFill}
                    resizeMode="cover"
                    onLoad={() => setLoaded(uri)}
                    onError={() => setFailed(uri)}
                    testID={`home-salon-${salon.id}-logo`}
                />
            ) : null}
        </View>
    );
}

/** What it does · ★ 4,9 · «Акция». The dot stands before every fact and is cut off at the start of a line, so none hangs at an edge. */
function Facts({ children }: { children: ReactNode[] }) {
    const facts = children.filter(Boolean);
    if (facts.length === 0) return null;
    return (
        <View style={styles.factsFrame}>
            <View style={styles.facts}>
                {facts.map((fact, index) => (
                    <View key={index} style={styles.fact}>
                        <Text style={[plateStyles.small, styles.dot]}>·</Text>
                        {fact}
                    </View>
                ))}
            </View>
        </View>
    );
}

type PlateProps = {
    row: HomeRow;
    /** The day the list stands on. */
    day: string;
    today: string;
    /** Somebody takes people from its live queue right now. */
    queueOpen: boolean;
    /** Its free time is on the way. */
    loading: boolean;
    onOpen: (row: HomeRow) => void;
};

/** The right side: a time on the shown day is the light button «с 13:30 / Записаться»; a time on another day says which one. */
function PlateTime({ row, day, today, loading, t }: Pick<PlateProps, 'row' | 'day' | 'today' | 'loading'> & { t: Translate }) {
    const { salon, time } = row;
    const testID = `home-salon-${salon.id}-time`;
    if (loading) return <View testID={`${testID}-loading`}><SkeletonBlock width={HOME.timeWidth} height={HOME.timeHeight} radius={radii.md} /></View>;
    if (time.kind === 'none') {
        return <View style={[plateStyles.time, plateStyles.timeNone]} testID={testID}><Text style={plateStyles.noneText}>{t('home.row.noTime')}</Text></View>;
    }
    if (time.kind === 'unknown') {
        return <View style={[plateStyles.time, plateStyles.timeQuiet]} testID={testID}><Text style={plateStyles.timeLone}>{t('home.plate.book')}</Text></View>;
    }
    const start = formatVisitTime(time.startAt, time.tz);
    const here = time.day === day;
    const color = here ? null : plateStyles.quietText;
    return (
        <View style={[plateStyles.time, here ? null : plateStyles.timeQuiet]} testID={testID}>
            <Text style={[plateStyles.timeStart, color]} numberOfLines={1}>{here ? t('home.plate.from', { time: start }) : start}</Text>
            <Text style={[plateStyles.timeWord, color]}>{here ? t('home.plate.book') : dayWord(time.day, today, t)}</Text>
        </View>
    );
}

/** What a screen reader says for the whole plate: the eye's short lines in one sentence. */
function plateLabel({ row, today, queueOpen, loading }: Omit<PlateProps, 'onOpen' | 'day'>, t: Translate): string {
    const { salon, time } = row;
    return [
        salon.name,
        salon.kind ? categoryName(salon.kind.slug, salon.kind.name, t.locale) : null,
        publicReviewRating(salon).kind === 'rated' ? reviewRatingA11yLabel(t, salon) : null,
        row.hasPromotion ? t('home.row.promo') : null,
        shortAddress(row.branch?.address ?? salon.address),
        queueOpen ? t('home.plate.queue') : null,
        !loading && time.kind === 'nearest'
            ? t('home.row.nearestA11y', { when: `${dayWord(time.day, today, t)} ${formatVisitTime(time.startAt, time.tz)}` })
            : null,
        !loading && time.kind === 'none' ? t('home.row.noTime') : null,
    ].filter(Boolean).join(', ');
}

/**
 * One place on the home screen (direction §3.3): what it does with its rating and «Акция», its name, the short address of the branch the
 * time belongs to, «Живая очередь» while somebody takes people from it, and the nearest free time. The whole plate is one link.
 */
export const SalonPlate = memo(function SalonPlate({ onOpen, ...plate }: PlateProps) {
    const { t } = useLanguage();
    const { row, queueOpen } = plate;
    const { salon } = row;
    const id = `home-salon-${salon.id}`;
    const rating = publicReviewRating(salon);
    const address = shortAddress(row.branch?.address ?? salon.address);
    return (
        <MotionPressable
            scale="subtle"
            onPress={() => onOpen(row)}
            accessibilityRole="link"
            accessibilityLabel={plateLabel(plate, t)}
            accessibilityHint={t('discovery.home.openBusinessHint')}
            style={plateStyles.plate}
            testID={id}
        >
            <PlatePicture salon={salon} />
            <View style={plateStyles.about}>
                <Facts>
                    {[
                        salon.kind ? <Text key="kind" style={plateStyles.small}>{categoryName(salon.kind.slug, salon.kind.name, t.locale)}</Text> : null,
                        rating.kind === 'rated' ? <Text key="rating" style={[plateStyles.small, styles.rating]}>{`★\u00a0${rating.label}`}</Text> : null,
                        row.hasPromotion ? <Text key="promo" style={[plateStyles.small, styles.promo]} testID={`${id}-promo`}>{t('home.row.promo')}</Text> : null,
                    ]}
                </Facts>
                <Text style={plateStyles.name} numberOfLines={2}>{salon.name}</Text>
                {address ? <Text style={plateStyles.small} numberOfLines={2}>{address}</Text> : null}
                {queueOpen ? (
                    <View style={styles.queue} testID={`${id}-queue`}>
                        <Ionicons name="people-outline" size={15} color={colors.availability.nowText} />
                        <Text style={styles.queueText}>{t('home.plate.queue')}</Text>
                    </View>
                ) : null}
            </View>
            <PlateTime {...plate} t={t} />
        </MotionPressable>
    );
});

/** The loading shape of a plate. */
export function PlateSkeleton() {
    return (
        <View style={plateStyles.plate} testID="home-plate-skeleton">
            <SkeletonBlock width={HOME.picture} height={HOME.picture} radius={radii.md} />
            <View style={[plateStyles.about, styles.ghostLines]}>
                <SkeletonBlock width="45%" height={12} />
                <SkeletonBlock width="70%" height={16} />
                <SkeletonBlock width="85%" height={12} />
            </View>
            <SkeletonBlock width={HOME.timeWidth} height={HOME.timeHeight} radius={radii.md} />
        </View>
    );
}

const styles = StyleSheet.create({
    factsFrame: { overflow: 'hidden' },
    facts: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: -FACT_GAP },
    fact: { maxWidth: '100%', paddingLeft: FACT_GAP },
    dot: { position: 'absolute', left: 4.5, top: 0 },
    rating: { fontWeight: '500', color: colors.text.primary },
    promo: { fontWeight: '500', color: colors.tone.promo.fg },
    queue: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
    queueText: { ...typeScale.caption, fontWeight: '500', color: colors.availability.nowText },
    ghostLines: { gap: 8 },
});
