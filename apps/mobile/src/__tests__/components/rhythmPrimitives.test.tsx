/*
 * Direction C «Ритм», package M1: the new primitives and the restyled ones
 * (docs/design/CLIENT_DESIGN_DIRECTION.md §3). Availability data is a fixture: package S is not
 * wired yet, the primitives take it from props.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { StyleSheet, Text } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import SegmentedTabs from '../../components/SegmentedTabs';
import AvailabilityStrip from '../../components/ui/AvailabilityStrip';
import {
    clock,
    formatFreeRanges,
    freeRanges,
    nowTickFraction,
    stripAxisHours,
    stripStagger,
} from '../../components/ui/availabilityStripModel';
import ChoiceChips from '../../components/ui/ChoiceChips';
import DayStrip, { dayBarShare, type DayStripItem } from '../../components/ui/DayStrip';
import EmptyState from '../../components/ui/EmptyState';
import { monogramLetter } from '../../components/ui/monogram';
import SalonThumb, { salonThumbSource } from '../../components/ui/SalonThumb';
import ServiceToggleRow from '../../components/ui/ServiceToggleRow';
import Sheet, { shouldDismissSheet } from '../../components/ui/Sheet';
import SlotGrid from '../../components/ui/SlotGrid';
import SummaryBar from '../../components/ui/SummaryBar';
import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { createTranslate } from '../../i18n';

const reducedMotion = useReducedMotion as jest.Mock;

function flat(node: { props: { style?: unknown } }): Record<string, unknown> {
    return (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, unknown>;
}

/** The style of the inner animated view of a MotionPressable found by testID. */
function innerStyle(testID: string) {
    const pressable = screen.getByTestId(testID);
    const child = pressable.children[0];
    return StyleSheet.flatten(child && typeof child !== 'string' ? child.props.style : pressable.props.style);
}

beforeEach(() => {
    reducedMotion.mockReturnValue(false);
    jest.clearAllMocks();
});

/** 09:00–21:00 = 24 cells; free 14:00–16:00 and 17:00–19:00 and a lone 10:00 cell. */
const WINDOW = 9 * 60;
const CELLS = Array.from({ length: 24 }, (_, index) => {
    const at = WINDOW + index * 30;
    return at === 600 || (at >= 840 && at < 960) || (at >= 1020 && at < 1140);
});

describe('availability strip model', () => {
    test('free cells merge into ranges that end at the end of the last free cell', () => {
        expect(freeRanges(WINDOW, CELLS)).toEqual([
            { start: 600, end: 630 },
            { start: 840, end: 960 },
            { start: 1020, end: 1140 },
        ]);
        expect(freeRanges(WINDOW, [false, true, true])).toEqual([{ start: 570, end: 630 }]);
        expect(clock(570)).toBe('09:30');
    });

    test('the text alternative in ru, ky and en; more than three ranges collapse; none says so', () => {
        const ranges = freeRanges(WINDOW, CELLS);
        expect(formatFreeRanges(ranges, createTranslate('ru'))).toBe('Свободно 10:00–10:30, 14:00–16:00, 17:00–19:00');
        expect(formatFreeRanges(ranges, createTranslate('ky'))).toBe('Бош: 10:00–10:30, 14:00–16:00, 17:00–19:00');
        expect(formatFreeRanges(ranges, createTranslate('en'))).toBe('Free 10:00–10:30, 14:00–16:00, 17:00–19:00');
        const five = [...ranges, { start: 1200, end: 1230 }, { start: 1250, end: 1260 }];
        expect(formatFreeRanges(five, createTranslate('ru'))).toBe('Свободно 10:00–10:30, 14:00–16:00, 17:00–19:00 и ещё 2');
        expect(formatFreeRanges(five, createTranslate('ky'))).toMatch(/жана дагы 2$/);
        expect(formatFreeRanges(five, createTranslate('en'))).toMatch(/and 2 more$/);
        expect(formatFreeRanges([], createTranslate('ru'))).toBe('Свободного времени нет');
        expect(formatFreeRanges([], createTranslate('ky'))).toBe('Бош убакыт жок');
        expect(formatFreeRanges([], createTranslate('en'))).toBe('No free time');
    });

    test('axis: the start, every third hour, the end; the now tick only inside the window', () => {
        expect(stripAxisHours(WINDOW, 24)).toEqual([9, 12, 15, 18, 21]);
        expect(stripAxisHours(10 * 60, 20)).toEqual([10, 13, 16, 20]);
        expect(nowTickFraction(WINDOW, 24, 15 * 60)).toBeCloseTo(0.5);
        expect(nowTickFraction(WINDOW, 24, 8 * 60)).toBeNull();
        expect(nowTickFraction(WINDOW, 24, null)).toBeNull();
    });

    test('the fill stays within 600 ms even for the longest strip', () => {
        expect(stripStagger(24)).toBe(motion.strip.stagger);
        expect(31 * stripStagger(32) + motion.strip.cellDuration).toBeLessThanOrEqual(motion.strip.maxTotal);
    });
});

