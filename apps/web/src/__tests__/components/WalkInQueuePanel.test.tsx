/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { walkInQueueEn } from '@/app/_components/i18n/dictionaries/walkInQueue.en';
import { walkInQueueKy } from '@/app/_components/i18n/dictionaries/walkInQueue.ky';
import { walkInQueueRu } from '@/app/_components/i18n/dictionaries/walkInQueue.ru';
import { useServiceStaffMap } from '@/app/dashboard/bookings/components/useServiceStaffMap';
import { QUEUE_POLL_MS } from '@/app/dashboard/bookings/components/useWalkInQueue';
import { WalkInQueuePanel } from '@/app/dashboard/bookings/components/WalkInQueuePanel';
import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/dashboard/bookings/components/useServiceStaffMap', () => ({ useServiceStaffMap: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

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
const board = (mode = 'staff', entries: unknown[] = [entry('e1', 'waiting')], member: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
    queue_day: '2026-12-04',
    settings: { mode, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true, ...settings },
    staff: [{ staff_id: STAFF, name: 'Азамат', working_today: true, shift: 'open', entries, ...member }],
});
/** An instant that many minutes from now, and how the salon's clock shows it. */
const inMin = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const hhmm = (iso: string) => new Date(Date.parse(iso) + 6 * 3_600_000).toISOString().slice(11, 16);
const byTime = (id: string, client_name: string | null, from: number, to: number, status = 'confirmed') => ({ id, client_name, start_at: inMin(from), end_at: inMin(to), status });

let fetchMock: jest.Mock;
/** The board of every read, and the answer of every command. */
function answers(boardNow: unknown, command: () => Promise<unknown> = () => ok({ entry: entry('e1', 'called'), changed: true, moved: true, conflict: null })) {
    fetchMock.mockImplementation((url: string) => (String(url).startsWith('/api/dashboard/queue?') ? ok(boardNow) : command()));
}
const sent = (url: string) => fetchMock.mock.calls.filter(([called]) => called === url).map(([, init]) => JSON.parse(init.body));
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

test('shows each master with who is next, the waiting clients and the expected time', async () => {
    renderPanel();
    expect(await screen.findByText('Азамат')).toBeTruthy();
    expect(screen.getByText('Бакыт')).toBeTruthy();
    expect(screen.getByText('Следующий: Бакыт')).toBeTruthy();
    expect(screen.getByText('Примерно в 14:40 · ждёт 7 мин')).toBeTruthy();
    expect(screen.getByText('Смена открыта · Ждут: 1')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(`/api/dashboard/queue?branch_id=${BRANCH}`, { cache: 'no-store' });
});

test('«Позвать следующего» and a ticket action call their endpoints, then reload', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать следующего' }));
    await waitFor(() => expect(sent(`/api/dashboard/queue/staff/${STAFF}/call-next`)).toEqual([{ entry_id: 'e1' }]));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Начать: Бакыт' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Начать: Бакыт' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/queue/e1/start', expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/dashboard/queue?')).length).toBeGreaterThanOrEqual(3));
});

test('«Убрать» asks why; «Оставить в очереди» changes nothing', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать: Бакыт' }));
    const question = () => screen.findByRole('dialog', { name: 'Почему убираете клиента из очереди?' });
    fireEvent.click(within(await question()).getByRole('button', { name: 'Оставить в очереди' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('/api/dashboard/queue/e1/remove')).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Убрать: Бакыт' }));
    const dialog = await question();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'booking.cancelReason.client_asked' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(sent('/api/dashboard/queue/e1/remove')).toEqual([{ reason_code: 'client_asked' }]));
});

