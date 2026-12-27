import { StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { layout, space, tabular, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';

import { HOME } from './homeScreenStyles';

const STEPS = ['time', 'name', 'come'] as const;

/** «Можно и без записи»: only while some place lets clients take a place in its queue themselves. */
function LiveQueue() {
    const { t } = useLanguage();
    return (
        <View style={styles.queue} testID="home-live-queue">
            <Text style={styles.title} accessibilityRole="header">{t('home.queue.title')}</Text>
            <Text style={styles.text}>{t('home.queue.text')}</Text>
            <View style={styles.example}>
                <Text style={styles.ahead}>2</Text>
                <Text style={styles.exampleText}>{t('home.queue.example')}</Text>
            </View>
            <Text style={styles.exampleNote}>{t('home.queue.exampleNote')}</Text>
        </View>
    );
}

/** Under the board (direction §5.1): how a booking goes, for who sees such a service for the first time. */
export function HowItWorks({ queueExists }: { queueExists: boolean }) {
    const { t } = useLanguage();
    return (
        <View style={styles.after} testID="home-how">
            <View>
                <Text style={styles.title} accessibilityRole="header">{t('home.how.title')}</Text>
                <View style={styles.steps}>
                    {STEPS.map((step, index) => (
                        <View key={step} style={styles.step} accessible>
                            <View style={styles.number}><Text style={styles.numberText}>{index + 1}</Text></View>
                            <View style={styles.about}>
                                <Text style={styles.stepTitle}>{t(`home.how.${step}.title`)}</Text>
                                <Text style={styles.stepText}>{t(`home.how.${step}.text`)}</Text>
                            </View>
                        </View>
                    ))}
                </View>
            </View>
            {queueExists ? <LiveQueue /> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    after: { gap: 40, marginTop: 44, marginHorizontal: layout.gutter },
    title: { ...typeScale.title, fontSize: 22, lineHeight: 27, color: colors.text.primary },
    text: { ...typeScale.body, marginTop: 6, color: colors.text.secondary },
    steps: { gap: 18, marginTop: 18 },
    step: { flexDirection: 'row', gap: space.md },
    number: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.availability.freeSoft },
    numberText: { ...typeScale.bodyStrong, ...tabular, fontWeight: '700', color: colors.availability.free },
    about: { flex: 1, minWidth: 0 },
    stepTitle: { ...typeScale.bodyStrong, fontSize: 16, color: colors.text.primary },
    stepText: { ...typeScale.body, color: colors.text.secondary },
    queue: { padding: space.xl, borderRadius: HOME.plateRadius, backgroundColor: colors.surface.card },
    example: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        marginTop: space.lg,
        paddingTop: 14,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.light,
    },
    ahead: { ...typeScale.display, ...tabular, fontSize: 34, lineHeight: 38, color: colors.availability.nowText },
    exampleText: { ...typeScale.bodyMedium, flex: 1, lineHeight: 20, color: colors.text.primary },
    exampleNote: { ...typeScale.caption, marginTop: space.sm, color: colors.text.secondary },
});
