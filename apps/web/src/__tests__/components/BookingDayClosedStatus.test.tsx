/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { bookingEn } from '@/app/_components/i18n/dictionaries/booking.en';
import { bookingKy } from '@/app/_components/i18n/dictionaries/booking.ky';
import { bookingRu } from '@/app/_components/i18n/dictionaries/booking.ru';
import { cabinetEn } from '@/app/_components/i18n/dictionaries/cabinet.en';
import { cabinetKy } from '@/app/_components/i18n/dictionaries/cabinet.ky';
import { cabinetRu } from '@/app/_components/i18n/dictionaries/cabinet.ru';

/*
 * «Закрыть и решить позже» (docs/EXPLICIT_STAFF_SCHEDULES.md): a confirmed visit on a day closed under it is not shown to
 * its client as «Подтверждено»; the reason (absence, branch closure) is not named.
 */

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), replace: jest.fn() }), usePathname: () => '/booking/b' }));
jest.mock('@/app/cabinet/components/ReviewDialog', () => ({ __esModule: true, default: () => null }));

const locales = [
    ['ru', { ...cabinetRu, ...bookingRu }, 'Салон уточняет время', 'Подтверждено'],
    ['ky', { ...cabinetKy, ...bookingKy }, 'Салон убакытты тактап жатат', 'Ырасталган'],
    ['en', { ...cabinetEn, ...bookingEn }, 'The salon is confirming the time', 'Confirmed'],
] as const;

function setLanguage(locale: 'ru' | 'ky' | 'en', dictionary: Record<string, string>) {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
}

const START = new Date('2030-03-12T05:00:00Z');
const END = new Date('2030-03-12T06:00:00Z');

test.each(locales)('a closed day reads «%s: salon is confirming the time» to the client', (locale, dictionary, waiting, confirmed) => {
    setLanguage(locale, dictionary);
    render(<BookingLayoutClient bookingId="b" status="confirmed" startAt={START} endAt={END} services={null} masterName="Test" viewer="client" dayClosed />);
    const hero = screen.getByTestId('booking-hero');
    expect(within(hero).getByText(waiting)).toBeTruthy();
    expect(within(hero).queryByText(confirmed)).toBeNull();
    expect(screen.getByTestId('booking-day-closed').textContent).toBe(dictionary['booking.visit.dayClosedHint']);
    // No internal reason reaches the client.
    expect(document.body.textContent).not.toMatch(/отсутств|закрыт|absence|closed|жабык/i);
});

test('the guest with the link sees the same, the team keeps «Подтверждено»', () => {
    setLanguage('ru', { ...cabinetRu, ...bookingRu });
    const { unmount } = render(<BookingLayoutClient bookingId="b" status="confirmed" startAt={START} endAt={END} services={null} masterName="Test" viewer="guest" dayClosed />);
    expect(within(screen.getByTestId('booking-hero')).getByText('Салон уточняет время')).toBeTruthy();
    unmount();
    render(<BookingLayoutClient bookingId="b" status="confirmed" startAt={START} endAt={END} services={null} masterName="Test" viewer="staff" dayClosed />);
    expect(within(screen.getByTestId('booking-hero')).getByText('Подтверждено')).toBeTruthy();
    expect(screen.queryByTestId('booking-day-closed')).toBeNull();
});

test('an open day stays «Подтверждено»', () => {
    setLanguage('ru', { ...cabinetRu, ...bookingRu });
    render(<BookingLayoutClient bookingId="b" status="confirmed" startAt={START} endAt={END} services={null} masterName="Test" viewer="client" />);
    expect(within(screen.getByTestId('booking-hero')).getByText('Подтверждено')).toBeTruthy();
    expect(screen.queryByTestId('booking-day-closed')).toBeNull();
});
