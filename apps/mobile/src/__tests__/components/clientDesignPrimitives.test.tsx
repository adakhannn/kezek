import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import Logo from '../../components/Logo';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import DayStrip, { type DayStripItem } from '../../components/ui/DayStrip';
import EnterView from '../../components/ui/EnterView';
import MotionPressable from '../../components/ui/MotionPressable';
import { monogramColors, monogramLetter } from '../../components/ui/monogram';
import { enterAnimation, selectCheckAnimation } from '../../components/ui/motionPresets';
import RibbonProgress from '../../components/ui/RibbonProgress';
import SalonLogo from '../../components/ui/SalonLogo';
import { OptionRow } from '../../components/ui/SelectionRow';
import SlotGrid from '../../components/ui/SlotGrid';
import SuccessCheck from '../../components/ui/SuccessCheck';
import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { FONT_FAMILY, radii, typeScale } from '../../constants/theme';
import { errorHaptic, selectionHaptic, successHaptic } from '../../lib/haptics';

const reducedMotion = useReducedMotion as jest.Mock;

/** The style of the inner animated view of a MotionPressable found by testID. */
function innerStyle(testID: string) {
    const pressable = screen.getByTestId(testID);
    return StyleSheet.flatten(pressable.children[0] && typeof pressable.children[0] !== 'string' ? pressable.children[0].props.style : pressable.props.style);
}

beforeEach(() => {
    reducedMotion.mockReturnValue(false);
    jest.clearAllMocks();
});

describe('tokens', () => {
    test('the type scale uses Geist and the direction C sizes (§2.3), weights 400–600', () => {
        expect(typeScale.display).toMatchObject({ fontFamily: FONT_FAMILY, fontSize: 28, lineHeight: 34, fontWeight: '600' });
        expect(typeScale.title).toMatchObject({ fontSize: 24, lineHeight: 28, fontWeight: '600' });
        expect(typeScale.time).toMatchObject({ fontSize: 20, lineHeight: 24, fontWeight: '600', fontVariant: ['tabular-nums'] });
        expect(typeScale.headline).toMatchObject({ fontSize: 17, lineHeight: 22, fontWeight: '600' });
        expect(typeScale.bodyMedium).toMatchObject({ fontSize: 15, lineHeight: 22, fontWeight: '500' });
        expect(typeScale.button).toMatchObject({ fontSize: 15, lineHeight: 20, fontWeight: '600' });
        expect(typeScale.callout).toMatchObject({ fontSize: 14, lineHeight: 20, fontWeight: '500' });
        expect(typeScale.label).toMatchObject({ fontSize: 12, lineHeight: 16, fontWeight: '500' });
        expect(typeScale.micro).toMatchObject({ fontSize: 11, lineHeight: 14, fontVariant: ['tabular-nums'] });
        expect(typeScale.body).toMatchObject({ fontFamily: 'Geist', fontSize: 15, lineHeight: 22 });
        expect(typeScale.caption).toMatchObject({ fontSize: 13, lineHeight: 18 });
    });

    test('the brand is one violet and the primary fill is ink', () => {
        expect(colors.brand.violet).toBe('#a888f2');
        expect(colors.accent.fill).toBe('#f1f3f6');
        expect(colors.accent.fillPressed).toBe('#d4d8df');
        expect(colors.accent.onFill).toBe('#0b0c0f');
    });

    test('radii and motion tokens of direction C', () => {
        expect(radii).toMatchObject({ card: 12, chip: 8, sheet: 16, lg: 16 });
        expect(motion.pressScale).toEqual({ subtle: 0.98, firm: 0.97, small: 0.95 });
        expect(motion.press).toMatchObject({ duration: 100, reducedOpacity: 0.85, release: { duration: 220, dampingRatio: 0.7 } });
        expect(motion.sheet).toMatchObject({ duration: 300, dampingRatio: 0.8, leaveDuration: 180 });
        expect(motion.strip).toMatchObject({ cellDuration: 320, stagger: 10, maxTotal: 600 });
        expect(motion.skeleton).toEqual({ period: 1200, minOpacity: 0.6 });
    });
});

