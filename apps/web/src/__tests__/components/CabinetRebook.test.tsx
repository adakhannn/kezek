/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';

import BookingCard from '@/app/cabinet/components/BookingCard';
import RebookBlock from '@/app/cabinet/components/RebookBlock';
import type { RebookCandidate } from '@/lib/rebookPreset';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (_key: string, fallback?: string) => fallback }) }));
jest.mock('@/app/cabinet/components/MapDialog', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/components/ReviewDialog', () => ({ __esModule: true, default: () => null }));

const card = {
    bookingId: 'visit-1',
    start_at: '2026-11-20T05:00:00Z',
    end_at: '2026-11-20T06:00:00Z',
    service: { id: 'svc-1', name_ru: 'Стрижка', duration_min: 60 },
    servicesList: [{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 60 }, { id: 'svc-2', name_ru: 'Борода', duration_min: 30 }],
    staff: { id: 'staff-1', full_name: 'Айбек' },
    branch: { id: 'branch-1', name: 'Центр', lat: null, lon: null, address: null },
    business: { id: 'biz-1', name: 'Салон', slug: 'salon' },
    canCancel: false,
};

describe('«Записаться снова» on a completed visit', () => {
    test('uses the server-checked link', () => {
        render(<BookingCard {...card} status="paid" rebook={{ action: 'choose_staff', href: '/b/salon/booking?step=3&branch=branch-1&service=svc-1&rebook=1' }} />);
        expect(screen.getByRole('link', { name: 'Записаться снова' }).getAttribute('href')).toBe('/b/salon/booking?step=3&branch=branch-1&service=svc-1&rebook=1');
        expect(screen.queryByRole('link', { name: 'Повторить' })).toBeNull();
    });

    test('is hidden when the business takes no online bookings', () => {
        render(<BookingCard {...card} status="paid" rebook={null} />);
        expect(screen.queryByRole('link', { name: 'Записаться снова' })).toBeNull();
        expect(screen.queryByRole('link', { name: 'Повторить' })).toBeNull();
    });

    test('without a server check the link carries the whole visit to the time step and clears an old draft', () => {
        window.localStorage.setItem('booking_state_biz-1', '{"day":"2020-01-01"}');
        render(<BookingCard {...card} status="paid" />);
        const link = screen.getByRole('link', { name: 'Записаться снова' });
        const url = new URL(link.getAttribute('href')!, 'http://localhost');
        expect(url.pathname).toBe('/b/salon/booking');
        expect(url.searchParams.get('step')).toBe('5');
        expect(url.searchParams.get('staff')).toBe('staff-1');
        expect(url.searchParams.getAll('service')).toEqual(['svc-1', 'svc-2']);
        expect(url.searchParams.get('rebook')).toBe('1');
        fireEvent.click(link);
        expect(window.localStorage.getItem('booking_state_biz-1')).toBeNull();
    });

    test('other finished bookings keep «Повторить»', () => {
        render(<BookingCard {...card} status="cancelled" />);
        expect(screen.getByRole('link', { name: 'Повторить' })).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Записаться снова' })).toBeNull();
    });
});

describe('RebookBlock', () => {
    const base: RebookCandidate = {
        booking_id: 'b1', last_visit_at: '2026-11-20T05:00:00Z', action: 'slots',
        business: { id: 'biz-1', slug: 'salon', name: 'Салон', tz: 'Asia/Bishkek' },
        branch: { id: 'branch-1', name: 'Центр' }, staff: { id: 'staff-1', full_name: 'Айбек' }, staff_available: true,
        services: [{ id: 'svc-1', name_ru: 'Стрижка' }, { id: 'svc-2', name_ru: 'Борода' }],
        preset: { branch_id: 'branch-1', staff_id: 'staff-1', service_ids: ['svc-1', 'svc-2'] },
        web_path: '/b/salon/booking?step=5&rebook=1',
    };

    test('nothing without completed visits', () => {
        const { container } = render(<RebookBlock candidates={[]} />);
        expect(container.innerHTML).toBe('');
    });

    test('one card per combination with the right action and notes', () => {
        render(<RebookBlock candidates={[
            base,
            { ...base, booking_id: 'b2', action: 'choose_staff', staff_available: false, web_path: '/b/salon/booking?step=3&rebook=1' },
            { ...base, booking_id: 'b3', action: 'business_page', staff_available: false, web_path: '/b/salon' },
        ]} />);
        expect(screen.getByRole('heading', { name: 'Записаться снова' })).toBeTruthy();
        expect(screen.getAllByTestId('rebook-candidate')).toHaveLength(3);
        expect(screen.getAllByText('Стрижка + Борода')).toHaveLength(3);
        expect(screen.getByText('Айбек • Центр')).toBeTruthy();
        expect(screen.getAllByText(/^Последний визит: 20 нояб\./)).toHaveLength(3);
        expect(screen.getByRole('link', { name: 'Выбрать время' }).getAttribute('href')).toBe('/b/salon/booking?step=5&rebook=1');
        expect(screen.getByRole('link', { name: 'Выбрать мастера' }).getAttribute('href')).toBe('/b/salon/booking?step=3&rebook=1');
        expect(screen.getByText('Мастер больше не принимает онлайн — выберите другого')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Открыть страницу салона' }).getAttribute('href')).toBe('/b/salon');
    });
});
