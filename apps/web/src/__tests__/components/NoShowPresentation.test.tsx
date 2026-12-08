/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { cabinetRu } from '@/app/_components/i18n/dictionaries/cabinet.ru';
import { cabinetKy } from '@/app/_components/i18n/dictionaries/cabinet.ky';
import { cabinetEn } from '@/app/_components/i18n/dictionaries/cabinet.en';
import { bookingRu } from '@/app/_components/i18n/dictionaries/booking.ru';
import { bookingKy } from '@/app/_components/i18n/dictionaries/booking.ky';
import { bookingEn } from '@/app/_components/i18n/dictionaries/booking.en';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), replace: jest.fn() }), usePathname: () => '/booking/b' }));
jest.mock('@/app/cabinet/components/ReviewDialog', () => ({ __esModule: true, default: () => null }));

const locales = [
    ['ru', { ...cabinetRu, ...bookingRu }, 'Не пришёл'],
    ['ky', { ...cabinetKy, ...bookingKy }, 'Келген жок'],
    ['en', { ...cabinetEn, ...bookingEn }, 'No-show'],
] as const;

function setLanguage(locale: 'ru' | 'ky' | 'en', dictionary: Record<string, string>) {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
}

test.each(locales)('receipt localizes no-show in %s', (locale, dictionary, label) => {
    setLanguage(locale, dictionary);
    render(<BookingLayoutClient bookingId="b" services={null} masterName="Test" startAt={new Date('2026-10-12T10:15:00Z')} status="no_show" />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText('no_show')).toBeNull();
});

describe.each(locales)('no-show booking of the client in %s', (locale, dictionary, label) => {
    test('terminal actions stay unavailable', () => {
        setLanguage(locale, dictionary);
        render(<BookingLayoutClient bookingId="no-show" status="no_show" startAt={new Date('2026-10-12T10:15:00Z')} endAt={new Date('2026-10-12T11:15:00Z')} services={null} masterName="Test" viewer="client" />);
        expect(screen.getAllByText(label).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('booking-manage')).toBeNull();
        expect(screen.queryByTestId('booking-review-open')).toBeNull();
        expect(screen.queryByTestId('booking-book-again')).toBeNull();
    });
});

test('names the visit package without payment wording and keeps the amount', () => {
    setLanguage('ru', { ...cabinetRu, ...bookingRu });
    render(<BookingLayoutClient bookingId="paid-package" status="paid" startAt={new Date('2026-10-12T10:15:00Z')} endAt={new Date('2026-10-12T11:15:00Z')}
        services={null} masterName="Test" viewer="client"
        subscriptionApplied={{ plan_name_ru: 'Fixture plan', final_amount: 200 }} />);
    expect(screen.getByTestId('booking-details-package').textContent).toContain('По пакету визитов «Fixture plan»');
    expect(screen.queryByText(/Оплачено/)).toBeNull();
    expect(screen.getByText(/200 сом/)).toBeTruthy();
});
