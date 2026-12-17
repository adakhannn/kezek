/** @jest-environment jsdom */
import { act, render, screen, waitFor, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import { refreshBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';

let mockLocale: 'ru' | 'ky' | 'en' = 'ru';
const mockDictionaries = { ru, ky, en } as unknown as Record<string, Record<string, string>>;
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: mockLocale, t: (key: string, fallback?: string) => mockDictionaries[mockLocale][key] ?? fallback ?? key }),
}));

const booking = {
    id: 'b1', start_at: '2026-12-21T05:00:00Z', end_at: '2026-12-21T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
    staff_id: 's1', branch_name: 'Центр', queue: false, can_move: true, services: [{ name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut' }],
};
const fetchMock = jest.fn();
const answer = (bookings: object[], total = bookings.length) => fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, bookings, total }) });

beforeEach(() => { jest.clearAllMocks(); mockLocale = 'ru'; global.fetch = fetchMock as never; });

test.each([['ru', 'Нужно решить (23)', 'Стрижка', 'Показаны первые 2 из 23.'], ['ky', 'Чечүү керек (23)', 'Чач кыркуу', '23 жазылуунун алгачкы 2 көрсөтүлдү.'],
    ['en', 'Needs a decision (23)', 'Haircut', 'Showing the first 2 of 23.']] as const)('%s: who, when, what, and the ways out', async (locale, title, service, more) => {
    mockLocale = locale;
    answer([booking, { ...booking, id: 'b2', queue: true, can_move: false }], 23);
    render(<BookingsToDecidePanel bizId="biz" timeZone="UTC" />);
    expect((await screen.findByRole('heading')).textContent).toBe(title);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/bookings/to-decide?biz_id=biz');
    const [visit, ticket] = screen.getAllByTestId('booking-to-decide');
    for (const text of ['11:00', 'Айгуль', service, 'Азиз']) expect(visit.textContent).toContain(text);
    expect(within(visit).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/booking/b1', '/booking/b1#move', '/booking/b1#cancel']);
    // A walk-in has no time to move: it is settled on the queue screen.
    expect(within(ticket).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/booking/b2']);
    expect(screen.getByText(more)).toBeTruthy();
});

test('nothing is drawn without such bookings; closing days on the page shows them at once', async () => {
    answer([]);
    const { container } = render(<BookingsToDecidePanel bizId="biz" staffId="s1" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/bookings/to-decide?biz_id=biz&staff_id=s1', expect.anything()));
    expect(container.innerHTML).toBe('');
    answer([{ ...booking, can_move: false }]);
    act(() => refreshBookingsToDecide());
    const visit = await screen.findByTestId('booking-to-decide');
    expect(visit.textContent).not.toContain('Азиз');
    expect(within(visit).queryByText('Перенести')).toBeNull();
    // A failed read keeps what is shown.
    fetchMock.mockRejectedValue(new Error('offline'));
    await act(async () => refreshBookingsToDecide());
    expect(screen.getByTestId('booking-to-decide')).toBeTruthy();
});
