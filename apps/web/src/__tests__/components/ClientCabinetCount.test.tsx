/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';

import ClientCabinet from '@/app/cabinet/ClientCabinet';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/cabinet/components/MyVisitPackagesBlock', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/components/StaffInvitationsBlock', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/components/ActiveQueueCard', () => ({ __esModule: true, default: () => null }));

const dictionaries = { ru, ky, en } as const;
type Booking = ComponentProps<typeof ClientCabinet>['upcoming'][number];

function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale] as Record<string, string>;
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
}

const business = { id: 'biz-1', name: 'Салон Ак', slug: 'salon-ak', tz: 'Asia/Bishkek' };
function booking(id: string, status: Booking['status'], start: string, end: string, extra: Partial<Booking> = {}): Booking {
    return {
        id, status, start_at: start, end_at: end,
        biz_id: 'biz-1', branch_id: 'branch-1', staff_id: 'staff-1',
        booking_services: [
            { duration_min: 60, service: { id: 'svc-1', name_ru: 'Стрижка', name_en: 'Haircut', duration_min: 60 } },
            { duration_min: 30, service: { id: 'svc-2', name_ru: 'Борода', name_en: 'Beard', duration_min: 30 } },
        ],
        businesses: business,
        ...extra,
    };
}

// 7 Dec 2026, 15:00–16:00 in Bishkek.
const NEXT = booking('next-1', 'hold', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z');
const LATER = booking('later-1', 'confirmed', '2026-12-09T09:00:00Z', '2026-12-09T10:00:00Z');
const PAID = booking('paid-1', 'paid', '2026-11-20T05:00:00Z', '2026-11-20T06:00:00Z');
const NO_SHOW = booking('noshow-1', 'no_show', '2026-11-18T05:00:00Z', '2026-11-18T06:00:00Z');
const CANCELLED = booking('cancel-1', 'cancelled', '2026-11-16T05:00:00Z', '2026-11-16T06:00:00Z');

beforeEach(() => setLanguage('ru'));

describe('«Мои записи» (client design §4.6)', () => {
    test('the next visit is a card with the date block, time, services and salon; a pending one says so', () => {
        render(<ClientCabinet userId="u" upcoming={[NEXT, LATER]} past={[]} />);
        const card = screen.getByTestId('cabinet-next-visit');
        expect(card.getAttribute('href')).toBe('/booking/next-1');
        expect(card.textContent).toContain('7декабря');
        expect(card.textContent).toContain('15:00–16:00');
        expect(card.textContent).toContain('Стрижка, Борода');
        expect(card.textContent).toContain('Салон Ак');
        expect(within(card).getByText(ru['booking.status.hold'])).toBeTruthy();
    });

    test('segments carry counts only when there are bookings; no duplicated heading or «У вас 0» line', () => {
        render(<ClientCabinet userId="u" upcoming={[NEXT]} past={[]} />);
        expect(screen.getByRole('radio', { name: 'Предстоящие · 1' })).toBeTruthy();
        expect(screen.getByRole('radio', { name: 'Прошедшие' })).toBeTruthy();
        expect(screen.queryByRole('heading', { level: 1, name: 'Мои записи' })?.className).toContain('sr-only');
        expect(document.body.textContent).not.toMatch(/У вас \d/);
    });

    test('rows open the booking; upcoming rows show only «В ожидании»', () => {
        render(<ClientCabinet userId="u" upcoming={[NEXT, LATER]} past={[]} />);
        const rows = within(screen.getByTestId('cabinet-list-upcoming')).getAllByTestId('cabinet-booking-row');
        expect(rows).toHaveLength(2);
        expect(within(rows[0]).getAllByRole('link')[0].getAttribute('href')).toBe('/booking/next-1');
        expect(within(rows[0]).getByText(ru['booking.status.hold'])).toBeTruthy();
        expect(within(rows[1]).queryByText(ru['booking.status.confirmed'])).toBeNull();
        expect(rows[1].textContent).toContain('Салон Ак · 15:00–16:00');
        expect(rows[1].textContent).toContain('9дек.');
    });

    test('past rows show «Отменено» and «Не пришёл» but not «Выполнено»; a completed row offers «Повторить»', () => {
        render(<ClientCabinet userId="u" upcoming={[]} past={[PAID, NO_SHOW, CANCELLED]} rebook={{ 'paid-1': { action: 'slots', href: '/b/salon-ak/booking?step=4&rebook=1' } }} />);
        fireEvent.click(screen.getByRole('radio', { name: 'Прошедшие · 3' }));
        const rows = within(screen.getByTestId('cabinet-list-past')).getAllByTestId('cabinet-booking-row');
        expect(within(rows[0]).queryByText(ru['booking.status.paid'])).toBeNull();
        expect(within(rows[0]).getByRole('link', { name: 'Повторить: Стрижка, Борода' }).getAttribute('href')).toBe('/b/salon-ak/booking?step=4&rebook=1');
        expect(within(rows[1]).getByText(ru['booking.status.noShow'])).toBeTruthy();
        expect(within(rows[2]).getByText(ru['booking.status.cancelled'])).toBeTruthy();
        expect(within(rows[1]).queryByTestId('cabinet-row-rebook')).toBeNull();
        expect(within(rows[2]).queryByTestId('cabinet-row-rebook')).toBeNull();
    });

    test('«Повторить» is hidden when the business takes no online bookings', () => {
        render(<ClientCabinet userId="u" upcoming={[]} past={[PAID]} rebook={{ 'paid-1': null }} />);
        fireEvent.click(screen.getByRole('radio', { name: 'Прошедшие · 1' }));
        expect(screen.queryByTestId('cabinet-row-rebook')).toBeNull();
    });

    test('without a server check «Повторить» carries the whole visit to the time step and clears an old draft', () => {
        window.localStorage.setItem('booking_state_biz-1', '{"day":"2020-01-01"}');
        render(<ClientCabinet userId="u" upcoming={[]} past={[PAID]} />);
        fireEvent.click(screen.getByRole('radio', { name: 'Прошедшие · 1' }));
        const link = screen.getByTestId('cabinet-row-rebook');
        const url = new URL(link.getAttribute('href')!, 'http://localhost');
        expect(url.pathname).toBe('/b/salon-ak/booking');
        expect(url.searchParams.get('step')).toBe('4');
        expect(url.searchParams.get('staff')).toBe('staff-1');
        expect(url.searchParams.getAll('service')).toEqual(['svc-1', 'svc-2']);
        fireEvent.click(link);
        expect(window.localStorage.getItem('booking_state_biz-1')).toBeNull();
    });

    test('the visit date is the Bishkek date even when UTC is the previous day', () => {
        const late = booking('late-1', 'no_show', '2026-10-18T20:15:00Z', '2026-10-18T21:15:00Z');
        render(<ClientCabinet userId="u" upcoming={[]} past={[late]} />);
        fireEvent.click(screen.getByRole('radio', { name: 'Прошедшие · 1' }));
        const row = screen.getByTestId('cabinet-booking-row');
        expect(row.textContent).toContain('19окт.');
        expect(row.textContent).toContain('02:15–03:15');
    });

    test.each([
        ['ru', 'Записей пока нет', 'Открыть каталог'],
        ['ky', 'Азырынча жазылуулар жок', 'Каталогду ачуу'],
        ['en', 'No bookings yet', 'Open the catalog'],
    ] as const)('%s: an empty list invites to pick a salon', (locale, title, action) => {
        setLanguage(locale);
        render(<ClientCabinet userId="u" upcoming={[]} past={[]} />);
        expect(screen.getByText(title)).toBeTruthy();
        expect(screen.getByRole('link', { name: action }).getAttribute('href')).toBe('/');
        expect(screen.queryByTestId('cabinet-next-visit')).toBeNull();
    });

    test.each([
        ['ky', 'Алдыда тургандар · 1', 'Өткөндөр', 'Кийинки визит'],
        ['en', 'Upcoming · 1', 'Past', 'Next visit'],
    ] as const)('%s: the same list in the visitor language', (locale, upcoming, past, next) => {
        setLanguage(locale);
        render(<ClientCabinet userId="u" upcoming={[NEXT]} past={[]} />);
        expect(screen.getByRole('radio', { name: upcoming })).toBeTruthy();
        expect(screen.getByRole('radio', { name: past })).toBeTruthy();
        expect(screen.getByText(next)).toBeTruthy();
    });
});
