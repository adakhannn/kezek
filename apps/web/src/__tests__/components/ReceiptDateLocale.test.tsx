/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import BookingCard from '@/app/cabinet/components/BookingCard';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), replace: jest.fn() }), usePathname: () => '/booking/b' }));
jest.mock('@/app/cabinet/components/MapDialog', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/components/ReviewDialog', () => ({ __esModule: true, default: () => null }));

test.each([
    ['ru', 'Пн, 19 октября'], ['ky', 'Дш, 19-октябрь'], ['en', 'Mon, 19 October'],
] as const)('receipt writes the %s visit date and time in the Bishkek timezone', (locale, expected) => {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (_key: string, fallback?: string) => fallback ?? '' } as ReturnType<typeof useLanguage>);
    jest.useFakeTimers({ now: new Date('2026-11-28T06:00:00Z') });
    // UTC previous day: guards against accidentally switching the visit date/timezone.
    render(<BookingLayoutClient bookingId="b" services={null} masterName="Test" startAt={new Date('2026-10-18T20:15:00Z')}
        endAt={new Date('2026-10-18T21:15:00Z')} status="confirmed" />);
    jest.useRealTimers();
    expect(screen.getByTestId('booking-hero-date').textContent).toBe(expected);
    expect(screen.getByTestId('booking-hero-time').textContent).toBe('02:15–03:15');
});

test.each([
    ['ru', /^19 окт\.( 2026)? • 02:15–03:15$/],
    ['ky', /^(2026-ж\., )?19-октябрь • 02:15–03:15$/],
    ['en', /^Oct 19(, 2026)? • 02:15–03:15$/],
] as const)('own booking card writes the %s visit in the owner format and the Bishkek timezone', (locale, expected) => {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (_key: string, fallback?: string) => fallback ?? '' } as ReturnType<typeof useLanguage>);
    // UTC previous day: guards against accidentally switching the visit date/timezone.
    const start = '2026-10-18T20:15:00Z';
    render(<BookingCard bookingId="card-date" status="no_show" start_at={start} end_at="2026-10-18T21:15:00Z" service={null} staff={null} branch={null} business={null} canCancel={false} />);
    expect(screen.getByTestId('booking-card-when').textContent).toMatch(expected);
});
