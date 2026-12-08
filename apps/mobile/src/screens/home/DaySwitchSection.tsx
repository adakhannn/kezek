import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import DayStrip, { type DayStripItem } from '../../components/ui/DayStrip';
import Sheet from '../../components/ui/Sheet';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import { useLanguage } from '../../i18n';
import { formatBookingDateLabel, formatShortMonth } from '../booking/bookingFormat';

import { addIsoDays, dayChoiceOf, formatShortDay, homeDays, type HomeDayChoice } from './homeAvailability';

const TRACK_PADDING = 3;

/**
 * «Сегодня / Завтра / Другой день» (direction C §3.2): a full-width segmented control, the chosen
 * segment lifted to the canvas with a hairline-strong ring. «Другой день» opens a sheet with the next
 * 14 days (today and tomorrow included); after a pick the third segment shows that date. Days are
 * Asia/Bishkek dates. Selection changes colour only — no sliding pill; a selection haptic.
 */
export function DaySwitchSection({ day, today, onChange, testID = 'home-day' }: {
    day: string;
    today: string;
    onChange: (day: string) => void;
    testID?: string;
}) {
    const { t } = useLanguage();
    const [sheetOpen, setSheetOpen] = useState(false);
    const choice = dayChoiceOf(day, today);
    const otherLabel = choice === 'other' ? formatShortDay(day, t.locale) : t('discovery.home.day.other');

    const segments: { key: HomeDayChoice; label: string; a11y: string }[] = [
        { key: 'today', label: t('discovery.home.day.today'), a11y: t('discovery.home.day.today') },
        { key: 'tomorrow', label: t('discovery.home.day.tomorrow'), a11y: t('discovery.home.day.tomorrow') },
        {
            key: 'other',
            label: otherLabel,
            a11y: choice === 'other' ? t('discovery.home.day.otherChosen', { date: otherLabel }) : otherLabel,
        },
    ];

    const press = (key: HomeDayChoice) => {
        if (key === 'other') {
            setSheetOpen(true);
            return;
        }
        selectionHaptic();
        onChange(key === 'today' ? today : addIsoDays(today, 1));
    };

    return (
        <>
            <View style={styles.track} accessibilityRole="radiogroup" accessibilityLabel={t('discovery.home.day.label')} testID={testID}>
                {segments.map((segment) => {
                    const selected = segment.key === choice;
                    return (
                        <Pressable
                            key={segment.key}
                            onPress={() => press(segment.key)}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected, selected }}
                            accessibilityLabel={segment.a11y}
                            hitSlop={{ top: TRACK_PADDING, bottom: TRACK_PADDING }}
                            style={[styles.segment, selected ? styles.segmentSelected : null]}
                            testID={`${testID}-${segment.key}`}
                        >
                            <Text
                                style={[styles.label, selected ? styles.labelSelected : null]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                                minimumFontScale={0.8}
                            >
                                {segment.label}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>
            <DaySheet
                visible={sheetOpen}
                today={today}
                value={day}
                onClose={() => setSheetOpen(false)}
                onPick={(picked) => {
                    setSheetOpen(false);
                    onChange(picked);
                }}
                testID={`${testID}-sheet`}
            />
        </>
    );
}

/** «Выберите день»: the 14 days as day chips (the time step's ribbon without counts); tap picks and closes. */
function DaySheet({ visible, today, value, onClose, onPick, testID }: {
    visible: boolean;
    today: string;
    value: string;
    onClose: () => void;
    onPick: (day: string) => void;
    testID: string;
}) {
    const { t } = useLanguage();
    const days: DayStripItem[] = useMemo(() => homeDays(today).map((date, index) => {
        const label = formatBookingDateLabel(date, t.locale);
        const name = [date === today ? t('discovery.home.day.today') : null, label.weekday, label.dayMonth].filter(Boolean).join(', ');
        return {
            key: date,
            weekday: label.weekday,
            day: String(label.day),
            month: index === 0 || label.day === 1 ? formatShortMonth(date, t.locale) : undefined,
            available: true,
            accessibilityLabel: name,
        };
    }), [today, t]);

    return (
        <Sheet visible={visible} onClose={onClose} title={t('discovery.home.day.sheetTitle')} testID={testID}>
            <View style={styles.sheetBody}>
                <DayStrip
                    days={days}
                    value={value}
                    onChange={onPick}
                    accessibilityLabel={t('discovery.home.day.label')}
                    testID={`${testID}-days`}
                />
            </View>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    track: {
        flexDirection: 'row',
        padding: TRACK_PADDING - 1,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    segment: {
        flex: 1,
        minHeight: MIN_TOUCH_TARGET - TRACK_PADDING * 2,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: space.sm,
        borderRadius: radii.card - TRACK_PADDING,
        borderWidth: 1,
        borderColor: 'transparent',
    },
    segmentSelected: { backgroundColor: colors.surface.canvas, borderColor: colors.border.light },
    label: { ...typeScale.callout, color: colors.text.secondary },
    labelSelected: { color: colors.text.primary },
    sheetBody: { paddingBottom: space.lg },
});
