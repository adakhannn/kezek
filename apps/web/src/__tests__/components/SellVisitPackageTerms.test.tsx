/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { SellVisitPackageModal } from '@/app/dashboard/bookings/components/SellVisitPackageModal';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { packageSaleEn } from '@/app/_components/i18n/dictionaries/packageSale.en';
import { packageSaleKy } from '@/app/_components/i18n/dictionaries/packageSale.ky';
import { packageSaleRu } from '@/app/_components/i18n/dictionaries/packageSale.ru';
import { formatMoney } from '@/lib/finance/financeFormat';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
const fetchMock = jest.fn();
beforeEach(() => { jest.clearAllMocks(); global.fetch = fetchMock; });

test.each([
    ['ru', packageSaleRu, 'Визиты', 'Срок (дней)', 'Скидка', 'Цена за визит'],
    ['ky', packageSaleKy, 'Визиттер', 'Мөөнөтү (күн)', 'Арзандатуу', 'Бир визиттин баасы'],
    ['en', packageSaleEn, 'Visits', 'Validity (days)', 'Discount', 'Price per visit'],
] as const)('localizes percent and fixed-price terms in %s, without offering inactive plans', async (locale, dictionary, visits, days, discount, price) => {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: (key: string, fallback?: string) =>
        (dictionary as Record<string, string>)[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
    const percent = { id: 'plan-percent', name_ru: 'LIVE TEST', visit_count: 2, validity_days: 30,
        discount_type: 'percent', discount_value: 0, is_active: true };
    const t = (key: string, fallback?: string) => (dictionary as Record<string, string>)[key] ?? fallback ?? key;
    fetchMock.mockImplementation(async (url: string) => (String(url).includes('/branches/')
        ? { json: async () => ({ ok: true, data: [] }) }
        : { json: async () => ({ ok: true, data: { plans: [percent,
            { ...percent, id: 'fixed', name_ru: 'Fixed', discount_type: 'fixed_price', discount_value: 120.5 },
            { ...percent, id: 'inactive', name_ru: 'Inactive', is_active: false },
        ] } }) }));
    render(<SellVisitPackageModal isOpen onClose={jest.fn()} clientId="client" clientName="LIVE TEST CLIENT" />);
    const terms = `${visits}: 2, ${days}: 30, ${discount}: 0%`;
    expect(await screen.findByRole('option', { name: `LIVE TEST — ${terms}`, exact: true })).toBeTruthy();
    expect(screen.getByText(`LIVE TEST: ${terms}`, { exact: true })).toBeTruthy();
    // Money is formatted in the UI language («120,50 сом»).
    expect(screen.getByRole('option', { name: `Fixed — ${visits}: 2, ${days}: 30, ${price}: ${formatMoney(120.5, locale, t)}`, exact: true })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Inactive/ })).toBeNull();
    // The plans and the branches of the sale, once each.
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/dashboard/visit-package-plans', '/api/dashboard/branches/list']);
});
