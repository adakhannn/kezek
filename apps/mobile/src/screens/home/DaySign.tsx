import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { addCalendarDays, homeDays, type HomeDay, type HomeDayKind } from '@shared-client/homePlates';

import DayStrip, { type DayStripItem } from '../../components/ui/DayStrip';
import Sheet from '../../components/ui/Sheet';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { selectionHaptic } from '../../lib/haptics';
import { formatBookingDateLabel, formatShortMonth } from '../booking/bookingFormat';

import { HOME } from './homeScreenStyles';
import { comingDay } from './nearestTime';

const KINDS: readonly HomeDayKind[] = ['today', 'tomorrow', 'other'];

/**
 * «Сегодня / Завтра / Другой день» (direction §3.2): the amber sign over the edge of the front that all the plates hang from. «Другой день»
 * opens the next 14 days; once one is chosen, the button names it. Days are Asia/Bishkek dates.
 */
export function DaySign({ value, today, onChange }: { value: HomeDay; today: string; onChange: (day: string) => void }) {
    const { t } = useLanguage();
    const [sheetOpen, setSheetOpen] = useState(false);

    const press = (kind: HomeDayKind) => {
        if (kind === 'other') {
            setSheetOpen(true);
            return;
        }
        selectionHaptic();
        onChange(kind === 'today' ? today : addCalendarDays(today, 1));
    };

    return (
        <View style={styles.place}>
            <View style={styles.sign} accessibilityRole="radiogroup" accessibilityLabel={t('home.day.label')} testID="home-day">
                {KINDS.map((kind) => {
                    const selected = kind === value.kind;
                    return (
                        <Pressable
                            key={kind}
                            onPress={() => press(kind)}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected, selected }}
                            style={({ pressed }) => [styles.day, kind === 'other' ? styles.wide : null, selected ? styles.chosen : null, pressed ? styles.pressed : null]}
                            testID={`home-day-${kind}`}
                        >
                            <Text style={[styles.label, selected ? styles.labelChosen : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                                {kind === 'other' && selected ? comingDay(value.day, t.locale) : t(`home.day.${kind}`)}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>
            <DaySheet
                visible={sheetOpen}
                today={today}
                value={value.day}
                onClose={() => setSheetOpen(false)}
                onPick={(day) => {
                    setSheetOpen(false);
                    onChange(day);
                }}
            />
        </View>
    );
}

/** «Выберите день»: the 14 days as day chips; a tap picks and closes. */
function DaySheet({ visible, today, value, onClose, onPick }: {
    visible: boolean;
    today: string;
    value: string;
    onClose: () => void;
    onPick: (day: string) => void;
}) {
    const { t } = useLanguage();
    const days: DayStripItem[] = useMemo(() => homeDays(new Date(`${today}T06:00:00Z`)).map((date, index) => {
        const label = formatBookingDateLabel(date, t.locale);
        return {
            key: date,
            weekday: label.weekday,
            day: String(label.day),
            month: index === 0 || label.day === 1 ? formatShortMonth(date, t.locale) : undefined,
            available: true,
            accessibilityLabel: [date === today ? t('home.day.today') : null, label.weekday, label.dayMonth].filter(Boolean).join(', '),
        };
    }), [today, t]);
    return (
        <Sheet visible={visible} onClose={onClose} title={t('home.day.sheetTitle')} testID="home-day-sheet">
            <View style={styles.sheet}>
                <DayStrip days={days} value={value} onChange={onPick} accessibilityLabel={t('home.day.label')} testID="home-day-sheet-days" />
            </View>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    place: { marginHorizontal: layout.gutter, marginTop: -HOME.dayLift },
    sign: { flexDirection: 'row', gap: space.xs, padding: 6, borderRadius: HOME.plateRadius, backgroundColor: colors.home.sign },
    day: { flex: 1, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xs, borderRadius: 13 },
    wide: { flex: 1.25 },
    chosen: { backgroundColor: colors.home.signDeep },
    pressed: { opacity: colors.interactive.pressedOpacity },
    label: { ...typeScale.button, color: colors.home.onSign },
    labelChosen: { color: colors.home.onFront },
    sheet: { paddingBottom: space.lg },
});