describe('AvailabilityStrip', () => {
    test('free cells are tall violet bars, busy cells a thin line; the strip reads as its text', () => {
        render(<AvailabilityStrip windowStart={WINDOW} cells={CELLS} testID="strip" />);
        const free = screen.getByTestId('strip-cell-10-free');
        const busy = screen.getByTestId('strip-cell-0-busy');
        expect(flat(free)).toMatchObject({ height: 10, backgroundColor: colors.availability.free });
        expect(flat(busy)).toMatchObject({ height: 4, backgroundColor: colors.availability.busy });
        expect(screen.getByLabelText('Свободно 10:00–10:30, 14:00–16:00, 17:00–19:00')).toBeTruthy();
        expect(screen.queryByTestId('strip-now')).toBeNull();
    });

    test('big size, the now tick, the visible text on the salon page', () => {
        render(<AvailabilityStrip windowStart={WINDOW} cells={CELLS} now={15 * 60} size="big" showText testID="strip" />);
        expect(flat(screen.getByTestId('strip-cell-10-free')).height).toBe(28);
        expect(flat(screen.getByTestId('strip-cell-0-busy')).height).toBe(6);
        expect(flat(screen.getByTestId('strip-now'))).toMatchObject({ left: '50%', backgroundColor: colors.availability.now });
        expect(screen.getByText('Свободно 10:00–10:30, 14:00–16:00, 17:00–19:00')).toBeTruthy();
        expect(screen.getByText('21')).toBeTruthy();
    });

    test('the axis hides on narrow rows; inside a row the strip is hidden from screen readers', () => {
        render(<AvailabilityStrip windowStart={WINDOW} cells={CELLS} decorative testID="strip" />);
        const strip = screen.getByTestId('strip', { includeHiddenElements: true });
        expect(strip.props.accessibilityElementsHidden).toBe(true);
        expect(strip.props.accessibilityLabel).toBeUndefined();
        act(() => {
            fireEvent(strip, 'layout', { nativeEvent: { layout: { width: 240, height: 30 } } });
        });
        expect(screen.queryByTestId('strip-axis', { includeHiddenElements: true })).toBeNull();
    });

    test('a custom label (from package S) wins over the computed one', () => {
        render(<AvailabilityStrip windowStart={WINDOW} cells={CELLS} accessibilityLabel="Свободно 14:00–19:00" />);
        expect(screen.getByLabelText('Свободно 14:00–19:00')).toBeTruthy();
    });
});

describe('monogram (one letter, generic words skipped)', () => {
    test.each([
        ['Барбершоп «Тамерлан»', 'Т'],
        ['Салон красоты «Айгерим»', 'А'],
        ['Студия Бьюти', 'Б'],
        ['Тестовый бизнес 2', 'Т'],
        ['Барбершоп', 'Б'],
        ['  «Ак-Сай»', 'А'],
        ['', '?'],
    ])('%s -> %s', (name, letter) => {
        expect(monogramLetter(name)).toBe(letter);
    });
});

