/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { walkInQueueRu } from '@/app/_components/i18n/dictionaries/walkInQueue.ru';
import { StaffQueueBlock } from '@/app/staff/components/StaffQueueBlock';
import { useStaffFinanceOn } from '@/app/staff/staffSelectionContext';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => {
        const texts = jest.requireActual('@/app/_components/i18n/dictionaries/walkInQueue.ru').walkInQueueRu as Record<string, string>;
        return { locale: 'ru', t: (key: string, fallback?: string) => texts[key] ?? fallback ?? key };
    },
}));
jest.mock('@/app/staff/staffSelectionContext', () => ({ useStaffFinanceOn: jest.fn() }));

const STAFF = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const service = { id: SERVICE, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30 };
const inMin = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const waiting = {
    id: 'e1', status: 'waiting', booking_id: 'b1', staff_id: STAFF, start_at: inMin(20), end_at: inMin(50), eta_start: inMin(20), position: 1,
    joined_at: inMin(-5), called_at: null, serving_at: null, services: [service], client_name: 'Бакыт', client_phone: null,
};
const board = (member: Record<string, unknown> = {}, mode = 'staff') => ({
    queue_day: '2026-12-24', settings: { mode, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: null, requires_shift: true, shifts: true },
    staff: [{
        staff_id: STAFF, name: 'Азамат', working_today: true, shift: 'open', accepts: true, entries: [waiting],
        bookings: [{ id: 'now', client_name: 'Айгуль', start_at: inMin(-10), end_at: inMin(20), status: 'confirmed' }], ...member,
    }],
});

let fetchMock: jest.Mock;
const reply = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: body }) });
const show = (data: unknown, command: Record<string, unknown> = {}) => {
    fetchMock = jest.fn((url: string, init?: RequestInit) => reply(url === '/api/staff/queue' && init?.method !== 'POST' ? data
        : { entry: { ...waiting, status: 'called' }, changed: true, moved: true, conflict: null, ...command }));
    global.fetch = fetchMock as unknown as typeof fetch;
    return render(<StaffQueueBlock staffId={STAFF} bizId="biz" services={[service]} />);
};

beforeEach(() => jest.mocked(useStaffFinanceOn).mockReturnValue(true));

test('the master calls the next one from the own card and has no «Убрать»; with «Финансы» on attendance is not theirs to mark', async () => {
    show(board());
    fireEvent.click(await screen.findByTestId('walk-in-call-next'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff/queue/call-next', expect.objectContaining({ body: JSON.stringify({ entry_id: 'e1' }) })));
    const headers = fetchMock.mock.calls.map(([, init]) => (init?.headers ?? {})['x-kezek-staff-id']);
    expect(new Set(headers)).toEqual(new Set([STAFF]));
    expect(screen.getByRole('button', { name: 'Не подошёл: Бакыт' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Убрать: Бакыт' })).toBeNull();
    expect(screen.getByTestId('walk-in-by-time').textContent).toContain('Сейчас по записи: Айгуль');
    expect(screen.queryByRole('button', { name: walkInQueueRu['queue.byTime.came'] })).toBeNull();
    expect(screen.queryByText(walkInQueueRu['queue.nextGone'])).toBeNull();
});

test('the reception was first: the master is told that nobody was called by this press', async () => {
    show(board(), { changed: false });
    fireEvent.click(await screen.findByTestId('walk-in-call-next'));
    expect(await screen.findByText(walkInQueueRu['queue.behind'])).toBeTruthy();
});

test('while «Финансы» are off the master says «Пришёл», never «Не пришёл»', async () => {
    jest.mocked(useStaffFinanceOn).mockReturnValue(false);
    show(board());
    fireEvent.click(await screen.findByRole('button', { name: walkInQueueRu['queue.byTime.came'] }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/bookings/now/mark-own-visit', expect.objectContaining({ method: 'POST', body: JSON.stringify({ attended: true }) })));
    expect(screen.queryByRole('button', { name: walkInQueueRu['queue.byTime.absent'] })).toBeNull();
});

test('a master who works by booking only has no block, unless somebody still waits: then nobody new is added', async () => {
    const { unmount } = show(board({ accepts: false, entries: [] }));
    await waitFor(() => expect(screen.queryByTestId('staff-queue')).toBeNull());
    unmount();
    show(board({ accepts: false }));
    expect(await screen.findByTestId('walk-in-staff')).toBeTruthy();
    expect(screen.queryByTestId('walk-in-add-open')).toBeNull();
});

test('adding: the own services and no choice of a master', async () => {
    show(board({ entries: [] }));
    fireEvent.click(await screen.findByTestId('walk-in-add-open'));
    expect(screen.queryByRole('combobox', { name: walkInQueueRu['queue.add.staff'] })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
    fireEvent.click(screen.getByTestId('walk-in-add-submit'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff/queue', expect.objectContaining({ method: 'POST' })));
    const [, init] = fetchMock.mock.calls.find(([url, request]) => url === '/api/staff/queue' && request?.method === 'POST')!;
    expect(JSON.parse(init.body)).toEqual({ service_ids: [SERVICE] });
});
