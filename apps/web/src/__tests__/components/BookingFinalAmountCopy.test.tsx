/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), replace: jest.fn() }), usePathname: () => '/booking/b' }));
jest.mock('@/app/cabinet/components/ReviewDialog', () => ({ __esModule: true, default: () => null }));

const cases = [
    ['ru', ru, 'Итоговая сумма:', 'По пакету визитов «Пакет 5»'],
    ['en', en, 'Final amount:', 'Visit package “Package 5”'],
    ['ky', ky, 'Жыйынтык сумма:', '«Пакет 5» визит пакети боюнча'],
] as const;

describe.each(cases)('booking final amount copy %s', (locale, dictionary, label, packageLine) => {
    beforeEach(() => {
        jest.clearAllMocks();
        global.fetch = jest.fn();
        jest.mocked(useLanguage).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key] ?? ru[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
    });

    function renderAmount(amount: number, kind: 'package' | 'promotion' = 'package') {
        render(<BookingLayoutClient bookingId="fixture-amount" status="paid" startAt={new Date('2026-10-12T11:00:00Z')} endAt={new Date('2026-10-12T12:00:00Z')} services={null} masterName="Test" viewer="client"
            subscriptionApplied={kind === 'package' ? { plan_id: 'fixture-plan', plan_name_ru: 'Пакет 5', plan_name_en: 'Package 5', final_amount: amount } : null}
            promotionApplied={kind === 'promotion' ? { promotion_type: 'discount', promotion_title: 'Fixture promotion', final_amount: amount } : null} />);
    }

    it('defines its own locale label instead of falling back to Russian', () => {
        expect(dictionary['booking.finalAmount']).toBe(label);
    });

    it.each([200, 0])('renders the unchanged package amount %s with the localized label and the plan name', amount => {
        renderAmount(amount);
        const row = screen.getByTestId('booking-details-package');
        expect(row.textContent).toContain(packageLine);
        expect(row.textContent).toContain(`${label} ${amount} ${dictionary['booking.currency']}`);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('uses the same localized key in the promotion display', () => {
        renderAmount(200, 'promotion');
        expect(screen.getByTestId('booking-details-promotion').textContent).toContain(`${label} 200 ${dictionary['booking.currency']}`);
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
