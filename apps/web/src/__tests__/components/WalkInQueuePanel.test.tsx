/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { walkInQueueEn } from '@/app/_components/i18n/dictionaries/walkInQueue.en';
import { walkInQueueKy } from '@/app/_components/i18n/dictionaries/walkInQueue.ky';
import { walkInQueueRu } from '@/app/_components/i18n/dictionaries/walkInQueue.ru';
import { QUEUE_POLL_MS } from '@/app/dashboard/bookings/components/useWalkInQueue';
import { WalkInQueuePanel } from '@/app/dashboard/bookings/components/WalkInQueuePanel';
import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const BRANCH = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const BIZ = '44444444-4444-4444-8444-444444444444';
const service = { id: SERVICE, name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut', duration_min: 30 };
const entry = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id, status, booking_id: `b-${id}`, staff_id: STAFF, start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z',
    eta_start: '2026-12-04T08:40:00Z', position: 1, joined_at: new Date(Date.now() - 7.5 * 60_000).toISOString(),
    called_at: null, serving_at: null, services: [service], origin: 'reception', client_id: null,
    client_name: 'Бакыт', client_phone: '+996555112233', ...extra,
});
const board = (mode = 'staff', entries: unknown[] = [entry('e1', 'waiting')]) => ({
    queue_day: '2026-12-04',
    settings: { mode, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true },
    staff: [{ staff_id: STAFF, name: 'Азамат', working_today: true, shift: 'open', entries }],
});

let fetchMock: jest.Mock;
/** jsdom has no fetch Response: a minimal one. */
const reply = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data: unknown) => reply(200, { ok: true, data });

function setLocale(dictionary: Record<string, string>, locale = 'ru') {
    jest.mocked(useLanguage).mockReturnValue({
        locale, t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key,
    } as ReturnType<typeof useLanguage>);
}

function renderPanel() {
    return render(
        <DashboardBizProvider bizId={BIZ}>
            <WalkInQueuePanel branches={[{ id: BRANCH, name: 'Центр' }]} services={[{ ...service, branch_id: BRANCH }]} timezone="Asia/Bishkek" />
        </DashboardBizProvider>,
    );
}

