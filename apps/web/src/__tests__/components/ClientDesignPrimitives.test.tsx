/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';

import { buttonStyles } from '@/components/ui/buttonStyles';
import { Button } from '@/components/ui/Button';
import { DayStrip } from '@/components/ui/DayStrip';
import { RibbonProgress } from '@/components/ui/RibbonProgress';
import { SalonLogo, monogramLetter, monogramToneIndex } from '@/components/ui/SalonLogo';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { SlotGrid, slotPartOfDay } from '@/components/ui/SlotGrid';
import { SuccessCheck } from '@/components/ui/SuccessCheck';

jest.mock('@/lib/supabaseProxyClient', () => ({ displayAvatarUrl: (url: string) => url }));

const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');

describe('client design tokens (W0)', () => {
    test('the primary button is a solid accent with white text, no gradient', () => {
        const classes = buttonStyles({ variant: 'primary' });
        expect(classes).toContain('bg-[var(--accent-fill)]');
        expect(classes).toContain('text-[var(--accent-on-fill)]');
        expect(classes).not.toMatch(/gradient|accent-secondary/);
    });

    test('the accent fill and its text are the same in light and dark', () => {
        expect(css).toMatch(/--accent-fill: #4f46e5;/);
        expect(css).toMatch(/--accent-on-fill: #ffffff;/);
        const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));
        const darkBlock = dark.slice(0, dark.indexOf('\n}'));
        expect(darkBlock).not.toMatch(/--accent-fill:/);
        expect(darkBlock).not.toMatch(/--accent-on-fill:/);
    });

    test('every client keyframe runs on a --motion-* duration, so reduced motion shortens it', () => {
        for (const cls of ['.kz-enter', '.kz-fade-in', '.kz-sheet-in']) {
            const start = css.indexOf(`${cls} {`);
            expect(start).toBeGreaterThan(-1);
            const rule = css.slice(start, css.indexOf('}', start));
            expect(rule).toMatch(/var\(--motion-[a-z]+\)/);
        }
        const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
        expect(reduced).toMatch(/--motion-enter: 1ms;/);
        expect(reduced).toMatch(/--motion-enter-distance: 0rem;/);
        expect(reduced).toMatch(/--motion-stagger: 0ms;/);
    });

    test('a loading button keeps its label next to the spinner', () => {
        render(<Button isLoading>Записаться</Button>);
        const button = screen.getByRole('button', { name: 'Записаться' });
        expect(button.getAttribute('aria-busy')).toBe('true');
        expect((button as HTMLButtonElement).disabled).toBe(true);
    });
});

describe('SalonLogo', () => {
    test('shows a one-letter monogram without a logo', () => {
        render(<SalonLogo name="тестовый бизнес" />);
        expect(screen.getByTestId('salon-logo').textContent).toBe('Т');
        expect(screen.queryByTestId('salon-logo-image')).toBeNull();
    });

    test('keeps the monogram under the image and fades the image in on load', () => {
        render(<SalonLogo name="Kezek" logoUrl="https://example.test/logo.png" />);
        const image = screen.getByTestId('salon-logo-image');
        expect(image.className).toContain('opacity-0');
        fireEvent.load(image);
        expect(image.className).toContain('opacity-100');
        expect(screen.getByTestId('salon-logo').textContent).toBe('K');
    });

    test('falls back to the monogram when the image fails', () => {
        render(<SalonLogo name="Kezek" logoUrl="https://example.test/broken.png" />);
        fireEvent.error(screen.getByTestId('salon-logo-image'));
        expect(screen.queryByTestId('salon-logo-image')).toBeNull();
    });

    test('monogram helpers are deterministic', () => {
        expect(monogramToneIndex('Салон')).toBe(monogramToneIndex('Салон'));
        expect(monogramToneIndex('Салон')).toBeGreaterThanOrEqual(0);
        expect(monogramToneIndex('Салон')).toBeLessThan(6);
        expect(monogramLetter('  ёлка')).toBe('Ё');
        expect(monogramLetter('')).toBe('K');
    });
});