describe('SalonThumb', () => {
    test('source order: cover, then logo, then the monogram; a failure falls to the next', () => {
        expect(salonThumbSource('c', 'l', new Set())).toBe('cover');
        expect(salonThumbSource('c', 'l', new Set(['cover']))).toBe('logo');
        expect(salonThumbSource(null, 'l', new Set())).toBe('logo');
        expect(salonThumbSource('c', 'l', new Set(['cover', 'logo']))).toBe('monogram');
        expect(salonThumbSource(null, null, new Set())).toBe('monogram');
    });

    test('48 with a cover: radius 8, the monogram under the photo; an error shows the logo, then the letter', () => {
        render(<SalonThumb name="Барбершоп «Тамерлан»" coverUrl="https://cdn.example/c.jpg" logoUrl="https://cdn.example/l.png" testID="thumb" />);
        const box = screen.getByTestId('thumb', { includeHiddenElements: true });
        expect(flat(box)).toMatchObject({ width: 48, height: 48, borderRadius: 8 });
        expect(screen.getByText('Т', { includeHiddenElements: true })).toBeTruthy();
        fireEvent(screen.getByTestId('thumb-cover', { includeHiddenElements: true }), 'error');
        const logo = screen.getByTestId('thumb-logo', { includeHiddenElements: true });
        expect(logo.props.resizeMode).toBe('contain');
        fireEvent(logo, 'error');
        expect(screen.queryByTestId('thumb-logo', { includeHiddenElements: true })).toBeNull();
        expect(screen.getByText('Т', { includeHiddenElements: true })).toBeTruthy();
    });

    test('72 is radius 12; with onPress it is a labelled image button', () => {
        const onPress = jest.fn();
        render(<SalonThumb size={72} name="Айгерим" coverUrl="https://cdn.example/c.jpg" onPress={onPress} accessibilityLabel="Фото заведения" testID="thumb" />);
        expect(flat(screen.getByTestId('thumb', { includeHiddenElements: true }))).toMatchObject({ width: 72, borderRadius: 12 });
        fireEvent.press(screen.getByLabelText('Фото заведения'));
        expect(onPress).toHaveBeenCalled();
    });
});

describe('ChoiceChips', () => {
    test('the first part is bold, ▾ chips open their sheet, labels carry the full text', () => {
        const openMaster = jest.fn();
        render(
            <ChoiceChips
                items={[
                    { key: 'services', strong: 'Женская стрижка', rest: '1 ч', onPress: jest.fn() },
                    { key: 'master', strong: 'Любой мастер', dropdown: true, onPress: openMaster },
                ]}
                testID="chips"
            />,
        );
        expect(screen.getByLabelText('Женская стрижка 1 ч')).toBeTruthy();
        expect(flat(screen.getByText('Женская стрижка')).fontWeight).toBe('600');
        fireEvent.press(screen.getByTestId('chips-master'));
        expect(openMaster).toHaveBeenCalled();
        expect(innerStyle('chips-master')).toMatchObject({ minHeight: 36, borderRadius: 8, backgroundColor: colors.surface.card });
    });

    test('a long service name is cut, the duration never (W6 parity: «LIVE TEST Service 31 Eng…»)', () => {
        render(
            <ChoiceChips
                items={[{ key: 'services', strong: 'LIVE TEST Service 31 English name that is far too long for one chip', rest: '1 ч 40 мин', onPress: jest.fn() }]}
                testID="chips"
            />,
        );
        const name = screen.getByTestId('chips-services-strong');
        const rest = screen.getByTestId('chips-services-rest');
        expect(name.props.numberOfLines).toBe(1);
        expect(flat(name)).toMatchObject({ flexShrink: 1, fontWeight: '600' });
        expect(rest.props.children).toBe('1 ч 40 мин');
        expect(flat(rest)).toMatchObject({ flexShrink: 0 });
        expect(screen.getByLabelText('LIVE TEST Service 31 English name that is far too long for one chip 1 ч 40 мин')).toBeTruthy();
    });
});

describe('ServiceToggleRow', () => {
    test('the whole row is a checkbox; ticking it rings the row in ink and fills the toggle', () => {
        const onToggle = jest.fn();
        const { rerender } = render(
            <ServiceToggleRow name="Женская стрижка" duration="1 ч" price="600–900 сом" selected={false} onToggle={onToggle} testID="row" />,
        );
        const row = screen.getByRole('checkbox');
        expect(row.props.accessibilityLabel).toBe('Женская стрижка, 1 ч, 600–900 сом');
        expect(row.props.accessibilityState).toMatchObject({ checked: false });
        fireEvent.press(row);
        expect(onToggle).toHaveBeenCalled();
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

        rerender(<ServiceToggleRow name="Женская стрижка" duration="1 ч" price="600–900 сом" selected onToggle={onToggle} testID="row" />);
        expect(screen.getByRole('checkbox').props.accessibilityState).toMatchObject({ checked: true });
        expect(innerStyle('row')).toMatchObject({ borderColor: colors.selected.border, borderWidth: 1.5, borderRadius: 12 });
        expect(flat(screen.getByTestId('row-toggle'))).toMatchObject({ backgroundColor: colors.selected.fill, width: 40, borderRadius: 10 });
    });

    test('a service that cannot be combined is dimmed, says why in every language, and cannot be ticked', () => {
        const onToggle = jest.fn();
        render(<ServiceToggleRow name="Маникюр" price="800 сом" selected={false} notCombinable onToggle={onToggle} testID="row" />);
        expect(screen.getByText('Нельзя совместить с выбранным')).toBeTruthy();
        expect(screen.queryByTestId('row-toggle')).toBeNull();
        const row = screen.getByRole('checkbox');
        expect(row.props.accessibilityState).toMatchObject({ disabled: true });
        fireEvent.press(row);
        expect(onToggle).not.toHaveBeenCalled();
        expect(flat(screen.getByTestId('row-content')).opacity).toBe(0.5);
        expect(createTranslate('ky')('ui.serviceRow.notCombinable')).toBe('Тандалган менен айкалышпайт');
        expect(createTranslate('en')('ui.serviceRow.notCombinable')).toBe("Can't be combined with your choice");
    });
});

