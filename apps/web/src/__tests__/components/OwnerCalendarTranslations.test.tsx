/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { bookingsEn } from '@/app/_components/i18n/dictionaries/bookings.en';
import { bookingsKy } from '@/app/_components/i18n/dictionaries/bookings.ky';
import { bookingsRu } from '@/app/_components/i18n/dictionaries/bookings.ru';
import { CalendarDaySection } from '@/app/dashboard/bookings/components/BookingsViewSections';
import type { DashboardBookingRow } from '@/lib/dashboardBookingsPage';

type DayRow = Partial<DashboardBookingRow> & Pick<DashboardBookingRow, 'id' | 'staff_id' | 'start_at' | 'end_at' | 'status'>;
let mockCalendarRows: DayRow[] = [];
beforeEach(() => {
    mockCalendarRows = [];
    window.history.replaceState(null, '');
});

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/dashboardBookingsPage', () => ({
    fetchDashboardBookingsDay: async () => mockCalendarRows.map((row) => ({ branch_id: 'branch-1', client_id: null, client_name: null, service: null, booking_services: [], ...row })),
}));
jest.mock('@/app/dashboard/clients/usePinnedNotes', () => ({ usePinnedNotes: () => new Map() }));

const cases = [
    ['ru', bookingsRu, 'Фильтр по филиалу', 'Дата календаря'],
    ['en', bookingsEn, 'Branch filter', 'Calendar date'],
    ['ky', bookingsKy, 'Филиал боюнча чыпка', 'Календардын датасы'],
] as const;
const props = {
    bizId: 'business-1', timezone: 'Asia/Bishkek', staff: [],
    branches: [{ id: 'branch-1', name: 'Филиал 1' }, { id: 'branch-2', name: 'Филиал 2' }],
};

function setLanguage(locale: 'ru' | 'en' | 'ky', dictionary: Record<string, string>) {
    const t = (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
    jest.mocked(useLanguage).mockReturnValue({ locale, t } as ReturnType<typeof useLanguage>);
}

test.each(cases)('localizes the actual owner calendar branch control in %s', async (locale, dictionary, branchLabel) => {
    setLanguage(locale, dictionary);
    render(<CalendarDaySection {...props} />);
    await waitFor(() => expect(screen.getByRole('combobox', { name: branchLabel, exact: true })).toBeTruthy());
});

test.each(cases)('localizes the actual owner calendar date control in %s', async (locale, dictionary, _branchLabel, dateLabel) => {
    setLanguage(locale, dictionary);
    render(<CalendarDaySection {...props} />);
    await waitFor(() => expect(screen.getByLabelText(dateLabel, { exact: true })).toBeTruthy());
});

test.each(cases)('retains date and authored branch selection when switching to %s', async (locale, dictionary, branchLabel, dateLabel) => {
    setLanguage('ru', bookingsRu);
    const view = render(<CalendarDaySection {...props} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'branch-2' } });
    fireEvent.change(screen.getByLabelText('Дата календаря'), { target: { value: '2026-10-19' } });
    setLanguage(locale, dictionary);
    view.rerender(<CalendarDaySection {...props} />);
    await waitFor(() => {
        expect(screen.getByRole('combobox', { name: branchLabel, exact: true })).toHaveProperty('value', 'branch-2');
        expect(screen.getByLabelText(dateLabel, { exact: true })).toHaveProperty('value', '2026-10-19');
    });
    expect(screen.getByRole('option', { name: 'Филиал 2', exact: true })).toHaveProperty('selected', true);
});

const visit: DayRow = {
    id: '14c108f6-fixture', staff_id: 'staff-1', status: 'confirmed',
    start_at: '2026-10-19T09:00:00Z', end_at: '2026-10-19T10:00:00Z',
};
const calendarStaff = [{ id: 'staff-1', full_name: 'Authored staff', branch_id: 'branch-1' }];

test.each(cases)('a visit of a client without a name still says when and in which state in %s', async (locale, dictionary) => {
    setLanguage(locale, dictionary);
    mockCalendarRows = [visit];
    render(<CalendarDaySection {...props} staff={calendarStaff} />);
    const link = await screen.findByRole('link', { name: `15:00–16:00, ${dictionary['bookings.workspace.walkIn']}, ${dictionary['bookings.status.confirmed']}`, exact: true });
    expect(link.getAttribute('href')).toBe('/booking/14c108f6-fixture');
});

test.each(cases)('a visit names the client and the services in %s', async (locale, dictionary) => {
    setLanguage(locale, dictionary);
    const service = { name_ru: 'Авторская услуга', name_en: 'Authored service', name_ky: 'Автордук кызмат' };
    const second = { name_ru: 'Вторая', name_en: 'Second', name_ky: null };
    mockCalendarRows = [{ ...visit, client_name: 'Айгуль', booking_services: [{ duration_min: 30, service }, { duration_min: 30, service: second }] }];
    render(<CalendarDaySection {...props} staff={calendarStaff} />);
    const services = `${service[`name_${locale}`]} + ${second[`name_${locale}`] ?? second.name_ru}`;
    const link = await screen.findByRole('link', { name: new RegExp(`^15:00–16:00, Айгуль, ${services.replace('+', '\\+')}, `) });
    expect(link.textContent).toContain('Айгуль');
    expect(link.textContent).toContain(services);
});