describe('RibbonProgress', () => {
    test('is a progressbar that names the step', () => {
        render(<RibbonProgress current={2} total={5} label="Шаг 2 из 5: Услуга" />);
        const bar = screen.getByRole('progressbar', { name: 'Шаг 2 из 5: Услуга' });
        expect(bar.getAttribute('aria-valuenow')).toBe('2');
        expect(bar.getAttribute('aria-valuemax')).toBe('5');
    });

    test('clamps out-of-range values', () => {
        render(<RibbonProgress current={9} total={0} label="x" />);
        expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
    });
});

describe('SuccessCheck', () => {
    test('is decorative and uses the motion tokens', () => {
        const { container } = render(<SuccessCheck />);
        const svg = container.querySelector('svg');
        expect(svg?.getAttribute('aria-hidden')).toBe('true');
        expect(container.innerHTML).toContain('var(--motion-success)');
    });
});

describe('SegmentedControl', () => {
    const options = [
        { value: 'female', label: 'Женщинам' },
        { value: 'male', label: 'Мужчинам' },
    ] as const;

    test('exposes the selected segment and changes on click', () => {
        const onChange = jest.fn();
        render(<SegmentedControl options={options} value="female" onChange={onChange} ariaLabel="Для кого" />);
        expect(screen.getByRole('radio', { name: 'Женщинам' }).getAttribute('aria-checked')).toBe('true');
        fireEvent.click(screen.getByRole('radio', { name: 'Мужчинам' }));
        expect(onChange).toHaveBeenCalledWith('male');
        fireEvent.click(screen.getByRole('radio', { name: 'Женщинам' }));
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    test('arrow keys move the choice', () => {
        const onChange = jest.fn();
        render(<SegmentedControl options={options} value="female" onChange={onChange} ariaLabel="Для кого" />);
        fireEvent.keyDown(screen.getByRole('radio', { name: 'Женщинам' }), { key: 'ArrowRight' });
        expect(onChange).toHaveBeenCalledWith('male');
    });
});

describe('DayStrip', () => {
    test('a day without free time is disabled, struck through and fully labelled', () => {
        const onSelect = jest.fn();
        render(
            <DayStrip
                ariaLabel="День"
                selectedKey="2026-12-07"
                onSelect={onSelect}
                days={[
                    { key: '2026-12-07', weekday: 'Пн', day: '7', month: 'дек.', ariaLabel: 'Пн, 7 декабря' },
                    { key: '2026-12-08', weekday: 'Вт', day: '8', disabled: true, ariaLabel: 'Вт, 8 декабря, нет свободного времени' },
                    { key: '2026-12-09', weekday: 'Ср', day: '9', ariaLabel: 'Ср, 9 декабря' },
                ]}
            />,
        );
        expect(screen.getByRole('radio', { name: 'Пн, 7 декабря' }).getAttribute('aria-checked')).toBe('true');
        const off = screen.getByRole('radio', { name: 'Вт, 8 декабря, нет свободного времени' }) as HTMLButtonElement;
        expect(off.disabled).toBe(true);
        expect(off.textContent).toBe('Вт8');
        expect(off.querySelector('.line-through')).not.toBeNull();
        fireEvent.click(screen.getByRole('radio', { name: 'Ср, 9 декабря' }));
        expect(onSelect).toHaveBeenCalledWith('2026-12-09');
    });
});

describe('SlotGrid', () => {
    test('renders only non-empty groups and reports the chosen slot', () => {
        const onSelect = jest.fn();
        render(
            <SlotGrid
                selectedKey="b"
                onSelect={onSelect}
                groups={[
                    { key: 'morning', label: 'Утро', slots: [{ key: 'a', label: '10:00' }] },
                    { key: 'afternoon', label: 'День', slots: [] },
                    { key: 'evening', label: 'Вечер', slots: [{ key: 'b', label: '18:00' }] },
                ]}
            />,
        );
        expect(screen.queryByText('День')).toBeNull();
        expect(screen.getByRole('radio', { name: '18:00' }).getAttribute('aria-checked')).toBe('true');
        fireEvent.click(screen.getByRole('radio', { name: '10:00' }));
        expect(onSelect).toHaveBeenCalledWith('a');
    });

    test('parts of the day', () => {
        expect(slotPartOfDay(9)).toBe('morning');
        expect(slotPartOfDay(12)).toBe('afternoon');
        expect(slotPartOfDay(17)).toBe('evening');
    });
});