beforeEach(() => {
    setLocale(walkInQueueRu);
    fetchMock = jest.fn((url: string) => (String(url).startsWith('/api/dashboard/queue?') ? ok(board()) : ok({ entry: entry('e1', 'called'), changed: true, moved: true, conflict: null, released: false })));
    global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => jest.useRealTimers());

test('shows each master with the waiting clients and the planned time', async () => {
    renderPanel();
    expect(await screen.findByText('Азамат')).toBeTruthy();
    expect(screen.getByText('Бакыт')).toBeTruthy();
    expect(screen.getByText(/По плану 14:40–15:10/)).toBeTruthy();
    expect(screen.getByText(/ждёт 7 мин/)).toBeTruthy();
    expect(screen.getByText(/Смена открыта · Ждут: 1/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(`/api/dashboard/queue?branch_id=${BRANCH}`, { cache: 'no-store' });
});

test('«Позвать следующего» and a ticket action call their endpoints, then reload', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать следующего' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/dashboard/queue/staff/${STAFF}/call-next`, expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Начать: Бакыт' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Начать: Бакыт' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/queue/e1/start', expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/dashboard/queue?')).length).toBeGreaterThanOrEqual(3));
});

test('the booking in the way is named when the call could not move the ticket (4.3)', async () => {
    fetchMock.mockImplementation((url: string) => (String(url).startsWith('/api/dashboard/queue?') ? ok(board())
        : ok({ entry: entry('e1', 'called'), changed: true, moved: false, released: false,
            conflict: { booking_id: 'x', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', client_name: 'Айгуль' } })));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать: Бакыт' }));
    expect(await screen.findByText(/В это время запись Айгуль \(15:00–15:30\)/)).toBeTruthy();
});

test('the queue client still in the chair is not to be marked «Не пришёл»', async () => {
    fetchMock.mockImplementation((url: string) => (String(url).startsWith('/api/dashboard/queue?') ? ok(board())
        : ok({ entry: entry('e1', 'called'), changed: true, moved: false, released: false,
            conflict: { booking_id: 'x', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', walk_in: true, client_name: null } })));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать: Бакыт' }));
    expect(await screen.findByText(/занимает клиент из очереди \(15:00–15:30\).*«Готово»/)).toBeTruthy();
    expect(screen.queryByText(/Не пришёл/)).toBeNull();
});

test('a server refusal is shown as its localized message', async () => {
    fetchMock.mockImplementation((url: string) => (String(url).startsWith('/api/dashboard/queue?') ? ok(board())
        : reply(409, { ok: false, error: 'walk_in_queue_empty', message: 'Очередь пуста' })));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать следующего' }));
    expect(await screen.findByText('Очередь пуста')).toBeTruthy();
});

test('a called client past the call timeout is asked about («Не подошёл?»)', async () => {
    fetchMock.mockImplementation(() => ok(board('staff', [entry('e1', 'called', { called_at: new Date(Date.now() - 6 * 60_000).toISOString() })])));
    renderPanel();
    expect(await screen.findByText('Не подошёл?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Не подошёл: Бакыт' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Позвать: Бакыт' })).toBeNull();
});

test('the queue turned off: no adding, a link to the settings', async () => {
    fetchMock.mockImplementation(() => ok(board('off', [])));
    renderPanel();
    expect(await screen.findByText(walkInQueueRu['queue.off'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Добавить в очередь' })).toBeNull();
});

test('polls every 15 seconds only while the tab is visible', async () => {
    jest.useFakeTimers();
    renderPanel();
    await act(async () => { await Promise.resolve(); });
    const polls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/dashboard/queue?')).length;
    const first = polls();
    await act(async () => { jest.advanceTimersByTime(QUEUE_POLL_MS); });
    expect(polls()).toBe(first + 1);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => { jest.advanceTimersByTime(QUEUE_POLL_MS * 2); });
    expect(polls()).toBe(first + 1);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

test('adding a found account sends the contact it was found by, with an Idempotency-Key', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).startsWith('/api/dashboard/queue?')) return ok(board());
        if (url === '/api/dashboard/clients/lookup') {
            return reply(200, { ok: true, items: [{ key: null, kind: 'account', name: 'Айбек', email: null, phone: '+996700111222', visits: 0, lastVisitAt: null, accountId: 'acc-1', isClient: false }] });
        }
        if (url === '/api/dashboard/queue' && init?.method === 'POST') return ok({ entry: entry('e2', 'waiting', { client_name: 'Айбек' }), replayed: false });
        return ok({});
    });
    renderPanel();
    fireEvent.click(await screen.findByTestId('walk-in-add-open'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Из базы' }));
    fireEvent.change(screen.getByLabelText('Имя, телефон или e-mail клиента'), { target: { value: '0700 111 222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
    fireEvent.click(await screen.findByRole('option', { name: /Айбек/ }));
    fireEvent.click(screen.getByTestId('walk-in-add-submit'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/queue', expect.objectContaining({ method: 'POST' })));
    const [, init] = fetchMock.mock.calls.find(([url, request]) => url === '/api/dashboard/queue' && request?.method === 'POST')!;
    expect(JSON.parse(init.body)).toEqual({ branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], client_id: 'acc-1', client_phone: '+996700111222' });
    expect(init.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Айбек в очереди к мастеру Азамат/)).toBeTruthy();
});

test('a guest found in the business\'s clients goes with its name and phone; the lookup gets the business', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).startsWith('/api/dashboard/queue?')) return ok(board());
        if (url === '/api/dashboard/clients/lookup') {
            return reply(200, { ok: true, items: [{ key: 'p:+996555000111', kind: 'guest', name: 'Гуля', email: null, phone: '+996555000111', visits: 2, lastVisitAt: null, accountId: null, isClient: true }] });
        }
        if (url === '/api/dashboard/queue' && init?.method === 'POST') return ok({ entry: entry('e3', 'waiting', { client_name: 'Гуля' }), replayed: false });
        return ok({});
    });
    renderPanel();
    fireEvent.click(await screen.findByTestId('walk-in-add-open'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Из базы' }));
    fireEvent.change(screen.getByLabelText('Имя, телефон или e-mail клиента'), { target: { value: 'Гуля' } });
    fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
    fireEvent.click(await screen.findByRole('option', { name: /Гуля/ }));
    fireEvent.click(screen.getByTestId('walk-in-add-submit'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/queue', expect.objectContaining({ method: 'POST' })));
    const lookupCall = fetchMock.mock.calls.find(([url]) => url === '/api/dashboard/clients/lookup')!;
    expect(JSON.parse(lookupCall[1].body)).toEqual({ bizId: BIZ, q: 'Гуля' });
    const [, init] = fetchMock.mock.calls.find(([url, request]) => url === '/api/dashboard/queue' && request?.method === 'POST')!;
    expect(JSON.parse(init.body)).toEqual({ branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], client_name: 'Гуля', client_phone: '+996555000111' });
});

test('adding without services is refused before any request', async () => {
    renderPanel();
    fireEvent.click(await screen.findByTestId('walk-in-add-open'));
    fireEvent.click(screen.getByTestId('walk-in-add-submit'));
    expect(await screen.findByText('Выберите хотя бы одну услугу.')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/dashboard/queue' && init?.method === 'POST')).toBe(false);
});

test.each([['ky', walkInQueueKy], ['en', walkInQueueEn]] as const)('is translated in %s', async (locale, dictionary) => {
    setLocale(dictionary, locale);
    renderPanel();
    expect(await screen.findByRole('button', { name: dictionary['queue.action.callNext'] })).toBeTruthy();
    expect(screen.queryByText('Позвать следующего')).toBeNull();
    expect(Object.keys(dictionary).sort()).toEqual(Object.keys(walkInQueueRu).sort());
});

test('the administrator works through their own routes, without the client card, «из базы» and the settings', async () => {
    const masked = entry('e1', 'waiting', { client_id: 'client', client_phone: undefined, client_phone_masked: '•••• 22 33' });
    fetchMock.mockImplementation((url: string) => (String(url).includes('?branch_id=') ? ok(board('staff', [masked])) : ok({ entry: masked, changed: true, moved: true, conflict: null, released: false })));
    const { container } = render(<WalkInQueuePanel desk branches={[{ id: BRANCH, name: 'Центр' }]} services={[{ ...service, branch_id: BRANCH }]} timezone="Asia/Bishkek" />);
    expect(await screen.findByText('•••• 22 33')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Позвать следующего' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/administrator/queue/staff/${STAFF}/call-next`, expect.objectContaining({ method: 'POST' })));
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/api/administrator/queue'))).toBe(true);
    expect(container.querySelector('a[href^="/dashboard"]')).toBeNull();
});