describe('Button (direction C: ink primary)', () => {
    test('the primary button is one solid ink fill with dark text, radius 12, no gradient', () => {
        render(<Button title="Записаться" onPress={jest.fn()} testID="cta" />);
        expect(innerStyle('cta')).toMatchObject({ backgroundColor: colors.accent.fill, borderRadius: 12, minHeight: 48 });
        expect(StyleSheet.flatten(screen.getByText('Записаться').props.style)).toMatchObject({ color: '#0b0c0f', fontSize: 15, fontWeight: '600' });
    });

    test('outline, secondary, ghost and danger text read as clearly not primary', () => {
        render(
            <>
                <Button title="Перенести" variant="outline" onPress={jest.fn()} testID="outline" />
                <Button title="Сохранить черновик" variant="secondary" onPress={jest.fn()} testID="secondary" />
                <Button title="На главную" variant="ghost" onPress={jest.fn()} testID="ghost" />
                <Button title="Отменить запись" variant="dangerText" onPress={jest.fn()} testID="danger" />
            </>,
        );
        expect(innerStyle('outline')).toMatchObject({ backgroundColor: colors.surface.card, borderWidth: 1, borderColor: colors.border.light });
        expect(innerStyle('secondary')).toMatchObject({ backgroundColor: colors.surface.elevated, borderColor: colors.border.subtle });
        expect(innerStyle('ghost').backgroundColor).toBe('transparent');
        expect(innerStyle('danger').backgroundColor).toBe('transparent');
        for (const id of ['outline', 'secondary', 'ghost', 'danger']) {
            expect(innerStyle(id).backgroundColor).not.toBe(colors.accent.fill);
        }
        expect(StyleSheet.flatten(screen.getByText('Перенести').props.style).color).toBe(colors.text.primary);
        expect(StyleSheet.flatten(screen.getByText('На главную').props.style).color).toBe(colors.accent.text);
        expect(StyleSheet.flatten(screen.getByText('Отменить запись').props.style).color).toBe(colors.tone.danger.fg);
    });

    test('a pressed primary darkens slightly', () => {
        const view = render(<Button title="Дальше" onPress={jest.fn()} testID="cta" />);
        fireEvent(screen.getByTestId('cta'), 'pressIn');
        view.rerender(<Button title="Дальше" onPress={jest.fn()} testID="cta" />);
        expect(innerStyle('cta').backgroundColor).toBe(colors.accent.fillPressed);
    });

    test('a loading button keeps its label (and so its width) and shows a spinner', () => {
        render(<Button title="Записаться" onPress={jest.fn()} loading testID="cta" />);
        expect(screen.getByText('Записаться')).toBeTruthy();
        expect(screen.getByTestId('cta-spinner')).toBeTruthy();
        expect(screen.getByTestId('cta').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    });

    test('a disabled primary is plainly grey', () => {
        render(<Button title="Дальше" onPress={jest.fn()} disabled testID="cta" />);
        expect(innerStyle('cta')).toMatchObject({ backgroundColor: colors.surface.elevated });
    });
});

describe('motion and reduced motion', () => {
    test('press scales to 0.97; with reduced motion it only dims', () => {
        const first = render(<MotionPressable onPress={jest.fn()} testID="p"><></></MotionPressable>);
        fireEvent(screen.getByTestId('p'), 'pressIn');
        first.rerender(<MotionPressable onPress={jest.fn()} testID="p"><></></MotionPressable>);
        expect(innerStyle('p').transform).toEqual([{ scale: 0.97 }]);
        first.unmount();

        reducedMotion.mockReturnValue(true);
        const reduced = render(<MotionPressable onPress={jest.fn()} testID="p"><></></MotionPressable>);
        fireEvent(screen.getByTestId('p'), 'pressIn');
        reduced.rerender(<MotionPressable onPress={jest.fn()} testID="p"><></></MotionPressable>);
        expect(innerStyle('p').transform).toEqual([{ scale: 1 }]);
        expect(innerStyle('p').opacity).toBe(motion.press.reducedOpacity);
    });

    test('enter staggers the first six items only, and reduced motion drops the stagger', () => {
        const first = enterAnimation(0, false) as unknown as { definition: Record<string, unknown> };
        expect(first.definition[0]).toMatchObject({ opacity: 0, transform: [{ translateY: 8 }] });
        expect(enterAnimation(3, true)).toHaveProperty('__layoutAnimation', 'FadeIn');
        expect(selectCheckAnimation(true)).toHaveProperty('__layoutAnimation', 'FadeIn');
        render(<EnterView index={2} testID="enter"><></></EnterView>);
        expect(screen.getByTestId('enter')).toBeTruthy();
    });
});

describe('haptics', () => {
    test('selection, success and error call expo-haptics', () => {
        selectionHaptic();
        successHaptic();
        errorHaptic();
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
        expect(Haptics.notificationAsync).toHaveBeenCalledWith('error');
    });

    test('choosing a chip ticks once and reports the key', () => {
        const onChange = jest.fn();
        render(<ChipGroup options={[{ key: 'a', label: 'Все' }, { key: 'b', label: 'Стрижка' }]} value="a" onChange={onChange} testID="chips" />);
        fireEvent.press(screen.getByTestId('chips-b'));
        expect(onChange).toHaveBeenCalledWith('b');
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
        expect(innerStyle('chips-a')).toMatchObject({ backgroundColor: colors.accent.fill });
    });
});

describe('RibbonProgress', () => {
    test('is a progress bar named by the step and filled to its share', () => {
        render(<RibbonProgress step={2} total={5} label="Шаг 2 из 5: Услуга" testID="progress" />);
        const bar = screen.getByRole('progressbar');
        expect(bar.props.accessibilityLabel).toBe('Шаг 2 из 5: Услуга');
        expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 5, now: 2 });
        const fill = StyleSheet.flatten(screen.getByTestId('progress-fill').props.style);
        expect(fill.width).toBe('40%');
        expect(fill.backgroundColor).toBe(colors.brand.violet);
        expect(fill.transitionDuration).toBe(280);
    });

    test('with reduced motion the fill jumps instead of growing', () => {
        reducedMotion.mockReturnValue(true);
        render(<RibbonProgress step={1} total={4} label="x" testID="progress" />);
        expect(StyleSheet.flatten(screen.getByTestId('progress-fill').props.style).transitionDuration).toBe(0);
    });
});

