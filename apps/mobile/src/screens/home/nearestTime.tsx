import { StyleSheet, Text, View } from 'react-native';
import { addCalendarDays } from '@shared-client/homePlates';

import { colors } from '../../constants/colors';
import { tabular, typeScale } from '../../constants/theme';
import { useLanguage, type Locale, type Translate } from '../../i18n';

import { formatShortDay, type NearestBlock } from './homeAvailability';

type DayKind = 'today' | 'tomorrow' | 'date';

/** A day of the coming weeks: «Пт, 11 дек.». Without the year over the New Year too: it can be no other one. */
export function comingDay(day: string, locale: Locale, { lower = false } = {}): string {
    return formatShortDay(day, locale, { lower, now: new Date(`${day}T12:00:00Z`) });
}

/** «сегодня», «завтра» or «пт, 11 дек.», as it stands in the middle of a line. */
function wordOf(kind: DayKind, day: string, t: Translate): string {
    return kind === 'date' ? comingDay(day, t.locale, { lower: true }) : t(kind === 'today' ? 'home.row.today' : 'home.row.tomorrow');
}

export function dayWord(day: string, today: string, t: Translate): string {
    return wordOf(day === today ? 'today' : day === addCalendarDays(today, 1) ? 'tomorrow' : 'date', day, t);
}

/** «сегодня 14:00» / «завтра 14:00» / «пт, 11 дек. 14:00»: the nearest time of a map row for screen readers. */
export function nearestWhenText(nearest: NearestBlock, t: Translate): string | null {
    return nearest.kind === 'time' ? `${wordOf(nearest.dayKind, nearest.day, t)} ${nearest.time}` : null;
}

/** The nearest time on the right of a map row and of the map card (direction §5.8). */
export function NearestTime({ nearest, testID }: { nearest: NearestBlock; testID: string }) {
    const { t } = useLanguage();
    if (nearest.kind === 'unknown') return null;
    if (nearest.kind === 'none') {
        return (
            <View style={styles.noneBlock} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={testID}>
                <Text style={styles.none} numberOfLines={2}>{t('home.row.noTime')}</Text>
            </View>
        );
    }
    return (
        <View style={styles.nearest} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={testID}>
            <Text style={styles.time} numberOfLines={1}>{nearest.time}</Text>
            <Text style={[styles.when, nearest.dayKind === 'today' ? styles.whenToday : null]} numberOfLines={1}>
                {wordOf(nearest.dayKind, nearest.day, t)}
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    // The block keeps its width even at 130 % font.
    nearest: { minWidth: 64, alignItems: 'flex-end' },
    time: { ...typeScale.headline, ...tabular, color: colors.text.primary },
    when: { ...typeScale.label, color: colors.text.tertiary },
    whenToday: { color: colors.availability.nowText },
    noneBlock: { maxWidth: 96 },
    none: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'right' },
});
