/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { ReactNode } from 'react';

import { AvailabilityStrip, availabilityAxis, stripStaggerMs } from '@/components/ui/AvailabilityStrip';
import { badgeStyles } from '@/components/ui/Badge';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { Button } from '@/components/ui/Button';
import { ChoiceChips } from '@/components/ui/ChoiceChips';
import { DayStrip, dayCountFill } from '@/components/ui/DayStrip';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { RibbonProgress } from '@/components/ui/RibbonProgress';
import { SalonLogo, monogramLetter, monogramToneIndex, salonMonogramLetter } from '@/components/ui/SalonLogo';
import { SalonThumb } from '@/components/ui/SalonThumb';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { ServiceToggleRow } from '@/components/ui/ServiceToggleRow';
import { SlotGrid, slotPartOfDay } from '@/components/ui/SlotGrid';
import { SuccessCheck } from '@/components/ui/SuccessCheck';
import { SummaryBar } from '@/components/ui/SummaryBar';

jest.mock('@/lib/supabaseProxyClient', () => ({ displayAvatarUrl: (url: string) => url }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key, locale: 'ru' }),
}));
jest.mock('next/link', () => ({
    __esModule: true,
    useLinkStatus: () => ({ pending: false }),
    default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');

describe('client design tokens (direction C, W1)', () => {
    test('the primary button is ink with on-ink text, no gradient and no shadow', () => {
        const classes = buttonStyles({ variant: 'primary' });
        expect(classes).toContain('bg-[var(--ink-fill)]');
        expect(classes).toContain('text-[var(--on-ink)]');
        expect(classes).not.toMatch(/gradient|accent-secondary|shadow/);
    });

    test('outline and secondary are a surface with a hairline ring; ghost is ink text', () => {
        for (const variant of ['outline', 'secondary'] as const) {
            const classes = buttonStyles({ variant });
            expect(classes).toContain('shadow-[inset_0_0_0_1px_var(--border-default)]');
            expect(classes).toContain('text-[var(--text-primary)]');
        }
        expect(buttonStyles({ variant: 'ghost' })).toContain('text-[var(--text-primary)]');
    });

    test('buttons are at least 44 px, 48 in bars, radius 12, and press to 0.97', () => {
        expect(buttonStyles({ size: 'md' })).toContain('min-h-[44px]');
        expect(buttonStyles({ size: 'md' })).not.toMatch(/sm:min-h/);
        expect(buttonStyles({ size: 'lg' })).toContain('min-h-[48px]');
        expect(buttonStyles()).toContain('rounded-[var(--radius-control)]');
        expect(buttonStyles()).toContain('kz-press-button');
        expect(css).toMatch(/--motion-press-scale-button: 0\.97;/);
        expect(css).toMatch(/--radius-control: 0\.75rem;/);
        expect(css).toMatch(/--radius-chip: 0\.5rem;/);
        expect(css).toMatch(/--radius-sheet: 1rem;/);
    });

    test('the ink flips between light and dark; the legacy accent names alias it', () => {
        const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
        expect(css.slice(0, darkStart)).toMatch(/--ink-fill: #0e1014;/);
        expect(css.slice(darkStart)).toMatch(/--ink-fill: #f1f3f6;/);
        expect(css).toMatch(/--accent-fill: var\(--ink-fill\);/);
        expect(css).toMatch(/--accent-on-fill: var\(--on-ink\);/);
        expect(css).toMatch(/--accent-primary: var\(--ink-fill\);/);
    });

    test('reduced motion drops scale and travel but keeps the 160 ms colour change', () => {
        const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
        const rootBlock = reduced.slice(0, reduced.search(/\r?\n {2}\}/));
        expect(rootBlock).toMatch(/--motion-press-scale-small: 1;/);
        expect(rootBlock).toMatch(/--motion-press-opacity: 0\.85;/);
        expect(rootBlock).toMatch(/--motion-sheet-distance: 0%;/);
        expect(rootBlock).not.toMatch(/--motion-select:/);
        expect(css).toMatch(/\.kz-skeleton \{\s+animation-duration: 1\.2s !important;/);
    });

    test('every client keyframe runs on a --motion-* duration, so reduced motion shortens it', () => {
        for (const cls of ['.kz-enter', '.kz-fade-in', '.kz-sheet-in', '.kz-sheet-up', '.kz-sheet-down', '.kz-strip-cell-in']) {
            const start = css.indexOf(`${cls} {`);
            expect(start).toBeGreaterThan(-1);
            const rule = css.slice(start, css.indexOf('}', start));
            expect(rule).toMatch(/var\(--motion-[a-z-]+\)/);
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

    test('fits the whole brand ribbon into the filled part, so an early step is not amber («now») only', () => {
        render(<RibbonProgress current={1} total={3} label="Шаг 1 из 3" />);
        const fill = screen.getByTestId('ribbon-progress-fill');
        expect(parseFloat(fill.style.width)).toBeCloseTo(33.33, 1);
        expect(fill.children).toHaveLength(0);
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

    test('a wrapping track grows with its rows instead of covering what follows', () => {
        render(<SegmentedControl options={options} value="female" onChange={jest.fn()} ariaLabel="Период" wrap />);
        const track = screen.getByRole('radiogroup', { name: 'Период' }).className.split(' ');
        expect(track).toEqual(expect.arrayContaining(['min-h-11', 'flex-wrap']));
        expect(track).not.toContain('h-11');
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

describe('salon monogram (§3.8)', () => {
    test('skips the kind of place and the quotes, one letter only', () => {
        expect(salonMonogramLetter('Барбершоп «Тамерлан»')).toBe('Т');
        expect(salonMonogramLetter('Салон красоты «Айгерим»')).toBe('А');
        expect(salonMonogramLetter('студия "Ника"')).toBe('Н');
        expect(salonMonogramLetter('Kezek Beauty')).toBe('K');
        expect(salonMonogramLetter('Салон')).toBe('С');
        expect(salonMonogramLetter('')).toBe('K');
    });

    test('SalonLogo uses the salon rule', () => {
        render(<SalonLogo name="Барбершоп «Тамерлан»" />);
        expect(screen.getByTestId('salon-logo').textContent).toBe('Т');
    });
});

describe('SalonThumb', () => {
    test('cover first, centre-cropped, fading in over the monogram', () => {
        render(<SalonThumb name="Айгерим" coverUrl="https://example.test/cover.jpg" logoUrl="https://example.test/logo.png" />);
        const thumb = screen.getByTestId('salon-thumb');
        expect(thumb.getAttribute('data-kind')).toBe('cover');
        expect(thumb.getAttribute('aria-hidden')).toBe('true');
        expect(thumb.className).toContain('h-12 w-12');
        const image = screen.getByTestId('salon-thumb-image');
        expect(image.getAttribute('src')).toBe('https://example.test/cover.jpg');
        expect(image.className).toContain('object-cover');
        expect(image.parentElement?.className).toContain('opacity-0');
        fireEvent.load(image);
        expect(screen.getByTestId('salon-thumb-image').parentElement?.className).toContain('opacity-100');
    });

    test('a broken cover falls back to the logo, contained; a broken logo to the monogram', () => {
        render(<SalonThumb name="Айгерим" size={72} coverUrl="https://example.test/broken.jpg" logoUrl="https://example.test/logo.png" />);
        fireEvent.error(screen.getByTestId('salon-thumb-image'));
        const thumb = screen.getByTestId('salon-thumb');
        expect(thumb.getAttribute('data-kind')).toBe('logo');
        expect(thumb.className).toContain('h-[72px]');
        const logo = screen.getByTestId('salon-thumb-image');
        expect(logo.getAttribute('src')).toBe('https://example.test/logo.png');
        expect(logo.className).toContain('object-contain');
        fireEvent.error(logo);
        expect(screen.getByTestId('salon-thumb').getAttribute('data-kind')).toBe('monogram');
        expect(screen.queryByTestId('salon-thumb-image')).toBeNull();
        expect(screen.getByTestId('salon-thumb').textContent).toBe('А');
    });

    test('without any picture it is a one-letter monogram, never empty', () => {
        render(<SalonThumb name="Барбершоп «Тамерлан»" />);
        expect(screen.getByTestId('salon-thumb').textContent).toBe('Т');
    });
});

describe('AvailabilityStrip', () => {
    const window = { start: '09:00', end: '21:00' };
    const mask = '000000001101101100110100';

    test('free cells are tall violet bars, busy cells a thin line; hidden from screen readers on rows', () => {
        const { container } = render(<AvailabilityStrip mask={mask} window={window} label="Свободно 13:00–14:00" />);
        const strip = screen.getByTestId('availability-strip');
        expect(strip.getAttribute('aria-hidden')).toBe('true');
        const cells = container.querySelectorAll('[data-free]');
        expect(cells).toHaveLength(24);
        const free = container.querySelectorAll('[data-free="true"]');
        expect(free).toHaveLength(9);
        expect(free[0].className).toContain('h-full');
        expect(free[0].className).toContain('bg-[var(--free)]');
        const busy = container.querySelector('[data-free="false"]') as HTMLElement;
        expect(busy.className).toContain('h-1 ');
        expect(busy.className).toContain('bg-[var(--busy)]');
    });

    test('the big strip shows its text alternative under it on the salon page', () => {
        render(<AvailabilityStrip mask={mask} window={window} size="big" labelMode="visible" label="Свободно 13:00–15:00, 16:00–17:00" />);
        expect(screen.getByTestId('availability-strip').getAttribute('data-size')).toBe('big');
        expect(screen.getByTestId('availability-text').textContent).toBe('Свободно 13:00–15:00, 16:00–17:00');
    });

    test('labelMode label makes the strip an image with that label', () => {
        render(<AvailabilityStrip mask={mask} window={window} labelMode="label" label="Свободного времени нет" />);
        expect(screen.getByRole('img', { name: 'Свободного времени нет' })).toBeTruthy();
    });

    test('the now tick sits at its position, only when given', () => {
        const { rerender } = render(<AvailabilityStrip mask={mask} window={window} nowPosition={0.25} label="x" />);
        expect((screen.getByTestId('availability-now') as HTMLElement).style.left).toBe('25%');
        rerender(<AvailabilityStrip mask={mask} window={window} nowPosition={null} label="x" />);
        expect(screen.queryByTestId('availability-now')).toBeNull();
    });

    test('the fill plays only when asked, staggered within 600 ms', () => {
        const { container, rerender } = render(<AvailabilityStrip mask={mask} window={window} label="x" />);
        expect(container.querySelector('.kz-strip-cell-in')).toBeNull();
        rerender(<AvailabilityStrip mask={'1'.repeat(32)} window={{ start: '06:00', end: '22:00' }} label="x" animate nowPosition={0.5} />);
        const cells = container.querySelectorAll<HTMLElement>('.kz-strip-cell-in');
        expect(cells).toHaveLength(32);
        expect(parseInt(cells[31].style.animationDelay, 10) + 320).toBeLessThanOrEqual(600);
        expect(stripStaggerMs(24)).toBe(10);
        expect(stripStaggerMs(32)).toBeLessThan(10);
    });

    test('axis: the start, every third hour, the end', () => {
        expect(availabilityAxis({ start: '09:00', end: '21:00' }).map((tick) => tick.hour)).toEqual([9, 12, 15, 18, 21]);
        expect(availabilityAxis({ start: '10:00', end: '20:00' }).map((tick) => tick.hour)).toEqual([10, 13, 16, 19, 20]);
        expect(availabilityAxis({ start: '10:00', end: '19:30' }).map((tick) => tick.hour)).toEqual([10, 13, 16, 19.5]);
        expect(availabilityAxis({ start: '08:00', end: '24:00' }).map((tick) => tick.hour)).toEqual([8, 11, 14, 17, 20, 24]);
        expect(availabilityAxis({ start: '00:00', end: '24:00' }).map((tick) => tick.hour)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24]);
        expect(availabilityAxis({ start: '10:00', end: '10:00' })).toEqual([]);
    });
});

describe('DayStrip counts (§3.6)', () => {
    test('the bar grows with the count up to 12; a selected day inverts it; a day off has none', () => {
        expect(dayCountFill(6)).toBe(0.5);
        expect(dayCountFill(40)).toBe(1);
        expect(dayCountFill(undefined)).toBe(0);
        render(
            <DayStrip
                ariaLabel="День"
                selectedKey="a"
                onSelect={() => undefined}
                days={[
                    { key: 'a', weekday: 'Ср', day: '9', count: 12, ariaLabel: 'Ср, 9 декабря, 12 свободных окон' },
                    { key: 'b', weekday: 'Чт', day: '10', count: 3, ariaLabel: 'Чт, 10 декабря, 3 свободных окна' },
                    { key: 'c', weekday: 'Вс', day: '13', count: 0, disabled: true, ariaLabel: 'Вс, 13 декабря, выходной' },
                ]}
            />,
        );
        const selected = screen.getByRole('radio', { name: 'Ср, 9 декабря, 12 свободных окон' });
        expect(selected.className).toContain('bg-[var(--ink-fill)]');
        expect(selected.className).toContain('h-[72px] w-14');
        const other = screen.getByRole('radio', { name: 'Чт, 10 декабря, 3 свободных окна' });
        const fill = other.querySelector('[data-testid="day-count-bar"] > span') as HTMLElement;
        expect(fill.style.width).toBe('25%');
        expect(fill.className).toContain('bg-[var(--free)]');
        const off = screen.getByRole('radio', { name: 'Вс, 13 декабря, выходной' });
        expect(off.querySelector('[data-testid="day-count-bar"]')).toBeNull();
    });

    test('while counts load the bars are skeletons and the days still work', () => {
        const onSelect = jest.fn();
        render(
            <DayStrip
                ariaLabel="День"
                selectedKey={null}
                countsLoading
                onSelect={onSelect}
                days={[{ key: 'a', weekday: 'Ср', day: '9', ariaLabel: 'Ср, 9 декабря' }]}
            />,
        );
        expect(screen.getByTestId('day-count-bar').className).toContain('kz-skeleton');
        fireEvent.click(screen.getByRole('radio', { name: 'Ср, 9 декабря' }));
        expect(onSelect).toHaveBeenCalledWith('a');
    });
});

describe('SlotGrid look (§3.6)', () => {
    test('free time is violet on its soft fill; the chosen slot is ink, never violet', () => {
        render(
            <SlotGrid
                selectedKey="b"
                onSelect={() => undefined}
                groups={[{ key: 'afternoon', label: 'День', slots: [{ key: 'a', label: '14:00' }, { key: 'b', label: '14:30' }] }]}
            />,
        );
        const free = screen.getByRole('radio', { name: '14:00' });
        expect(free.className).toContain('bg-[var(--free-soft)]');
        expect(free.className).toContain('text-[var(--free)]');
        expect(free.className).toContain('h-11');
        expect(free.className).toContain('rounded-[var(--radius-chip)]');
        const chosen = screen.getByRole('radio', { name: '14:30' });
        expect(chosen.className).toContain('bg-[var(--ink-fill)]');
        expect(chosen.className).not.toContain('var(--free)');
    });

    test('columns={3} keeps 3 columns at every width (narrow sheets); the default goes to 6 from 700 px', () => {
        const groups = [{ key: 'afternoon', label: 'День', slots: [{ key: 'a', label: '14:00' }] }];
        const { rerender } = render(<SlotGrid selectedKey={null} onSelect={() => undefined} groups={groups} columns={3} />);
        expect(screen.getByRole('radiogroup', { name: 'День' }).className).toContain('grid-cols-3');
        expect(screen.getByRole('radiogroup', { name: 'День' }).className).not.toContain('grid-cols-6');
        rerender(<SlotGrid selectedKey={null} onSelect={() => undefined} groups={groups} />);
        expect(screen.getByRole('radiogroup', { name: 'День' }).className).toContain('min-[700px]:grid-cols-6');
    });
});

describe('SegmentedControl look (§3.2)', () => {
    test('the chosen segment lifts to the canvas with a ring, not an ink fill', () => {
        render(
            <SegmentedControl
                options={[{ value: 'today', label: 'Сегодня' }, { value: 'tomorrow', label: 'Завтра' }]}
                value="today"
                onChange={() => undefined}
                ariaLabel="День"
            />,
        );
        const chosen = screen.getByRole('radio', { name: 'Сегодня' });
        expect(chosen.className).toContain('bg-[var(--surface-canvas)]');
        expect(chosen.className).toContain('text-[var(--text-primary)]');
        expect(screen.getByRole('radio', { name: 'Завтра' }).className).toContain('text-[var(--text-secondary)]');
        expect(screen.getByRole('radiogroup').className).toContain('h-11');
    });
});

describe('ChoiceChips', () => {
    test('a long service name truncates and the duration never does (M6 #8)', () => {
        render(<ChoiceChips chips={[{ key: 'services', label: 'LIVE TEST Service 31 English long name', detail: '1 ч 40 мин', onPress: () => undefined }]} />);
        const chip = screen.getByRole('button', { name: 'LIVE TEST Service 31 English long name 1 ч 40 мин' });
        const label = chip.querySelector('[data-testid="choice-chip-label"]')!;
        const detail = chip.querySelector('[data-testid="choice-chip-detail"]')!;
        expect(label.className).toEqual(expect.stringContaining('truncate'));
        expect(label.className).toEqual(expect.stringContaining('min-w-0'));
        expect(detail.className).toEqual(expect.stringContaining('shrink-0'));
        expect(detail.className).toEqual(expect.stringContaining('whitespace-nowrap'));
        expect(detail.className).not.toContain('truncate');
        expect(detail.parentElement).toBe(chip);
    });

    test('semibold first part, chevron for chips that open a sheet, press calls back', () => {
        const onMaster = jest.fn();
        render(
            <ChoiceChips
                chips={[
                    { key: 'services', label: 'Женская стрижка', detail: '1 ч', onPress: () => undefined },
                    { key: 'master', label: 'Любой мастер', menu: true, onPress: onMaster },
                ]}
            />,
        );
        const service = screen.getByRole('button', { name: 'Женская стрижка 1 ч' });
        expect(service.querySelector('.font-semibold')?.textContent).toBe('Женская стрижка');
        expect(service.querySelector('svg')).toBeNull();
        const master = screen.getByRole('button', { name: 'Любой мастер' });
        expect(master.getAttribute('aria-haspopup')).toBe('dialog');
        expect(master.querySelector('svg')).not.toBeNull();
        expect(master.className).toContain('h-9');
        fireEvent.click(master);
        expect(onMaster).toHaveBeenCalled();
    });
});

describe('ServiceToggleRow', () => {
    test('the whole row is a checkbox; selected gets the ink ring and the ✓', () => {
        const onToggle = jest.fn();
        const { rerender } = render(
            <ServiceToggleRow name="Женская стрижка" duration="1 ч" price="600–900 сом" selected={false} onToggle={onToggle} />,
        );
        const row = screen.getByRole('checkbox', { name: 'Женская стрижка, 1 ч, 600–900 сом' });
        expect(row.getAttribute('aria-checked')).toBe('false');
        expect(screen.getByTestId('service-toggle-plus')).toBeTruthy();
        fireEvent.click(row);
        expect(onToggle).toHaveBeenCalledTimes(1);
        rerender(<ServiceToggleRow name="Женская стрижка" duration="1 ч" price="600–900 сом" selected onToggle={onToggle} />);
        const selected = screen.getByRole('checkbox', { name: 'Женская стрижка, 1 ч, 600–900 сом' });
        expect(selected.getAttribute('aria-checked')).toBe('true');
        expect(selected.className).toContain('shadow-[inset_0_0_0_1.5px_var(--ink-fill)]');
        expect(screen.getByTestId('service-toggle-check').getAttribute('class')).toContain('kz-check-pop');
    });

    test('a row that cannot be combined is disabled, says why and has no toggle', () => {
        render(
            <ServiceToggleRow
                name="Маникюр"
                duration="1 ч"
                price="800 сом"
                selected={false}
                disabled
                disabledCaption="Нельзя совместить с выбранным"
                onToggle={() => undefined}
            />,
        );
        const row = screen.getByRole('checkbox', { name: 'Маникюр, 1 ч, 800 сом. Нельзя совместить с выбранным' }) as HTMLButtonElement;
        expect(row.disabled).toBe(true);
        expect(row.className).toContain('disabled:opacity-50');
        expect(row.textContent).toContain('Нельзя совместить с выбранным');
        expect(screen.queryByTestId('service-toggle-plus')).toBeNull();
    });
});

describe('SummaryBar', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('inline: text on the left, the ink button on the right; slides away before it leaves', () => {
        const onAction = jest.fn();
        const { rerender } = render(
            <SummaryBar
                open
                regionLabel="Выбранные услуги"
                title="1 услуга · 600–900 сом"
                subtitle="Женская стрижка"
                action={{ label: 'Выбрать время', onClick: onAction }}
            />,
        );
        const region = screen.getByRole('region', { name: 'Выбранные услуги' });
        expect(region.className).toContain('kz-sheet-up');
        expect(region.className).toContain('fixed');
        expect(region.querySelector('[aria-live="polite"]')?.textContent).toContain('1 услуга · 600–900 сом');
        const button = screen.getByRole('button', { name: 'Выбрать время' });
        expect(button.className).toContain('bg-[var(--ink-fill)]');
        expect(button.className).toContain('whitespace-nowrap');
        fireEvent.click(button);
        expect(onAction).toHaveBeenCalled();

        rerender(
            <SummaryBar open={false} regionLabel="Выбранные услуги" title="1 услуга · 600–900 сом" action={{ label: 'Выбрать время', onClick: onAction }} />,
        );
        expect(screen.getByTestId('summary-bar').className).toContain('kz-sheet-down');
        act(() => {
            jest.advanceTimersByTime(200);
        });
        expect(screen.queryByTestId('summary-bar')).toBeNull();
    });

    test('stacked: time and price on one line, the button full width; a link when given an href', () => {
        render(
            <SummaryBar
                open
                layout="stacked"
                placement="sticky"
                regionLabel="Выбранное время"
                title="9 дек. • 14:00–15:00"
                trailing="600–900 сом"
                subtitle="Женская стрижка · Гульнара Ташиева"
                action={{ label: 'Дальше', href: '/b/test/booking?step=review' }}
            />,
        );
        const link = screen.getByRole('link', { name: 'Дальше' });
        expect(link.getAttribute('href')).toBe('/b/test/booking?step=review');
        expect(link.className).toContain('w-full');
        expect(screen.getByText('9 дек. • 14:00–15:00').className).toContain('kz-type-time');
        expect(screen.getByTestId('summary-bar').className).toContain('sticky');
    });

    test('closed from the start renders nothing', () => {
        render(<SummaryBar open={false} regionLabel="x" action={{ label: 'y' }} />);
        expect(screen.queryByTestId('summary-bar')).toBeNull();
    });
});

describe('Dialog variant sheet (§3.9)', () => {
    test('rises from the bottom below 900 px, with the scrim token and the sheet radius', () => {
        render(
            <Dialog open onClose={() => undefined} title="Мастер" variant="sheet">
                <p>Любой мастер</p>
            </Dialog>,
        );
        const dialog = screen.getByRole('dialog', { name: 'Мастер' });
        expect(dialog.className).toContain('kz-sheet-up');
        expect(dialog.className).toContain('rounded-t-[var(--radius-sheet)]');
        const scrim = screen.getByTestId('dialog-scrim');
        expect(scrim.className).toContain('bg-[var(--surface-overlay)]');
        expect(scrim.className).toContain('items-end');
        expect(scrim.className).not.toContain('backdrop-blur');
    });

    test.each([
        ['sm', 'min-[900px]:max-w-[28rem]'],
        ['md', 'min-[900px]:max-w-[32rem]'],
        ['lg', 'min-[900px]:max-w-[36rem]'],
    ] as const)('a %s sheet is capped in rem on desktop, never the 72/96 rem page containers', (size, width) => {
        render(
            <Dialog open onClose={() => undefined} title="Перенести запись" variant="sheet" size={size}>
                <p>?</p>
            </Dialog>,
        );
        const className = screen.getByRole('dialog').className;
        expect(className).toContain(width);
        expect(className).not.toMatch(/max-w-(lg|xl|2xl)/);
    });

    test('centred dialogs keep their sizes', () => {
        render(
            <Dialog open onClose={() => undefined} title="Отмена записи" size="lg">
                <p>?</p>
            </Dialog>,
        );
        expect(screen.getByRole('dialog').className).toContain('max-w-2xl');
    });

    test('the default dialog stays centred', () => {
        render(
            <Dialog open onClose={() => undefined} title="Отмена записи">
                <p>?</p>
            </Dialog>,
        );
        expect(screen.getByTestId('dialog-scrim').className).toContain('items-center');
        expect(screen.getByRole('dialog').className).toContain('rounded-[var(--radius-sheet)]');
    });
});

describe('EmptyState and status pills', () => {
    test('empty state: raised icon circle, headline, one line, the action', () => {
        render(<EmptyState title="Записей пока нет" description="Выберите салон и время." action={<button type="button">Найти салон</button>} />);
        expect(screen.getByRole('heading', { name: 'Записей пока нет' }).className).toContain('kz-type-headline');
        expect(screen.getByTestId('empty-state').className).toContain('rounded-[var(--radius-card)]');
        expect(screen.getByTestId('empty-state').className).not.toMatch(/shadow/);
        expect(screen.getByRole('button', { name: 'Найти салон' })).toBeTruthy();
    });

    test('status pills use the chip radius, not full', () => {
        expect(badgeStyles({ variant: 'success' })).toContain('rounded-[var(--radius-chip)]');
        expect(badgeStyles({ variant: 'success' })).not.toContain('rounded-full');
    });
});
