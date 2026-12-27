import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ClientAudience } from '@shared-client/audience';
import { categoryName } from '@shared-client/categoryNames';
import type { HomeKind } from '@shared-client/homePlates';

import MotionPressable from '../../components/ui/MotionPressable';
import OfflineBanner from '../../components/ui/OfflineBanner';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';

import { HomeSearchField } from './HomeSearchField';
import { HOME } from './homeScreenStyles';

/** Above the list: a pull down shows the front there, not the page. */
const PULL_HEIGHT = 1000;

/** A button of the filters: white over the front, chosen it turns white with violet words. */
function FrontChip({ label, chosen, more = false, onPress, testID }: {
    label: string;
    chosen: boolean;
    /** It opens a sheet. */
    more?: boolean;
    onPress: () => void;
    testID: string;
}) {
    const color = chosen ? colors.home.signDeep : colors.home.onFront;
    return (
        <MotionPressable
            scale="small"
            onPress={onPress}
            accessibilityRole="button"
            accessibilityState={more ? undefined : { selected: chosen }}
            style={[styles.chip, chosen ? styles.chipChosen : null]}
            testID={testID}
        >
            <Text style={[styles.chipText, { color }]} numberOfLines={1}>{label}</Text>
            {more ? <Ionicons name="chevron-down" size={18} color={color} /> : null}
        </MotionPressable>
    );
}

type HomeFrontProps = {
    q: string;
    kind: string | null;
    /** Null while they are not known. */
    kinds: readonly HomeKind[] | null;
    audience: ClientAudience | null;
    audienceFailed: boolean;
    isOffline: boolean;
    /** The client's own booking or place in a queue: it hangs first, and the title offers another booking. */
    visit: ReactNode;
    onSearch: (query: string) => void;
    onKind: (slug: string | null) => void;
    onAudience: () => void;
    onMap: () => void;
    /** The field is about to be typed in; `y` is where its row stands in the list. */
    onSearchFocus: (y: number) => void;
};

/** The violet front of the home screen (direction §5.1): the promise, the search with the map, and what to look for. */
export function HomeFront({ q, kind, kinds, audience, audienceFailed, isOffline, visit, onSearch, onKind, onAudience, onMap, onSearchFocus }: HomeFrontProps) {
    const { t } = useLanguage();
    const { width } = useWindowDimensions();
    const [note, setNote] = useState('');
    const [findY, setFindY] = useState(0);
    const titleSize = Math.min(42, Math.max(34, width * 0.105));
    // One kind is no choice, so it is not offered.
    const offered = kinds && (kinds.length > 1 || kind) ? kinds : [];

    return (
        <View style={styles.front} testID="home-front">
            <View pointerEvents="none" style={styles.pull} />
            {isOffline ? <OfflineBanner compact style={styles.offline} /> : null}
            {visit}
            <Text
                style={visit ? styles.titleAgain : [styles.title, { fontSize: titleSize, lineHeight: Math.round(titleSize * 1.06), letterSpacing: titleSize * -0.04 }]}
                maxFontSizeMultiplier={1.2}
                accessibilityRole="header"
                testID="home-title"
            >
                {t(visit ? 'home.titleAgain' : 'home.title')}
            </Text>
            {visit ? null : <Text style={styles.lead}>{t('home.lead')}</Text>}
            <View style={[styles.find, visit ? styles.findAgain : null]} onLayout={(event) => setFindY(event.nativeEvent.layout.y)}>
                <HomeSearchField q={q} onSearch={onSearch} onNote={setNote} onFocus={() => onSearchFocus(findY)} />
                <MotionPressable scale="small" onPress={onMap} accessibilityRole="button" accessibilityLabel={t('home.more.map')} style={styles.map} testID="home-map">
                    <Ionicons name="map-outline" size={20} color={colors.home.onFront} />
                </MotionPressable>
            </View>
            {note ? <Text style={styles.hint} accessibilityLiveRegion="polite" testID="home-search-note">{note}</Text> : null}
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={styles.chips}
                contentContainerStyle={styles.chipsContent}
                accessibilityLabel={t('home.kinds.label')}
                testID="home-chips"
            >
                {kinds ? offered.map(({ slug, name }) => (
                    <FrontChip
                        key={slug}
                        label={categoryName(slug, name, t.locale)}
                        chosen={slug === kind}
                        onPress={() => onKind(slug === kind ? null : slug)}
                        testID={`home-kind-${slug}`}
                    />
                )) : [0, 1].map((index) => (
                    <SkeletonBlock key={index} width={118} height={MIN_TOUCH_TARGET} radius={radii.md} style={styles.chipWaiting} />
                ))}
                <FrontChip label={t(`home.who.${audience ?? 'all'}`)} chosen={audience !== null} more onPress={onAudience} testID="home-audience" />
            </ScrollView>
            {audienceFailed ? <Text style={styles.hint} accessibilityRole="alert" testID="audience-save-error">{t('audience.saveError')}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    front: { paddingTop: HOME.front.top, paddingBottom: HOME.front.bottom, paddingHorizontal: layout.gutter, backgroundColor: colors.home.front },
    pull: { position: 'absolute', left: 0, right: 0, top: -PULL_HEIGHT, height: PULL_HEIGHT, backgroundColor: colors.home.front },
    // Amber letters on a translucent amber over violet are hard to read: the banner stands on the page's own colour.
    offline: { marginBottom: space.lg, backgroundColor: colors.surface.page },
    title: { ...typeScale.display, color: colors.home.onFront },
    titleAgain: { ...typeScale.title, color: colors.home.onFront },
    lead: { ...typeScale.body, fontSize: 16, lineHeight: 23, marginTop: space.md, color: colors.home.onFront2 },
    find: { flexDirection: 'row', gap: space.sm, marginTop: space.xl },
    findAgain: { marginTop: space.md },
    map: {
        width: HOME.controlHeight,
        height: HOME.controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: HOME.controlRadius,
        backgroundColor: colors.home.veil,
    },
    hint: { ...typeScale.callout, fontWeight: '400', marginTop: space.sm, color: colors.home.onFront2 },
    chips: { marginTop: space.md, marginHorizontal: -layout.gutter },
    chipsContent: { gap: space.sm, paddingHorizontal: layout.gutter },
    chip: {
        minHeight: MIN_TOUCH_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingHorizontal: 14,
        borderRadius: radii.md,
        backgroundColor: colors.home.veil,
    },
    chipChosen: { backgroundColor: colors.home.onFront },
    chipText: { ...typeScale.bodyMedium },
    chipWaiting: { backgroundColor: colors.home.veil },
});
