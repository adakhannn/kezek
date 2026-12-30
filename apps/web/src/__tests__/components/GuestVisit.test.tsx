/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';

import type { HomeVisit } from '@/app/_components/home/homeModel';
import { visitText } from '@/app/_components/home/visitText';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import BookingsPageClient from '@/app/cabinet/bookings/BookingsPageClient';
import { VISIT_AHEAD_COOKIE, rememberVisitAhead } from '@/lib/viewerMemory';

// A visit booked without an account (lib/guestVisits): the booking page remembers it, «Мои записи» and the home page lead back to it.
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn(), replace: jest.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

type Visit = Extract<HomeVisit, { kind: 'booking' }>;
const NOW = new Date('2026-12-28T09:00:00Z');
const visit: Visit = {
    kind: 'booking', id: '0b7b0c1e-0000-4000-8000-000000000001', status: 'confirmed', startAt: '2026-12-28T10:30:00Z', tz: 'Asia/Bishkek', place: 'Нур Студия',
    master: 'Азамат', address: 'Кыргызстан, Ош, улица Ленина, 205', directions: null, guest: true,
};
const say = (extra: Partial<Visit>, locale: 'ru' | 'ky' | 'en' = 'ru') => {
    const dictionary = { ru, ky, en }[locale] as Record<string, string>;
    return visitText({ ...visit, ...extra }, NOW, (key) => dictionary[key], locale);
};

describe('the visit in words', () => {
    test('today, tomorrow, and a date without the year over the New Year', () => {
        expect(say({}).when).toBe('Сегодня в 16:30');
        expect(say({ startAt: '2026-12-29T04:00:00Z' }).when).toBe('Завтра в 10:00');
        expect(say({ startAt: '2027-01-03T04:00:00Z' }).when).toBe('Вс, 3 янв. в 10:00');
        expect(say({ startAt: '2027-01-03T04:00:00Z' }, 'en').when).not.toContain('2027');
        for (const locale of ['ru', 'ky', 'en'] as const) expect(say({}, locale).when).not.toContain('{');
    });

    test('the day is the one of the place, not of the phone', () => {
        // 18:30 UTC is half past midnight of the next day in Bishkek.
        expect(say({ startAt: '2026-12-28T18:30:00Z' }).when).toBe('Завтра в 00:30');
    });

    test('where and with whom; what is not known is not named', () => {
        expect(say({})).toMatchObject({ kind: ru['home.visit.booked'], where: 'Нур Студия, мастер Азамат', address: 'улица Ленина, 205' });
        expect(say({ place: null, master: null, address: null })).toMatchObject({ where: '', address: null });
        expect(say({ status: 'hold' }).kind).toBe(ru['booking.status.hold']);
        expect(say({ status: 'dayClosed' }).kind).toBe(ru['booking.status.dayClosed']);
    });
});

describe('«Мои записи» without an account', () => {
    test('the visit of this browser stands above the invitation to sign in', () => {
        const { rerender } = render(<BookingsPageClient visit={visit} now={NOW.toISOString()} />);
        const card = screen.getByTestId('cabinet-guest-visit');
        expect(card.getAttribute('href')).toBe(`/booking/${visit.id}`);
        expect(card.textContent).toContain('Сегодня в 16:30');
        expect(card.compareDocumentPosition(screen.getByRole('link', { name: ru['cabinet.bookings.auth.button'] }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        rerender(<BookingsPageClient now={NOW.toISOString()} />);
        expect(screen.queryByTestId('cabinet-guest-visit')).toBeNull();
        expect(screen.getByText(ru['cabinet.bookings.auth.title'])).toBeTruthy();
    });
});

describe('the page of the booking', () => {
    const layout = (extra: Partial<ComponentProps<typeof BookingLayoutClient>>) => {
        document.cookie = 'kezek_guest_visit=; path=/; max-age=0';
        const { unmount } = render(
            <BookingLayoutClient
                {...{ bookingId: visit.id, status: 'confirmed', startAt: new Date('2026-12-28T10:30:00Z'), endAt: new Date('2026-12-28T11:30:00Z'), viewer: 'guest', created: true, services: [], timezone: 'Asia/Bishkek' } as unknown as ComponentProps<typeof BookingLayoutClient>}
                {...extra}
            />,
        );
        unmount();
        return document.cookie;
    };
    beforeEach(() => jest.useFakeTimers({ now: NOW }));
    afterEach(() => jest.useRealTimers());

    test('remembers a visit a guest has just booked, and nothing else', () => {
        expect(layout({})).toContain(`kezek_guest_visit=${visit.id}~${Date.parse('2026-12-28T11:30:00Z') / 1000}`);
        // The link was opened by somebody it was sent to; an account has its own list; a cancelled visit is not waited for.
        for (const other of [{ created: false }, { viewer: 'client' }, { status: 'cancelled' }] as Array<Partial<ComponentProps<typeof BookingLayoutClient>>>) {
            expect(layout(other)).not.toContain(visit.id);
        }
    });

    // W-007: the home page then keeps a place for the visit and does not wait for the database.
    test('tells the home page of its client whether to expect the visit', () => {
        const ME = '11111111-1111-4111-8111-111111111111';
        const LATER = Date.parse('2027-01-05T10:00:00Z');
        const expected = `${VISIT_AHEAD_COOKIE}=${ME}~${Date.parse('2026-12-28T11:30:00Z') / 1000}`;
        document.cookie = `${VISIT_AHEAD_COOKIE}=; path=/; max-age=0`;
        expect(layout({ viewer: 'staff' })).not.toContain(VISIT_AHEAD_COOKIE);
        expect(layout({})).not.toContain(VISIT_AHEAD_COOKIE);
        expect(layout({ viewer: 'client', clientId: ME })).toContain(expected);
        // It has begun: the home page shows it until its end.
        jest.setSystemTime(new Date('2026-12-28T10:40:00Z'));
        expect(layout({ viewer: 'client', clientId: ME })).toContain(expected);
        expect(layout({ viewer: 'client', clientId: ME, status: 'cancelled' })).not.toContain(ME);

        rememberVisitAhead(ME, LATER);
        expect(layout({ viewer: 'client', clientId: ME, status: 'cancelled' })).toContain(`${ME}~${LATER / 1000}`);
    });
});