describe('SuccessCheck', () => {
    test('is one image with its label', () => {
        render(<SuccessCheck accessibilityLabel="Вы записаны" />);
        expect(screen.getByLabelText('Вы записаны')).toBeTruthy();
    });
});

describe('SalonLogo and Avatar', () => {
    test('a salon without a logo shows its first letter on a stable muted fill', () => {
        expect(monogramLetter('Тестовый бизнес 2')).toBe('Т');
        expect(monogramLetter('  «Ак-Сай»')).toBe('А');
        expect(monogramLetter('')).toBe('?');
        expect(monogramColors('Тестовый бизнес 2')).toBe(monogramColors('Тестовый бизнес 2'));
        render(<SalonLogo name="Тестовый бизнес 2" testID="logo" />);
        expect(screen.getByText('Т', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.queryByTestId('logo-image', { includeHiddenElements: true })).toBeNull();
    });

    test('a logo fades in over the monogram, which comes back if the image fails', () => {
        render(<SalonLogo name="Barber" uri="https://cdn.example/logo.png" testID="logo" />);
        const image = screen.getByTestId('logo-image', { includeHiddenElements: true });
        expect(screen.getByText('B', { includeHiddenElements: true })).toBeTruthy();
        fireEvent(image, 'error');
        expect(screen.queryByTestId('logo-image', { includeHiddenElements: true })).toBeNull();
    });

    test('Avatar initials use the muted palette', () => {
        render(<Avatar name="Айгерим Касымова" testID="avatar" />);
        const wrap = StyleSheet.flatten(screen.getByTestId('avatar', { includeHiddenElements: true }).props.style);
        expect(colors.monogram.map((pair) => pair.bg)).toContain(wrap.backgroundColor);
    });
});

describe('DayStrip', () => {
    const days: DayStripItem[] = [
        { key: '2026-12-07', weekday: 'Пн', day: '7', month: 'дек.', available: true, accessibilityLabel: 'Пн, 7 декабря' },
        { key: '2026-12-08', weekday: 'Вт', day: '8', available: false, accessibilityLabel: 'Вт, 8 декабря, нет свободного времени' },
        { key: '2026-12-09', weekday: 'Ср', day: '9', available: true, accessibilityLabel: 'Ср, 9 декабря' },
    ];

    test('a day without free time is disabled, struck through and fully labelled', () => {
        const onChange = jest.fn();
        render(<DayStrip days={days} value="2026-12-07" onChange={onChange} testID="days" />);
        const off = screen.getByLabelText('Вт, 8 декабря, нет свободного времени');
        expect(off.props.accessibilityState).toMatchObject({ disabled: true });
        fireEvent.press(off);
        expect(onChange).not.toHaveBeenCalled();
        expect(StyleSheet.flatten(screen.getByText('8').props.style)).toMatchObject({ textDecorationLine: 'line-through' });
        // No words inside a chip: only weekday, number and the month where it changes.
        expect(screen.queryByText(/Выходн/)).toBeNull();
    });

    test('choosing a day selects it with a tick', () => {
        const onChange = jest.fn();
        render(<DayStrip days={days} value="2026-12-07" onChange={onChange} testID="days" />);
        expect(screen.getByLabelText('Пн, 7 декабря').props.accessibilityState).toMatchObject({ selected: true });
        fireEvent.press(screen.getByLabelText('Ср, 9 декабря'));
        expect(onChange).toHaveBeenCalledWith('2026-12-09');
        expect(Haptics.selectionAsync).toHaveBeenCalled();
    });

    test('scrolls to a later day chosen after the days arrived (the time step picks the first free day late), once', () => {
        const scrollTo = jest.spyOn(require('react-native').ScrollView.prototype, 'scrollTo').mockImplementation(() => undefined);
        const raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            cb(0);
            return 0;
        });
        try {
            const { rerender } = render(<DayStrip days={days} value={null} onChange={jest.fn()} />);
            expect(scrollTo).not.toHaveBeenCalled();
            rerender(<DayStrip days={days} value="2026-12-09" onChange={jest.fn()} />);
            expect(scrollTo).toHaveBeenCalledTimes(1);
            expect(scrollTo.mock.calls[0][0]).toMatchObject({ animated: false });
            // A later tap on another day does not jump the strip again.
            rerender(<DayStrip days={days} value="2026-12-08" onChange={jest.fn()} />);
            expect(scrollTo).toHaveBeenCalledTimes(1);
        } finally {
            scrollTo.mockRestore();
            raf.mockRestore();
        }
    });
});