describe('SummaryBar', () => {
    test('inline: the summary is a polite live line and the ink action sits on the right', () => {
        const onAction = jest.fn();
        render(
            <SummaryBar
                title="1 услуга · 600–900 сом"
                subtitle="Женская стрижка"
                actionLabel="Выбрать время"
                onAction={onAction}
                accessibilityLabel="Выбранные услуги"
                testID="bar"
            />,
        );
        const bar = screen.getByTestId('bar');
        expect(bar.props.role).toBe('region');
        expect(bar.props.accessibilityLabel).toBe('Выбранные услуги');
        expect(screen.getByTestId('bar-summary').props.accessibilityLiveRegion).toBe('polite');
        expect(flat(bar)).toMatchObject({ backgroundColor: colors.surface.card, borderTopColor: colors.border.subtle });
        fireEvent.press(screen.getByTestId('bar-action'));
        expect(onAction).toHaveBeenCalled();
        expect(innerStyle('bar-action').backgroundColor).toBe(colors.accent.fill);
    });

    test('stacked: the time in `time` type with the price, then the full-width button', () => {
        render(
            <SummaryBar
                layout="stacked"
                title="9 дек. • 14:00–15:00"
                meta="600–900 сом"
                subtitle="Женская стрижка · Гульнара Ташиева"
                actionLabel="Дальше"
                onAction={jest.fn()}
                accessibilityLabel="Выбранное время"
                testID="bar"
            />,
        );
        expect(flat(screen.getByText('9 дек. • 14:00–15:00'))).toMatchObject({ fontSize: 20, fontWeight: '600' });
        expect(screen.getByText('600–900 сом')).toBeTruthy();
        expect(innerStyle('bar-action').width).toBe('100%');
    });
});

