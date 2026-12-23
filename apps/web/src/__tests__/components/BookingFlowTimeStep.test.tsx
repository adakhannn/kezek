/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { MasterSheet } from '@/app/b/[slug]/flow/ChoiceSteps';
import { ExistingVisitsNotice, slotsForGrid, TimeStep } from '@/app/b/[slug]/flow/TimeStep';

const dictionaries = { ru, ky, en } as const;
const tFor = (locale: keyof typeof dictionaries) => (key: string, fallback?: string) => dictionaries[locale][key] ?? fallback ?? key;

const slots = ['staff-a', 'staff-b'].map((staff_id) => ({
    staff_id, branch_id: 'branch', start_at: '2035-01-01T04:00:00Z', end_at: '2035-01-01T05:00:00Z',
}));
const staff = [
    { id: 'staff-a', full_name: 'First Staff', branch_id: 'branch' },
    { id: 'staff-b', full_name: 'Second Staff', branch_id: 'branch' },
];

function props(overrides: Partial<ComponentProps<typeof TimeStep>> = {}): ComponentProps<typeof TimeStep> {
    return {
        chips: [{ key: 'services', label: 'Haircut', detail: '1 h', onPress: jest.fn() }],
        monthCaption: 'January',
        days: [
            { key: '2035-01-01', weekday: 'Mon', day: '1', count: 2, ariaLabel: 'Today, Mon, 1 January, 2 free slots' },
            { key: '2035-01-02', weekday: 'Tue', day: '2', disabled: true, ariaLabel: 'Tue, 2 January, day off' },
        ],
        selectedDay: '2035-01-01', onSelectDay: jest.fn(), countsLoading: false,
        heading: 'Monday, January 1', countLabel: '2 slots',
        slots, selectedKey: null, onSelectSlot: jest.fn(),
        loading: false, error: null, onRetry: jest.fn(), anyMaster: false, staff, timezone: 'Asia/Bishkek',
        hasMore: false, loadingMore: false, moreError: null, onLoadMore: jest.fn(),
        empty: <p>Nothing here</p>, locale: 'en', t: tFor('en'),
        ...overrides,
    };
}

test('«any master» shows one button per time; a chosen master keeps every slot', () => {
    expect(slotsForGrid(slots, true)).toEqual([slots[0]]);
    expect(slotsForGrid(slots, false)).toEqual(slots);
});

test('a time of «any master» names who serves it and selects that master', () => {
    const onSelectSlot = jest.fn();
    render(<TimeStep {...props({ anyMaster: true, slots: slotsForGrid(slots, true), onSelectSlot })} />);
    const buttons = screen.getAllByTestId('time-slot');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('aria-label')).toBe('10:00, with First Staff');
    fireEvent.click(buttons[0]);
    expect(onSelectSlot).toHaveBeenCalledWith(slots[0]);
});

test('chips, the month, the ribbon and the day heading with its count', () => {
    const onSelectDay = jest.fn();
    render(<TimeStep {...props({ onSelectDay })} />);
    expect(within(screen.getByTestId('choice-chips')).getByRole('button').textContent).toBe('Haircut 1 h');
    expect(screen.getByTestId('booking-month').textContent).toBe('January');
    expect(screen.getByTestId('booking-day-heading').textContent).toBe('Monday, January 1');
    expect(screen.getByTestId('booking-day-count').textContent).toBe('2 slots');
    expect(screen.getByRole('radio', { name: 'Today, Mon, 1 January, 2 free slots' }).getAttribute('aria-checked')).toBe('true');
    const off = screen.getByRole('radio', { name: 'Tue, 2 January, day off' });
    expect(off.hasAttribute('disabled')).toBe(true);
    fireEvent.click(off);
    expect(onSelectDay).not.toHaveBeenCalled();
});

test('the slots are grouped by part of the day in the business zone', () => {
    render(<TimeStep {...props()} />);
    expect(screen.getByText(en['booking.time.morning'])).toBeTruthy();
    expect(screen.queryByText(en['booking.time.evening'])).toBeNull();
    // The day's load is said by the ribbon and the count, not by a third strip (audit U22).
    expect(screen.queryByTestId('availability-strip')).toBeNull();
});

