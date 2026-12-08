/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { MasterStep } from '@/app/b/[slug]/flow/ChoiceSteps';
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
        days: ['2035-01-01', '2035-01-02', '2035-01-03'], todayStr: '2035-01-01', selectedDay: '2035-01-01',
        workingDays: null, onSelectDay: jest.fn(), slots, selectedKey: null, onSelectSlot: jest.fn(),
        loading: false, error: null, onRetry: jest.fn(), anyMaster: false, staff, timezone: 'Asia/Bishkek',
        hasMore: false, loadingMore: false, moreError: null, onLoadMore: jest.fn(), locale: 'en', t: tFor('en'),
        ...overrides,
    };
}

test('«any master» shows one button per time; a chosen master keeps every slot', () => {
    expect(slotsForGrid(slots, true)).toEqual([slots[0]]);
    expect(slotsForGrid(slots, false)).toEqual(slots);
});

test('a time of «any master» names who serves it and selects that master', () => {
    const onSelectSlot = jest.fn();
    render(<TimeStep {...props({ anyMaster: true, onSelectSlot })} />);
    const buttons = screen.getAllByTestId('time-slot');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('aria-label')).toBe('10:00, First Staff');
    fireEvent.click(buttons[0]);
    expect(onSelectSlot).toHaveBeenCalledWith(slots[0]);
});

test('the slots are grouped by part of the day in the business zone', () => {
    render(<TimeStep {...props()} />);
    expect(screen.getByText(en['booking.time.morning'])).toBeTruthy();
    expect(screen.queryByText(en['booking.time.evening'])).toBeNull();
});

test('a day off is disabled and says so; an unknown schedule disables nothing', () => {
    const { rerender } = render(<TimeStep {...props({ workingDays: new Set(['2035-01-01', '2035-01-03']) })} />);
    const off = screen.getByRole('radio', { name: 'Tue, 2 January, no free time' });
    expect(off.hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('radio', { name: 'Today, Mon, 1 January' }).getAttribute('aria-checked')).toBe('true');
    rerender(<TimeStep {...props({ workingDays: null })} />);
    expect(screen.getByRole('radio', { name: 'Tue, 2 January' }).hasAttribute('disabled')).toBe(false);
});

test('loading, error with retry, and an empty day with its action', () => {
    const onRetry = jest.fn();
    const { rerender } = render(<TimeStep {...props({ loading: true })} />);
    expect(screen.getByTestId('booking-slots-loading')).toBeTruthy();
    rerender(<TimeStep {...props({ error: 'Network down', onRetry })} />);
    expect(screen.getByTestId('booking-slots-error').textContent).toContain('Network down');
    fireEvent.click(screen.getByRole('button', { name: en['booking.retry'] }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<TimeStep {...props({ slots: [], emptyDayAction: <button type="button">Next free day</button> })} />);
    expect(screen.getByTestId('booking-no-slots').textContent).toContain(en['booking.time.noSlots']);
    expect(screen.getByRole('button', { name: 'Next free day' })).toBeTruthy();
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
    ['ru', 'У вас уже есть запись на этот день', 'Активных записей в этом заведении на выбранный день: 2.'],
    ['ky', 'Бул күнгө жазылууңуз бар', 'Бул бизнесте тандалган күнгө активдүү жазылууларыңыз: 2.'],
    ['en', 'You already have a booking for this day', 'Active bookings in this business on the selected day: 2.'],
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

describe('master step', () => {
    const base = { selectedId: '', onSelect: jest.fn(), loading: false, failed: false, onRetry: jest.fn(), onBackToServices: jest.fn(), locale: 'ru' as const, t: tFor('ru') };

    test('«Любой мастер» is offered only when there is a choice', () => {
        const { rerender } = render(<MasterStep {...base} masters={staff} />);
        expect(screen.getByTestId('master-card-any')).toBeTruthy();
        expect(screen.getAllByTestId('master-card')).toHaveLength(2);
        rerender(<MasterStep {...base} masters={[staff[0]]} />);
        expect(screen.queryByTestId('master-card-any')).toBeNull();
    });

    test('the chosen master is pressed', () => {
        render(<MasterStep {...base} masters={staff} selectedId="staff-b" />);
        const [first, second] = screen.getAllByTestId('master-card');
        expect(first.getAttribute('aria-pressed')).toBe('false');
        expect(second.getAttribute('aria-pressed')).toBe('true');
    });

    test('no master for the chosen services leads back to the services', () => {
        const onBackToServices = jest.fn();
        render(<MasterStep {...base} masters={[]} onBackToServices={onBackToServices} />);
        expect(screen.getByTestId('booking-no-masters').textContent).toContain(ru['booking.flow.noMasters']);
        fireEvent.click(screen.getByRole('button', { name: ru['booking.flow.backToServices'] }));
        expect(onBackToServices).toHaveBeenCalledTimes(1);
    });
});