describe('SlotGrid', () => {
    test('shows groups with their slots and selects one', () => {
        const onChange = jest.fn();
        render(
            <SlotGrid
                groups={[
                    { key: 'morning', label: 'Утро', slots: [{ key: 's1', label: '10:00' }, { key: 's2', label: '11:15' }] },
                    { key: 'evening', label: 'Вечер', slots: [{ key: 's3', label: '18:00' }] },
                ]}
                value="s2"
                onChange={onChange}
                testID="slots"
            />,
        );
        expect(screen.getByText('Утро')).toBeTruthy();
        expect(screen.getByText('Вечер')).toBeTruthy();
        expect(screen.getByLabelText('11:15').props.accessibilityState).toMatchObject({ selected: true });
        fireEvent.press(screen.getByLabelText('18:00'));
        expect(onChange).toHaveBeenCalledWith('s3');
        expect(StyleSheet.flatten(screen.getByText('10:00').props.style).fontVariant).toEqual(['tabular-nums']);
    });
});

describe('OptionRow', () => {
    test('single choice: a radio with a check when chosen; multi: a checkbox', () => {
        const onPress = jest.fn();
        const { rerender } = render(<OptionRow title="Филиал 1" meta="ул. Ленина, 1" selected onPress={onPress} testID="opt" />);
        const row = screen.getByRole('radio');
        expect(row.props.accessibilityState).toMatchObject({ selected: true });
        expect(row.props.accessibilityLabel).toBe('Филиал 1, ул. Ленина, 1');
        // A chosen row keeps its surface (text stays readable) and gets the ink ring.
        expect(innerStyle('opt')).toMatchObject({ backgroundColor: colors.surface.card, borderColor: colors.selected.border, borderWidth: 1.5 });
        fireEvent.press(row);
        expect(onPress).toHaveBeenCalled();
        rerender(<OptionRow title="Стрижка" detail="300 сом" multiple selected={false} onPress={onPress} />);
        expect(screen.getByRole('checkbox').props.accessibilityState).toMatchObject({ checked: false });
    });
});

describe('Logo', () => {
    test('is the sign with the word, named for a screen reader', () => {
        render(<Logo />);
        expect(screen.getByTestId('logo-wordmark')).toBeTruthy();
        expect(screen.getByLabelText('Kelchi')).toBeTruthy();
    });
});
