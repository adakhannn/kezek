/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { bookingRu as mockTexts } from '@/app/_components/i18n/dictionaries/booking.ru';
import RebookBlock from '@/app/cabinet/components/RebookBlock';
import type { RebookCandidate } from '@/lib/rebookPreset';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => (mockTexts as Record<string, string>)[key] ?? fallback }) }));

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
        expect(screen.getByText('Айбек больше не принимает онлайн — выберите другого мастера')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Открыть страницу' }).getAttribute('href')).toBe('/b/salon');
    });
});