test('one press ends the visit and calls the next one; while a called person is on the way there is no big button', async () => {
    answers(board('staff', [entry('e0', 'serving', { client_name: 'Айбек' }), entry('e1', 'waiting')]));
    const { unmount } = renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Готово, следующий' }));
    await waitFor(() => expect(sent(`/api/dashboard/queue/staff/${STAFF}/call-next`)).toEqual([{ entry_id: 'e1', finish_id: 'e0' }]));
    unmount();
    answers(board('staff', [entry('e0', 'called', { client_name: 'Айбек', called_at: inMin(-1) }), entry('e1', 'waiting')]));
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Начать: Айбек' })).toBeTruthy();
    expect(screen.queryByTestId('walk-in-call-next')).toBeNull();
    expect(screen.getByText('Позвали 1 мин назад')).toBeTruthy();
});

test('within the first minute there is no «0 мин»', async () => {
    answers(board('staff', [entry('e0', 'called', { client_name: 'Айбек', called_at: inMin(-0.2) }), entry('e1', 'waiting', { joined_at: inMin(-0.5) })]));
    renderPanel();
    expect(await screen.findByText('Позвали только что')).toBeTruthy();
    expect(screen.getByText('Примерно в 14:40 · ждёт меньше минуты')).toBeTruthy();
});