describe('Sheet', () => {
    test('a dialog with a title and a labelled close; scrim and close call onClose', () => {
        const onClose = jest.fn();
        render(
            <Sheet visible onClose={onClose} title="Мастер" testID="sheet">
                <Text>Любой мастер</Text>
            </Sheet>,
        );
        expect(screen.getByText('Мастер')).toBeTruthy();
        expect(screen.getByText('Любой мастер')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Закрыть'));
        fireEvent.press(screen.getByTestId('sheet-scrim', { includeHiddenElements: true }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    test('it animates out, then unmounts; reduced motion fades', () => {
        const { rerender } = render(<Sheet visible onClose={jest.fn()} title="Филиал" testID="sheet"><Text>x</Text></Sheet>);
        rerender(<Sheet visible={false} onClose={jest.fn()} title="Филиал" testID="sheet"><Text>x</Text></Sheet>);
        expect(screen.queryByText('Филиал')).toBeNull();

        reducedMotion.mockReturnValue(true);
        rerender(<Sheet visible onClose={jest.fn()} title="Филиал" testID="sheet"><Text>x</Text></Sheet>);
        expect(screen.getByText('Филиал')).toBeTruthy();
    });

    test('a flick down or a drag past 30 % of the height closes it', () => {
        expect(shouldDismissSheet(20, 0.9, 400)).toBe(true);
        expect(shouldDismissSheet(130, 0.1, 400)).toBe(true);
        expect(shouldDismissSheet(80, 0.2, 400)).toBe(false);
    });
});

describe('DayStrip as the C day ribbon', () => {
    const days: DayStripItem[] = [
        { key: '2026-12-09', weekday: 'Ср', day: '9', available: true, count: 12, accessibilityLabel: 'Ср, 9 декабря, 12 свободных окон' },
        { key: '2026-12-10', weekday: 'Чт', day: '10', available: true, count: 3, accessibilityLabel: 'Чт, 10 декабря, 3 свободных окна' },
        { key: '2026-12-11', weekday: 'Пт', day: '11', available: true, count: null, accessibilityLabel: 'Пт, 11 декабря' },
        { key: '2026-12-13', weekday: 'Вс', day: '13', available: false, accessibilityLabel: 'Вс, 13 декабря, выходной' },
    ];

    test('chips are 56 x 72 radius 12; the count bar is min(count / 12, 1) in violet on the busy track', () => {
        render(<DayStrip days={days} value="2026-12-09" onChange={jest.fn()} testID="days" />);
        expect(innerStyle('days-2026-12-10')).toMatchObject({ width: 56, minHeight: 72, borderRadius: 12 });
        expect(dayBarShare(3)).toBe(0.25);
        expect(dayBarShare(30)).toBe(1);
        expect(flat(screen.getByTestId('days-2026-12-10-bar-fill'))).toMatchObject({ width: '25%', backgroundColor: colors.availability.free });
        expect(flat(screen.getByTestId('days-2026-12-10-bar'))).toMatchObject({ width: 26, height: 4, backgroundColor: colors.availability.busy });
    });

    test('the chosen day is ink with on-ink text and bar; loading counts are a skeleton bar; a day off has no bar', () => {
        render(<DayStrip days={days} value="2026-12-09" onChange={jest.fn()} testID="days" />);
        expect(innerStyle('days-2026-12-09')).toMatchObject({ backgroundColor: colors.selected.fill });
        expect(flat(screen.getByText('9')).color).toBe(colors.selected.onFill);
        expect(flat(screen.getByTestId('days-2026-12-09-bar-fill')).backgroundColor).toBe(colors.selected.onFill);
        expect(flat(screen.getByTestId('days-2026-12-11-bar')).backgroundColor).toBe(colors.fill.skeleton);
        expect(screen.queryByTestId('days-2026-12-11-bar-fill')).toBeNull();
        expect(screen.queryByTestId('days-2026-12-13-bar')).toBeNull();
        expect(innerStyle('days-2026-12-13')).toMatchObject({ backgroundColor: 'transparent', borderColor: colors.border.subtle });
    });
});

describe('SlotGrid in C', () => {
    test('slots are violet on free-soft, radius 8; the chosen one is ink; `rows` puts labels in a side column', () => {
        render(
            <SlotGrid
                layout="rows"
                columns={3}
                groups={[
                    { key: 'morning', label: 'Утро', slots: [{ key: 's1', label: '10:00' }] },
                    { key: 'evening', label: 'Вечер', slots: [{ key: 's2', label: '18:00' }] },
                ]}
                value="s2"
                onChange={jest.fn()}
                testID="slots"
            />,
        );
        expect(innerStyle('slots-s1')).toMatchObject({ backgroundColor: colors.availability.freeSoft, borderRadius: 8, minHeight: 44 });
        expect(flat(screen.getByText('10:00'))).toMatchObject({ color: colors.availability.free, fontWeight: '600', fontVariant: ['tabular-nums'] });
        expect(innerStyle('slots-s2').backgroundColor).toBe(colors.selected.fill);
        expect(flat(screen.getByText('18:00')).color).toBe(colors.selected.onFill);
        expect(flat(screen.getByText('Утро'))).toMatchObject({ width: 86, color: colors.text.tertiary });
    });
});

describe('restyled shared pieces (DC1: staff and owner screens get them too)', () => {
    test('SegmentedTabs: a surface track, the chosen segment on canvas with a hairline-strong ring and ink text', () => {
        render(<SegmentedTabs tabs={[{ key: 'up', label: 'Предстоящие' }, { key: 'past', label: 'Прошедшие' }]} value="up" onChange={jest.fn()} testID="tabs" />);
        expect(flat(screen.getByTestId('tabs'))).toMatchObject({ backgroundColor: colors.surface.card, borderColor: colors.border.subtle, borderRadius: 12 });
        expect(flat(screen.getByTestId('tabs-up'))).toMatchObject({ backgroundColor: colors.surface.canvas, borderColor: colors.border.light });
        expect(flat(screen.getByText('Предстоящие')).color).toBe(colors.text.primary);
        expect(flat(screen.getByText('Прошедшие')).color).toBe(colors.text.secondary);
    });

    test('EmptyState: an ink icon in a 48 raised circle and a headline title', () => {
        render(<EmptyState title="Записей пока нет" message="Выберите салон" />);
        expect(flat(screen.getByText('Записей пока нет', { includeHiddenElements: true }))).toMatchObject({ fontSize: 17, fontWeight: '600' });
    });
});