test('loading, error with retry, and an empty day with what the caller offers', () => {
    const onRetry = jest.fn();
    const { rerender } = render(<TimeStep {...props({ loading: true })} />);
    expect(screen.getByTestId('booking-slots-loading')).toBeTruthy();
    rerender(<TimeStep {...props({ error: 'Network down', onRetry })} />);
    expect(screen.getByTestId('booking-slots-error').textContent).toContain('Network down');
    fireEvent.click(screen.getByRole('button', { name: en['booking.retry'] }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<TimeStep {...props({ slots: [], empty: <button type="button">Nearest: Thu, 3 January</button> })} />);
    expect(screen.getByTestId('booking-no-slots')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Nearest: Thu, 3 January' })).toBeTruthy();
});

test.each(['ru', 'ky', 'en'] as const)('an empty page with more to load does not claim the day is empty (%s)', (locale) => {
    const dictionary = dictionaries[locale];
    const onLoadMore = jest.fn();
    const { rerender } = render(<TimeStep {...props({ slots: [], hasMore: true, onLoadMore, locale, t: tFor(locale) })} />);
    expect(screen.queryByTestId('booking-no-slots')).toBeNull();
    expect(screen.getByText(dictionary['booking.slots.partial'])).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: dictionary['booking.slots.loadMore'] }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    rerender(<TimeStep {...props({ hasMore: true, moreError: 'Retry this page', locale, t: tFor(locale) })} />);
    expect(screen.getAllByTestId('time-slot')).toHaveLength(2);
    expect(screen.getByRole('alert').textContent).toContain('Retry this page');
});

describe.each([
    ['ru', 'У вас уже есть запись на этот день', 'Активных записей в этом заведении на выбранный день: 2. Можно записаться ещё раз.'],
    ['ky', 'Бул күнгө жазылууңуз бар', 'Бул жерде тандалган күнгө активдүү жазылууларыңыз: 2. Дагы бир жолу жазылсаңыз болот.'],
    ['en', 'You already have a booking for this day', 'Active bookings in this business on the selected day: 2. You can book one more visit.'],
] as const)('existing visits notice %s', (locale, title, many) => {
    const t = tFor(locale);
    test('counts several visits, keeps the single-visit text, hides on zero', () => {
        const { rerender, container } = render(<ExistingVisitsNotice count={2} failed={false} onRetry={jest.fn()} t={t} />);
        expect(screen.getByText(title, { exact: true })).toBeTruthy();
        expect(screen.getByText(many, { exact: true })).toBeTruthy();
        rerender(<ExistingVisitsNotice count={1} failed={false} onRetry={jest.fn()} t={t} />);
        expect(screen.getByText(dictionaries[locale]['booking.existingBookings.warning.one'], { exact: true })).toBeTruthy();
        rerender(<ExistingVisitsNotice count={0} failed={false} onRetry={jest.fn()} t={t} />);
        expect(container.textContent).toBe('');
    });
    test('a failed check offers a retry', () => {
        const onRetry = jest.fn();
        render(<ExistingVisitsNotice count={null} failed onRetry={onRetry} t={t} />);
        fireEvent.click(screen.getByRole('button', { name: dictionaries[locale]['booking.retry'] }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});

describe('master sheet', () => {
    const base = {
        open: true, onClose: jest.fn(), selectedId: 'any', onSelect: jest.fn(), loading: false, failed: false, onRetry: jest.fn(),
        formatName: (name: string) => name, t: tFor('ru'),
    };

    test('«Любой мастер» comes first, even with one master', () => {
        const { rerender } = render(<MasterSheet {...base} masters={staff} />);
        expect(screen.getAllByRole('radio').map((row) => row.getAttribute('data-testid'))).toEqual(['master-card-any', 'master-card', 'master-card']);
        rerender(<MasterSheet {...base} masters={[staff[0]]} />);
        expect(screen.getByTestId('master-card-any')).toBeTruthy();
    });

    test('the chosen master is checked; a tap reports it', () => {
        const onSelect = jest.fn();
        render(<MasterSheet {...base} masters={staff} selectedId="staff-b" onSelect={onSelect} />);
        const [first, second] = screen.getAllByTestId('master-card');
        expect(first.getAttribute('aria-checked')).toBe('false');
        expect(second.getAttribute('aria-checked')).toBe('true');
        fireEvent.click(first);
        expect(onSelect).toHaveBeenCalledWith('staff-a');
    });

    test('a failed load offers a retry', () => {
        const onRetry = jest.fn();
        render(<MasterSheet {...base} masters={[]} failed onRetry={onRetry} />);
        fireEvent.click(screen.getByRole('button', { name: ru['booking.retry'] }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});