test('nobody was called: the screen says why instead of a silent reload', async () => {
    // The next one has left meanwhile: the visit is over, the chair is free.
    answers(board('staff', [entry('e0', 'serving', { client_name: 'Айбек' }), entry('e1', 'waiting')]), () => ok({ entry: entry('e0', 'done'), changed: true, moved: false, conflict: null }));
    const { unmount } = renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Готово, следующий' }));
    expect(await screen.findByText(walkInQueueRu['queue.nextGone'])).toBeTruthy();
    unmount();
    // Another screen was first, or this one was old.
    answers(board(), () => ok({ entry: entry('e1', 'called'), changed: false, moved: false, conflict: null }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать следующего' }));
    expect(await screen.findByText(walkInQueueRu['queue.behind'])).toBeTruthy();
    // The next command takes the line away.
    answers(board());
    await waitFor(() => expect((screen.getByRole('button', { name: 'Позвать следующего' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Позвать следующего' }));
    await waitFor(() => expect(screen.queryByText(walkInQueueRu['queue.behind'])).toBeNull());
});

test('whoever no longer fits today is said so and is not the next one', async () => {
    answers(board('staff', [entry('long', 'waiting', { client_name: 'Нурлан', fits_today: false }), entry('short', 'waiting', { client_name: 'Айбек' })]));
    renderPanel();
    expect(await screen.findByText('Следующий: Айбек')).toBeTruthy();
    expect(screen.getAllByTestId('walk-in-entry').map((ticket) => ticket.textContent?.includes('Сегодня может не успеть'))).toEqual([true, false]);
    fireEvent.click(screen.getByTestId('walk-in-call-next'));
    await waitFor(() => expect(sent(`/api/dashboard/queue/staff/${STAFF}/call-next`)).toEqual([{ entry_id: 'short' }]));
});

test('the bookings by time around the queue: who is on now, who is after them, how late the master is', async () => {
    const [now, next] = [byTime('now', 'Айгуль', -10, 20), byTime('next', null, 40, 70)];
    answers(board('staff', [entry('e1', 'waiting', { later_booking: { id: 'l', start_at: '2026-12-04T11:00:00Z', staff_name: 'Эрлан' } })], { bookings: [now, next], delay_min: 12 }));
    renderPanel();
    const current = await screen.findByTestId('walk-in-by-time');
    expect(current.textContent).toContain(`Сейчас по записи: Айгуль, ${hhmm(now.start_at)}–${hhmm(now.end_at)}`);
    expect(screen.getByTestId('walk-in-by-time-next').textContent).toBe(`Дальше по записи: клиент, ${hhmm(next.start_at)}–${hhmm(next.end_at)}`);
    expect(screen.getByText('Смена открыта · Ждут: 1 · Задержка 12 мин')).toBeTruthy();
    expect(screen.getByText('Есть запись на 17:00, мастер Эрлан')).toBeTruthy();
    fireEvent.click(within(current).getByRole('button', { name: 'Пришёл' }));
    await waitFor(() => expect(sent('/api/bookings/now/mark-attendance')).toEqual([{ attended: true }]));
});

test('a visit that runs into a booking by time goes on, and the desk is told (4.3)', async () => {
    answers(board(), () => ok({ entry: entry('e1', 'called'), changed: true, moved: true,
        conflict: { booking_id: 'x', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', client_name: 'Айгуль', kind: 'upcoming' } }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать: Бакыт' }));
    expect(await screen.findByText(/^Впереди запись: Айгуль, 15:00–15:30\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Не пришёл' })).toBeNull();
});

test('somebody is called over the time of a booking: did its client come? «Не пришёл» answers it; refused, the question stays', async () => {
    let attendance = () => reply(409, { ok: false, message: 'Уже отмечено' });
    fetchMock.mockImplementation((url: string) => (String(url).startsWith('/api/dashboard/queue?') ? ok(board())
        : url === '/api/bookings/x/mark-attendance' ? attendance()
            : ok({ entry: entry('e1', 'called'), changed: true, moved: true,
                conflict: { booking_id: 'x', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', client_name: 'Айгуль', kind: 'current' } })));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Позвать: Бакыт' }));
    const question = await screen.findByTestId('walk-in-by-time');
    expect(question.getAttribute('role')).toBe('alert');
    expect(question.textContent).toContain('Сейчас время записи: Айгуль, 15:00–15:30. Пришёл ли клиент?');
    const absent = () => within(screen.getByTestId('walk-in-by-time')).getByRole('button', { name: 'Не пришёл' }) as HTMLButtonElement;
    await waitFor(() => expect(absent().disabled).toBe(false));
    fireEvent.click(absent());
    expect(await screen.findByText('Уже отмечено')).toBeTruthy();
    attendance = () => ok({});
    await waitFor(() => expect(absent().disabled).toBe(false));
    fireEvent.click(absent());
    await waitFor(() => expect(screen.queryByTestId('walk-in-by-time')).toBeNull());
    expect(sent('/api/bookings/x/mark-attendance')).toEqual([{ attended: false }, { attended: false }]);
});

test('the booked client has come already: their time stays theirs, there is nothing to ask', async () => {
    answers(board(), () => ok({ entry: entry('e1', 'serving'), changed: true, moved: true,
        conflict: { booking_id: 'x', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', client_name: 'Айгуль', kind: 'current', status: 'paid' } }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Начать: Бакыт' }));
    const told = await screen.findByTestId('walk-in-by-time');
    expect(told.getAttribute('role')).toBe('alert');
    expect(told.textContent).toBe('Сейчас время записи: Айгуль, 15:00–15:30. Клиент уже пришёл, это время остаётся за ним.');
    expect(within(told).queryByRole('button')).toBeNull();
});

test('«Не подошёл» can be put back within its hour, and a visit past the working day is said so', async () => {
    const skipped = (id: string, client_name: string, minutes: number) => entry(id, 'skipped', { client_name, return_until: inMin(minutes) });
    const board1 = board('staff', [], { recent: [skipped('e8', 'Айбек', 25), skipped('e9', 'Нурлан', -1)] });
    answers(board1, () => ok({ entry: entry('e8', 'waiting'), changed: true, moved: true, conflict: null, over_hours: true }));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Вернуть в очередь: Айбек' }));
    expect(screen.getByText(`Можно вернуть до ${hhmm(board1.staff[0].recent[0].return_until)}`)).toBeTruthy();
    expect(screen.queryByText('Нурлан')).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/queue/e8/return', expect.objectContaining({ method: 'POST' })));
    expect(await screen.findByText(walkInQueueRu['queue.overHours'])).toBeTruthy();
});

test('whoever marked «Не подошёл» sees that the client says they are with the master', async () => {
    const said = entry('e8', 'skipped', { client_name: 'Айбек', return_until: inMin(25), here_at: inMin(-1) });
    answers(board('staff', [], { recent: [said, entry('e9', 'skipped', { client_name: 'Нурлан', return_until: inMin(25), here_at: null })] }), () => ok({}));
    renderPanel();
    expect((await screen.findAllByTestId('walk-in-here')).map((line) => line.textContent)).toEqual([`В ${hhmm(said.here_at)} клиент сообщил, что он у мастера`]);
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

test('a called client whom no message reaches: call them aloud, or by phone when there is a number', async () => {
    const calledNow = (extra: Record<string, unknown>) => answers(board('staff', [entry('e1', 'called', { called_at: inMin(-1), ...extra })]));
    calledNow({ gets_messages: false });
    const phone = renderPanel();
    expect((await screen.findByTestId('walk-in-call-aloud')).textContent).toBe(walkInQueueRu['queue.callAloudOrPhone']);
    phone.unmount();
    calledNow({ gets_messages: false, client_name: null, client_phone: null });
    const nobody = renderPanel();
    expect((await screen.findByTestId('walk-in-call-aloud')).textContent).toBe(walkInQueueRu['queue.callAloud']);
    nobody.unmount();
    // The message has gone out, or the server is older and does not say.
    for (const extra of [{ gets_messages: true }, {}]) {
        calledNow(extra);
        const told = renderPanel();
        expect(await screen.findByText('Бакыт')).toBeTruthy();
        expect(screen.queryByTestId('walk-in-call-aloud')).toBeNull();
        told.unmount();
    }
    answers(board('staff', [entry('e1', 'waiting', { gets_messages: false })]));
    renderPanel();
    expect(await screen.findByText('Бакыт')).toBeTruthy();
    expect(screen.queryByTestId('walk-in-call-aloud')).toBeNull();
});

test('the queue turned off: no adding, a link to the settings', async () => {
    fetchMock.mockImplementation(() => ok(board('off', [])));
    renderPanel();
    expect(await screen.findByText(walkInQueueRu['queue.off'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Добавить в очередь' })).toBeNull();
    expect(screen.queryByText('Азамат')).toBeNull();
});

test('turned off with people waiting: they are served to the end', async () => {
    fetchMock.mockImplementation(() => ok(board('off')));
    renderPanel();
    expect(await screen.findByText(walkInQueueRu['queue.offWithTickets'])).toBeTruthy();
    expect(screen.getByTestId('walk-in-call-next')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Добавить в очередь' })).toBeNull();
});

test('nobody takes the queue here today; without «Финансы» a master has no shift to speak of', async () => {
    fetchMock.mockImplementation(() => ok({ ...board(), staff: [] }));
    const { unmount } = renderPanel();
    expect(await screen.findByText(walkInQueueRu['queue.noStaff'])).toBeTruthy();
    unmount();
    fetchMock.mockImplementation(() => ok(board('staff', [], { shift: null }, { shifts: false })));
    renderPanel();
    expect(await screen.findByText('Ждут: 0')).toBeTruthy();
    expect(screen.getByText('В очереди никого')).toBeTruthy();
    expect(screen.queryByTestId('walk-in-call-next')).toBeNull();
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
    const submit = screen.getByTestId('walk-in-add-submit');
    fireEvent.click(submit);
    const told = await screen.findByText('Выберите хотя бы одну услугу.');
    // Between the last field and the button that was pressed: at the top of a long form the answer would be out of sight.
    expect(screen.getByRole('radiogroup').compareDocumentPosition(told) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(told.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/dashboard/queue' && init?.method === 'POST')).toBe(false);
});

describe('the services of the masters', () => {
    const OTHER = '55555555-5555-4555-8555-555555555555';
    const BEARD = '66666666-6666-4666-8666-666666666666';
    const ELSEWHERE = '77777777-7777-4777-8777-777777777777';
    const branches = [{ id: BRANCH, name: 'Центр' }];
    const services = [
        { ...service, branch_id: BRANCH },
        { ...service, id: BEARD, name_ru: 'Борода', branch_id: BRANCH },
        { ...service, id: 'nobody', name_ru: 'Укладка', branch_id: BRANCH },
        { ...service, id: 'beard-elsewhere', name_ru: 'Борода', branch_id: ELSEWHERE },
    ];
    const one = board('staff', []);
    const two = { ...one, staff: [...one.staff, { ...one.staff[0], staff_id: OTHER, name: 'Эрлан' }] };
    const offered = () => screen.queryAllByRole('checkbox').map((box) => box.closest('label')?.textContent);
    const choose = (staffId: string) => fireEvent.change(screen.getByTestId('walk-in-add-staff'), { target: { value: staffId } });

    test('«Любой мастер»: what somebody performs; a chosen one: their own, and nothing off the screen is sent', async () => {
        answers(two, () => ok({ entry: entry('e2', 'waiting'), replayed: false }));
        const performers = [{ id: STAFF, service_ids: [SERVICE] }, { id: OTHER, service_ids: [BEARD] }];
        render(<WalkInQueuePanel branches={branches} services={services} performers={performers} timezone="Asia/Bishkek" />);
        fireEvent.click(await screen.findByTestId('walk-in-add-open'));
        expect(offered()).toEqual(['Стрижка · 30 мин', 'Борода · 30 мин']);
        fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
        fireEvent.click(screen.getByRole('checkbox', { name: /Борода/ }));
        choose(STAFF);
        expect(offered()).toEqual(['Стрижка · 30 мин']);
        choose(OTHER);
        expect((screen.getByRole('checkbox', { name: /Борода/ }) as HTMLInputElement).checked).toBe(true);
        choose(STAFF);
        fireEvent.click(screen.getByTestId('walk-in-add-submit'));
        await waitFor(() => expect(sent('/api/dashboard/queue')).toEqual([{ branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE] }]));
    });

    test('a master the desk knows nothing about may perform anything: the server decides', async () => {
        answers(two);
        render(<WalkInQueuePanel branches={branches} services={services} performers={[{ id: STAFF, service_ids: [] }]} timezone="Asia/Bishkek" />);
        fireEvent.click(await screen.findByTestId('walk-in-add-open'));
        choose(OTHER);
        expect(offered()).toHaveLength(3);
        choose(STAFF);
        expect(offered()).toEqual([]);
        expect(screen.getByText(walkInQueueRu['queue.add.noServicesPerformed'])).toBeTruthy();
    });

    test('the cabinet reads it with the form: nothing by guess while it is read or could not be; a master sent here has the same services here', async () => {
        const retry = jest.fn();
        const read = (state: Partial<ReturnType<typeof useServiceStaffMap>>) =>
            jest.mocked(useServiceStaffMap).mockReturnValue({ serviceToStaffMap: null, loading: false, error: false, retry, ...state });
        const team = [{ id: STAFF, full_name: 'Азамат', branch_id: BRANCH }, { id: OTHER, full_name: 'Эрлан', branch_id: ELSEWHERE }];
        const panel = () => <WalkInQueuePanel branches={branches} services={services} team={team} timezone="Asia/Bishkek" />;
        answers(two);
        read({ loading: true });
        const { rerender } = render(panel());
        fireEvent.click(await screen.findByTestId('walk-in-add-open'));
        expect(screen.getByText(walkInQueueRu['queue.add.servicesLoading'])).toBeTruthy();
        read({ error: true });
        rerender(panel());
        expect(offered()).toEqual([]);
        fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
        expect(retry).toHaveBeenCalledTimes(1);
        read({ serviceToStaffMap: new Map([[SERVICE, new Set([STAFF])], ['beard-elsewhere', new Set([OTHER])]]) });
        rerender(panel());
        expect(offered()).toEqual(['Стрижка · 30 мин', 'Борода · 30 мин']);
        choose(STAFF);
        expect(offered()).toEqual(['Стрижка · 30 мин']);
    });

    test('nobody takes the queue today: that is said instead of a list of services', async () => {
        answers({ ...one, staff: [{ ...one.staff[0], working_today: false }] });
        renderPanel();
        fireEvent.click(await screen.findByTestId('walk-in-add-open'));
        expect(within(screen.getByTestId('walk-in-add-form')).getByText(walkInQueueRu['queue.noStaff'])).toBeTruthy();
    });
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
