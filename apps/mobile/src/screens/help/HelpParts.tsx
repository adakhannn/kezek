import { Ionicons } from '@expo/vector-icons';
import type { HelpPoints } from '@shared-client/help';
import { StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';

const { home } = colors;

/** The name of the guide on the sign of Kelchi, hung on a rope: the cover of the presentations and of /help on the site. */
export function HelpFront({ title, lead }: { title: string; lead: string }) {
    return (
        <View style={styles.front}>
            <View style={styles.hang} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <View style={[styles.rope, styles.ropeLeft]} />
                <View style={[styles.rope, styles.ropeRight]} />
                <View style={styles.nail} />
            </View>
            <View style={styles.sign}><Text style={styles.signText} accessibilityRole="header">{title}</Text></View>
            <Text style={styles.lead}>{lead}</Text>
        </View>
    );
}

/** What the role gets: three ticks. */
export function HelpGives({ points }: { points: HelpPoints }) {
    return (
        <View style={styles.block}>
            <Text style={styles.heading} accessibilityRole="header">{points.title}</Text>
            {points.items.map(([heading, text]) => (
                <View key={heading} style={styles.give} accessible>
                    <View style={styles.tick}><Ionicons name="checkmark" size={18} color={home.onFront} /></View>
                    <View style={styles.giveText}>
                        <Text style={styles.giveHeading}>{heading}</Text>
                        <Text style={styles.giveBody}>{text}</Text>
                    </View>
                </View>
            ))}
        </View>
    );
}

/** Where to start, or the day in short: amber cards. */
export function HelpPlan({ points }: { points: HelpPoints }) {
    return (
        <View style={styles.block}>
            <Text style={styles.heading} accessibilityRole="header">{points.title}</Text>
            {points.items.map(([heading, text]) => (
                <View key={heading} style={styles.plan} accessible>
                    <Text style={styles.planHeading}>{heading}</Text>
                    <Text style={styles.planText}>{text}</Text>
                </View>
            ))}
        </View>
    );
}

/** The name of a chapter: a small sign of the same kind. */
export function HelpChapter({ title }: { title: string }) {
    return <View style={styles.chapter}><Text style={styles.chapterText} accessibilityRole="header">{title}</Text></View>;
}

const styles = StyleSheet.create({
    front: { alignItems: 'center', borderRadius: 28, backgroundColor: home.front, paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xxl },
    hang: { width: 120, height: 40, marginBottom: -space.sm },
    rope: { position: 'absolute', top: 21, width: 62, height: 4, borderRadius: 2, backgroundColor: home.onFront },
    ropeLeft: { left: 3, transform: [{ rotate: '-32deg' }] },
    ropeRight: { right: 3, transform: [{ rotate: '32deg' }] },
    nail: { position: 'absolute', top: 0, left: 53, width: 14, height: 14, borderRadius: 7, backgroundColor: home.onFront },
    sign: { maxWidth: '100%', borderRadius: 24, backgroundColor: home.sign, paddingHorizontal: space.xxl, paddingVertical: space.md, transform: [{ rotate: '-2deg' }] },
    signText: { ...typeScale.display, fontSize: 32, lineHeight: 38, fontWeight: '700', color: home.signDeep, textAlign: 'center' },
    lead: { ...typeScale.headline, fontWeight: '400', color: home.onFront, textAlign: 'center', marginTop: space.lg },
    block: { gap: space.md },
    heading: { ...typeScale.title, color: colors.text.primary },
    give: { flexDirection: 'row', gap: space.md },
    tick: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: home.front },
    giveText: { flex: 1, gap: 2 },
    giveHeading: { ...typeScale.headline, color: colors.text.primary },
    giveBody: { ...typeScale.body, color: colors.text.secondary },
    plan: { borderRadius: 24, backgroundColor: home.sign, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.xs },
    planHeading: { ...typeScale.headline, fontWeight: '700', color: home.signDeep },
    planText: { ...typeScale.bodyMedium, color: home.onSign },
    chapter: { alignSelf: 'flex-start', borderRadius: 14, backgroundColor: home.sign, paddingHorizontal: space.lg, paddingVertical: space.xs, transform: [{ rotate: '-1.5deg' }] },
    chapterText: { ...typeScale.time, fontWeight: '700', color: home.signDeep },
});
