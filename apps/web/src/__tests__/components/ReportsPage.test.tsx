/** @jest-environment jsdom */
/**
 * «Отчёты» (docs/analytics/REPORTS.md): sections with the API's numbers, presets from the business today (one request
 * for the default period), filters, lock cards, empty states, the custom range check, the heat map, a lapsed client
 * opening the client card, and the texts in ru / ky / en.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import ReportsPageClient from '@/app/dashboard/analytics/ReportsPageClient';
import { presetRange, rangeError } from '@/app/dashboard/analytics/reportsPeriod';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { financeEn } from '@/app/_components/i18n/dictionaries/finance.en';
import { financeKy } from '@/app/_components/i18n/dictionaries/finance.ky';
import { financeRu } from '@/app/_components/i18n/dictionaries/finance.ru';
import { reportsEn } from '@/app/_components/i18n/dictionaries/reports.en';
import { reportsKy } from '@/app/_components/i18n/dictionaries/reports.ky';
import { reportsRu } from '@/app/_components/i18n/dictionaries/reports.ru';
import type { ReportsResponse } from '@/lib/reports/reportsTypes';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/dashboard/components/DashboardBizContext', () => ({ useDashboardBizId: () => 'biz-1' }));
jest.mock('@/app/dashboard/clients/ClientCardDialog', () => ({
    ClientCardDialog: ({ clientKey }: { clientKey: string }) => <div data-testid="client-card">{clientKey}</div>,
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const dictionaries = { ru: { ...financeRu, ...reportsRu }, ky: { ...financeKy, ...reportsKy }, en: { ...financeEn, ...reportsEn } } as const;
const useLocale = (locale: keyof typeof dictionaries) => jest.mocked(useLanguage).mockReturnValue({
    locale, t: (key: string) => (dictionaries[locale] as Record<string, string>)[key] ?? key,
} as unknown as ReturnType<typeof useLanguage>);

const full = (): ReportsResponse => ({
    period: { from: '2026-11-14', to: '2026-12-13', today: '2026-12-13', tz: 'Asia/Bishkek' },
    filters: { branchId: null, staffId: null },
    locked: [],
    bookings: { total: 12, done: 7, cancelled: 2, noShow: 1, upcoming: 1, notClosed: 1, noShowRate: 0.125, online: 4, staffMade: 5,
        byDay: [{ date: '2026-12-12', total: 5, done: 3, cancelled: 1, noShow: 0 }, { date: '2026-12-13', total: 7, done: 4, cancelled: 1, noShow: 1 }] },
    money: { turnover: 15400, visits: 9, avgCheck: 1711.11, byDay: [{ date: '2026-12-12', turnover: 5400, visits: 3 }, { date: '2026-12-13', turnover: 10000, visits: 6 }] },
    clients: { served: 6, new: 2, returning: 4, returningRate: 0.6667, lapsed: [{ key: 'p:+996700000005', name: 'Лена', lastVisit: '2026-09-14', visits: 3 }] },
    services: [{ serviceId: 's1', name: 'Стрижка', visits: 5, turnover: 9000 }, { serviceId: null, name: 'Борода', visits: 4, turnover: 6400 }],
    staff: [{ staffId: 'm1', name: 'Асель', visits: 9, turnover: 15400, avgCheck: 1711.11, noShow: 1, noShowRate: 0.125, returningRate: 0.5 }],
    load: { hourFrom: 10, hourTo: 11, cells: [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [10, 11].map((hour) => ({ weekday, hour, visits: weekday === 3 && hour === 11 ? 4 : 0 }))) },
});

let reports: ReportsResponse;
const fetchMock = jest.fn();
const reportCalls = () => fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/api/dashboard/reports'));

beforeEach(() => {
    reports = full();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
        const body = url.startsWith('/api/dashboard/branches/list')
            ? { ok: true, data: [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }] }
            : url.startsWith('/api/dashboard/weekly-digest')
                ? { ok: true, email_enabled: true, can_edit: true, digest: null }
                : url.startsWith('/api/dashboard/staff')
                    ? { ok: true, data: { rows: [{ id: 'm1', full_name: 'Асель', is_active: true }, { id: 'm2', full_name: 'Бакыт', is_active: false }] } }
                    : { ok: true, data: reports };
        return { ok: true, json: async () => body } as Response;
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    useLocale('ru');
});

test('presets follow the business today; custom range errors', () => {
    expect(presetRange('7', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(presetRange('30', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
    expect(presetRange('month', '2026-12-13')).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(presetRange('lastMonth', '2026-03-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(rangeError('', '2026-12-01')).toBe('reports.range.required');
    expect(rangeError('2026-12-02', '2026-12-01')).toBe('reports.range.order');
    expect(rangeError('2025-01-01', '2026-12-01')).toBe('reports.range.tooLong');
    expect(rangeError('2025-12-01', '2026-12-01')).toBeNull();
});

test('shows every section with the API numbers after one request for the default period', async () => {
    render(<ReportsPageClient />);
    const bookings = await screen.findByTestId('reports-bookings');
    expect(within(bookings).getByText('12')).toBeTruthy();
    expect(within(bookings).getByText(/^12,5\s?%$/)).toBeTruthy();
    expect(within(bookings).getByText(reportsRu['reports.bookings.notClosedHint'])).toBeTruthy();
    expect(within(bookings).getByText('Источник неизвестен для старых записей: 3')).toBeTruthy();
    const money = screen.getByTestId('reports-money');
    expect(within(money).getAllByText(/15\s400 сом/).length).toBeGreaterThan(0);
    expect(within(money).getByText(/1\s711,11 сом/)).toBeTruthy();
    expect(within(screen.getByTestId('reports-clients')).getByText(/^66,7\s?%$/)).toBeTruthy();
    expect(within(screen.getByTestId('reports-services')).getByText('Борода')).toBeTruthy();
    expect(within(screen.getByTestId('reports-staff')).getByText('Асель')).toBeTruthy();
    const busiest = screen.getByRole('img', { name: 'Ср, 11:00 — визитов: 4' });
    expect(Number((busiest as HTMLElement).style.opacity)).toBe(1);
    expect(screen.getByTestId('reports-as-of').textContent).toMatch(/^Данные на сейчас: /);
    await waitFor(() => expect(screen.getByLabelText(reportsRu['reports.branch'])).toBeTruthy());
    expect(reportCalls()).toEqual(['/api/dashboard/reports']);
});

test('a preset and the filters ask for their period; an inactive master is marked', async () => {
    render(<ReportsPageClient />);
    await screen.findByTestId('reports-bookings');
    fireEvent.click(screen.getByRole('radio', { name: reportsRu['reports.preset.7'] }));
    await waitFor(() => expect(reportCalls().at(-1)).toBe('/api/dashboard/reports?from=2026-12-07&to=2026-12-13'));
    await waitFor(() => expect(screen.getByLabelText(reportsRu['reports.staffFilter'])).toBeTruthy());
    expect(screen.getByRole('option', { name: 'Бакыт (не работает)' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(reportsRu['reports.branch']), { target: { value: 'b2' } });
    fireEvent.change(screen.getByLabelText(reportsRu['reports.staffFilter']), { target: { value: 'm1' } });
    await waitFor(() => expect(reportCalls().at(-1)).toBe('/api/dashboard/reports?from=2026-12-07&to=2026-12-13&branchId=b2&staffId=m1'));
});

test('a custom period starts from the shown one and refuses a reversed range', async () => {
    render(<ReportsPageClient />);
    await screen.findByTestId('reports-bookings');
    fireEvent.click(screen.getByRole('radio', { name: reportsRu['reports.preset.custom'] }));
    const from = screen.getByLabelText(reportsRu['reports.from']) as HTMLInputElement;
    expect(from.value).toBe('2026-11-14');
    const before = reportCalls().length;
    fireEvent.change(from, { target: { value: '2026-12-20' } });
    expect(screen.getByRole('alert').textContent).toBe(reportsRu['reports.range.order']);
    expect(reportCalls().length).toBe(before);
});

test('locked sections show a card with the plan and a link to the tariffs; filters are hidden', async () => {
    reports = { ...full(), locked: ['money', 'clients', 'services', 'staff', 'load', 'filters'], money: null, clients: null, services: null, staff: null, load: null };
    render(<ReportsPageClient />);
    const money = await screen.findByTestId('reports-locked-money');
    expect(money.textContent).toContain('Доступно на тарифе «Студия»');
    expect(screen.getByTestId('reports-locked-load').textContent).toContain('«Команда»');
    expect(within(money).getByRole('link', { name: reportsRu['reports.locked.action'] }).getAttribute('href')).toBe('/dashboard/billing');
    expect(screen.getByTestId('reports-locked-filters')).toBeTruthy();
    expect(screen.queryByLabelText(reportsRu['reports.branch'])).toBeNull();
});

test('empty sections say so', async () => {
    reports = {
        ...full(),
        bookings: { ...full().bookings, total: 0, done: 0, cancelled: 0, noShow: 0, upcoming: 0, notClosed: 0, online: 0, staffMade: 0, noShowRate: null },
        money: { turnover: 0, visits: 0, avgCheck: null, byDay: [] },
        clients: { served: 0, new: 0, returning: 0, returningRate: null, lapsed: [] },
        services: [], staff: [], load: { hourFrom: 9, hourTo: 21, cells: [] },
    };
    render(<ReportsPageClient />);
    for (const key of ['reports.bookings.empty', 'reports.money.empty', 'reports.clients.empty', 'reports.services.empty', 'reports.staff.empty', 'reports.load.empty', 'reports.clients.lapsedEmpty'] as const) {
        expect(await screen.findByText(reportsRu[key])).toBeTruthy();
    }
});

test('a lapsed client opens the client card', async () => {
    render(<ReportsPageClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть карточку клиента: Лена' }));
    expect(screen.getByTestId('client-card').textContent).toBe('p:+996700000005');
});

test('an error offers a retry that asks again', async () => {
    const answer = fetchMock.getMockImplementation()!;
    let failed = false;
    fetchMock.mockImplementation(async (url: string) => {
        if (!failed && url.startsWith('/api/dashboard/reports')) {
            failed = true;
            return { ok: false, json: async () => ({ ok: false, message: 'Не удалось построить отчёт. Попробуйте ещё раз.' }) } as Response;
        }
        return answer(url);
    });
    render(<ReportsPageClient />);
    const retry = await screen.findByRole('button', { name: reportsRu['reports.retry'] });
    await act(async () => { fireEvent.click(retry); });
    expect(await screen.findByTestId('reports-bookings')).toBeTruthy();
});

test.each(['ky', 'en'] as const)('%s texts', async (locale) => {
    useLocale(locale);
    render(<ReportsPageClient />);
    await screen.findByTestId('reports-bookings');
    const dictionary = dictionaries[locale] as Record<string, string>;
    for (const key of ['reports.section.bookings', 'reports.section.money', 'reports.section.clients', 'reports.section.services', 'reports.section.staff', 'reports.section.load']) {
        expect(screen.getByRole('heading', { name: dictionary[key] })).toBeTruthy();
    }
});
