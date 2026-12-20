/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({
    useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
    usePathname: () => '/booking/booking-1',
}));

const dictionaries = { ru, ky, en } as const;
// A visit in the future (2099) keeps the client actions out of the way.
const visit = {
    bookingId: 'booking-1',
    services: [{ name_ru: 'Стрижка', name_ky: null, name_en: 'Haircut', duration_min: 60 }],
    masterName: 'Айбек',
    startAt: new Date('2099-12-07T09:00:00Z'),
    endAt: new Date('2099-12-07T10:00:00Z'),
    timeZone: 'Asia/Bishkek',
    viewer: 'client' as const,
};

function setLocale(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
}

beforeEach(() => jest.clearAllMocks());

test.each([
    ['ru', 'Вы записаны', 'Пн, 7 декабря • 15:00–16:00', 'В ожидании'],
    ['ky', 'Сиз жазылдыңыз', 'Дш, 7-декабрь • 15:00–16:00', 'Күтүүдө'],
    ['en', 'You\'re booked', 'Mon, 7 December • 15:00–16:00', 'Pending'],
] as const)('a just created booking says «Вы записаны» (%s)', (locale, title, when, pending) => {
    setLocale(locale);
    render(<BookingLayoutClient {...visit} status="hold" created salonName="Салон" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title);
    expect(screen.getByTestId('booking-success-when').textContent).toBe(when);
    expect(within(screen.getByTestId('booking-success')).getByText(pending)).toBeTruthy();
    expect(screen.getByText(dictionaries[locale]['booking.success.pending'])).toBeTruthy();
    expect(screen.getByTestId('success-check')).toBeTruthy();
});

test('a confirmed booking has no «salon will confirm» line; «Открыть запись» leaves the plain details', () => {
    setLocale('ru');
    render(<BookingLayoutClient {...visit} status="confirmed" created salonName="Салон" visitorName="Айша" />);
    expect(screen.getByText('Салон · Айбек')).toBeTruthy();
    expect(screen.getByTestId('booking-details-visitor').textContent).toBe('Кто придётАйша');
    expect(screen.queryByText(ru['booking.success.pending'])).toBeNull();
    fireEvent.click(screen.getByTestId('booking-success-open'));
    expect(mockReplace).toHaveBeenCalledWith('/booking/booking-1', { scroll: true });
    expect(screen.getByRole('link', { name: ru['booking.success.home'] }).getAttribute('href')).toBe('/');
});

test('without the flag the page is the plain booking details', () => {
    setLocale('ru');
    render(<BookingLayoutClient {...visit} status="confirmed" />);
    expect(screen.queryByTestId('booking-success')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(ru['booking.title']);
});
