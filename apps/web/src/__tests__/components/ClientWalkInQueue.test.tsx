/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { clientQueueEn } from '@/app/_components/i18n/dictionaries/clientQueue.en';
import { clientQueueKy } from '@/app/_components/i18n/dictionaries/clientQueue.ky';
import { clientQueueRu } from '@/app/_components/i18n/dictionaries/clientQueue.ru';
import { walkInQueueRu } from '@/app/_components/i18n/dictionaries/walkInQueue.ru';
import { QueueHint } from '@/app/b/[slug]/queue/QueueHint';
import { WalkInQueueBlock } from '@/app/b/[slug]/queue/WalkInQueueBlock';
import ActiveQueueCard from '@/app/cabinet/components/ActiveQueueCard';
import { MyQueueClient } from '@/app/cabinet/queue/MyQueueClient';
import { CLIENT_QUEUE_POLL_MS } from '@/lib/walkInQueue/clientQueueModel';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const BIZ = '11111111-1111-4111-8111-111111111111';
const BRANCH = '22222222-2222-4222-8222-222222222222';
const AZAMAT = '33333333-3333-4333-8333-333333333333';
const ERLAN = '44444444-4444-4444-8444-444444444444';
const CUT = '55555555-5555-4555-8555-555555555555';
const dictionary: Record<string, string> = { ...walkInQueueRu, ...clientQueueRu };

const reply = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data: unknown) => reply(200, { ok: true, data });
const availability = (over: Record<string, unknown> = {}) => ({ enabled: true, requires_shift: true, branches: [{ branch_id: BRANCH, open_staff: 1, needs_location: false }], ...over });
const option = (staff_id: string, over: Record<string, unknown> = {}) => ({ staff_id, available: true, reason: null, eta_start: '2026-12-04T08:40:00Z', position: 2, waiting_count: 1, ...over });
const preview = (options = [option(AZAMAT), option(ERLAN, { available: false, reason: 'shift_not_open', eta_start: null, position: null })]) => ({ ...options[0], options });
const ticket = (over: Record<string, unknown> = {}) => ({
    id: 'e1', status: 'waiting', close_reason: null, booking_id: 'b1', staff_id: AZAMAT, start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z',
    eta_start: '2026-12-04T08:40:00Z', position: 3, people_ahead: 2, joined_at: '2026-12-04T08:00:00Z', called_at: null, serving_at: null, closed_at: null,
    services: [{ id: CUT, name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut', duration_min: 30 }],
    business: { name: 'Барбершоп', slug: 'barber', tz: 'Asia/Bishkek' }, branch: { name: 'Центр', address: 'Ленина, 1' }, staff: { id: AZAMAT, name: 'Азамат' },
    ...over,
});

let fetchMock: jest.Mock;
let routes: Record<string, () => Promise<unknown>>;

function route(url: string) {
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    return key ? routes[key]() : reply(404, { ok: false });
}

function renderBlock(signedIn = true) {
    return render(
        <WalkInQueueBlock
            bizId={BIZ}
            slug="barber"
            timezone="Asia/Bishkek"
            branches={[{ id: BRANCH, name: 'Центр', address: 'Ленина, 1' }]}
            services={[{ id: CUT, name_ru: 'Стрижка', duration_min: 30, branch_id: BRANCH }]}
            staff={[{ id: AZAMAT, full_name: 'Азамат', branch_id: BRANCH }, { id: ERLAN, full_name: 'Эрлан', branch_id: BRANCH }]}
            signedIn={signedIn}
        />,
    );
}

beforeEach(() => {
    push.mockReset();
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
    routes = {
        '/api/queue/availability': () => ok(availability()),
        '/api/queue/preview': () => ok(preview()),
        '/api/queue/join': () => ok({ entry: ticket(), replayed: false }),
        '/api/queue/my': () => ok({ items: [ticket()] }),
        '/api/queue/e1/leave': () => ok({ entry: ticket({ status: 'left' }), changed: true, moved: true, conflict: null }),
    };
    fetchMock = jest.fn((url: string) => route(String(url)));
    global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => jest.useRealTimers());

describe('salon page block', () => {
    test.each([
        ['the queue is off', () => ok(availability({ enabled: false, branches: [] }))],
        ['nobody opened a shift', () => ok(availability({ branches: [{ branch_id: BRANCH, open_staff: 0, needs_location: false }] }))],
        ['the answer failed', () => reply(500, { ok: false })],
    ])('hidden when %s', async (_case, answer) => {
        routes['/api/queue/availability'] = answer;
        renderBlock();
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/queue/availability?biz_id=${BIZ}`, { cache: 'no-store' }));
        expect(screen.queryByTestId('walk-in-queue-block')).toBeNull();
    });

    test('without a shift rule the block shows even before a shift opens', async () => {
        routes['/api/queue/availability'] = () => ok(availability({ requires_shift: false, branches: [{ branch_id: BRANCH, open_staff: 0, needs_location: false }] }));
        renderBlock();
        expect(await screen.findByTestId('walk-in-queue-block')).toBeTruthy();
    });

    test('a signed-out visitor is sent to sign-in and back to the open form', async () => {
        renderBlock(false);
        const link = await screen.findByTestId('walk-in-queue-sign-in');
        expect(link.getAttribute('href')).toBe(`/auth/sign-in?redirect=${encodeURIComponent('/b/barber?queue=1')}`);
        expect(screen.getByText(clientQueueRu['queue.client.signIn'])).toBeTruthy();
    });
});

describe('join form', () => {
    async function openForm() {
        renderBlock();
        fireEvent.click(await screen.findByTestId('walk-in-queue-open'));
        fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
        await screen.findByText('Азамат');
    }

    test('one preview for the branch: each master with the time and people ahead or why not', async () => {
        await openForm();
        const previewCall = fetchMock.mock.calls.map(([url]) => String(url)).find((url) => url.startsWith('/api/queue/preview'));
        expect(previewCall).toBe(`/api/queue/preview?branch_id=${BRANCH}&any=1&service_id=${CUT}`);
        expect(screen.getAllByText('Примерно в 14:40 · перед вами 1 человек')).toHaveLength(2); // «Любой мастер» and Азамат
        expect(screen.getByText(clientQueueRu['queue.client.reason.shiftNotOpen'])).toBeTruthy();
        expect((screen.getByRole('radio', { name: /Эрлан/ }) as HTMLInputElement).disabled).toBe(true);
    });

    test('in English the names read in Latin letters, as on the rest of the page', async () => {
        const english: Record<string, string> = { ...dictionary, ...clientQueueEn };
        jest.mocked(useLanguage).mockReturnValue({ locale: 'en', t: (key: string, fallback?: string) => english[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
        renderBlock();
        fireEvent.click(await screen.findByTestId('walk-in-queue-open'));
        fireEvent.click(screen.getByRole('checkbox', { name: /Strizhka/ }));
        fireEvent.click(await screen.findByRole('radio', { name: /Azamat/ }));
        expect(screen.getByTestId('walk-in-queue-confirm').textContent).toContain('Azamat');
        expect(screen.getByTestId('walk-in-queue-form').textContent).not.toMatch(/Стрижка|Азамат|Эрлан/);
    });

    test('while the preview loads the form says so; when nobody works today it explains why', async () => {
        let answer: (value: unknown) => void = () => undefined;
        routes['/api/queue/preview'] = () => new Promise((resolve) => { answer = resolve; });
        renderBlock();
        fireEvent.click(await screen.findByTestId('walk-in-queue-open'));
        fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
        expect((await screen.findByTestId('walk-in-queue-preview-loading')).textContent).toBe(clientQueueRu['queue.client.previewLoading']);
        await act(async () => {
            answer({ ok: true, status: 200, json: async () => ({ ok: true, data: { staff_id: null, available: false, reason: 'no_staff_available', eta_start: null, position: null, waiting_count: null, options: [] } }) });
        });
        expect(await screen.findByText(clientQueueRu['queue.client.reason.noStaffAvailable'])).toBeTruthy();
        expect(screen.queryByTestId('walk-in-queue-preview-loading')).toBeNull();
    });

    test('joins with the confirmation line and one Idempotency-Key per form, then opens «Моя очередь»', async () => {
        routes['/api/queue/join'] = () => reply(503, { ok: false, error: 'service_unavailable', message: 'Повторите' });
        await openForm();
        fireEvent.click(screen.getByRole('radio', { name: /Азамат/ }));
        expect(screen.getByTestId('walk-in-queue-confirm').textContent)
            .toBe('Вы встанете в очередь к мастеру Азамат. Ожидаемое время — 14:40. Перед вами 1 человек.');
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        expect(await screen.findByText('Повторите')).toBeTruthy();
        routes['/api/queue/join'] = () => ok({ entry: ticket(), replayed: true });
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        await waitFor(() => expect(push).toHaveBeenCalledWith('/cabinet/queue'));
        const joins = fetchMock.mock.calls.filter(([url]) => url === '/api/queue/join');
        expect(joins).toHaveLength(2);
        expect(joins[0][1].headers['Idempotency-Key']).toBe(joins[1][1].headers['Idempotency-Key']);
        expect(JSON.parse(joins[1][1].body)).toEqual({ branch_id: BRANCH, staff_id: AZAMAT, service_ids: [CUT] });
    });

    test('a branch with a radius asks for the position and sends it; a refusal says to ask the administrator', async () => {
        routes['/api/queue/availability'] = () => ok(availability({ branches: [{ branch_id: BRANCH, open_staff: 1, needs_location: true }] }));
        routes['/api/queue/join'] = () => reply(403, { ok: false, error: 'walk_in_too_far', message: 'Далеко', details: { distance_m: 1200, radius_m: 500 } });
        const getCurrentPosition = jest.fn((success: PositionCallback) => success({ coords: { latitude: 40.51, longitude: 72.8, accuracy: 24.6 } } as GeolocationPosition));
        Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
        await openForm();
        expect(screen.getByText(clientQueueRu['queue.client.location.explain'])).toBeTruthy();
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        expect(await screen.findByText(/только рядом с филиалом: до него 1200 м, нужно не дальше 500 м\. Попросите администратора/)).toBeTruthy();
        const body = JSON.parse(fetchMock.mock.calls.find(([url]) => url === '/api/queue/join')[1].body);
        expect(body).toEqual({ branch_id: BRANCH, staff_id: null, service_ids: [CUT], lat: 40.51, lon: 72.8, accuracy_m: 25 });
    });

    test('a denied position never calls join', async () => {
        routes['/api/queue/availability'] = () => ok(availability({ branches: [{ branch_id: BRANCH, open_staff: 1, needs_location: true }] }));
        Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: (_ok: unknown, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError) }, configurable: true });
        await openForm();
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        expect(await screen.findByText(new RegExp(clientQueueRu['queue.client.location.denied'].slice(0, 30)))).toBeTruthy();
        expect(fetchMock.mock.calls.some(([url]) => url === '/api/queue/join')).toBe(false);
    });

    test('a refusal for everyone (already in a queue) is said in words and offers booking', async () => {
        routes['/api/queue/preview'] = () => ok({ staff_id: null, available: false, reason: 'already_queued', eta_start: null, position: null, waiting_count: null, options: [] });
        renderBlock();
        fireEvent.click(await screen.findByTestId('walk-in-queue-open'));
        fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
        expect(await screen.findByText(clientQueueRu['queue.client.reason.alreadyQueued'])).toBeTruthy();
        expect((screen.getByTestId('walk-in-queue-join') as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByRole('link', { name: clientQueueRu['queue.client.book'] }).getAttribute('href')).toBe(`/b/barber/booking?branch=${BRANCH}&service=${CUT}`);
    });

    test('bookings by time come before too: they are named apart from the people in the queue', async () => {
        routes['/api/queue/preview'] = () => ok(preview([option(AZAMAT, { booked_ahead: 2, delay_min: 12 })]));
        await openForm();
        expect(screen.getAllByText('Примерно в 14:40 · перед вами 1 человек · по записи: 2')).toHaveLength(2);
        expect(screen.getByTestId('walk-in-queue-confirm').textContent)
            .toBe('Вы встанете в очередь к первому свободному мастеру. Ожидаемое время — 14:40. Перед вами 1 человек. До вас ещё 2 записи на время.');
        expect(screen.getByText('Мастер задерживается на 12 мин, это уже учтено')).toBeTruthy();
    });

    test('the first exact time of today is offered with the same master and services; not when the master is free now', async () => {
        routes['/api/queue/preview'] = () => ok({
            ...preview([option(AZAMAT, { online_start: '2026-12-04T10:30:00Z' }), option(ERLAN, { online_start: '2026-12-04T09:10:00Z', position: 1, eta_start: '2026-12-04T08:00:00Z' })]),
            online_start: '2026-12-04T09:10:00Z',
        });
        await openForm();
        const line = () => screen.queryByTestId('walk-in-queue-exact-time');
        expect(line()?.textContent).toBe('Нужно точное время? Ближайшая запись сегодня в 15:10. Записаться на время');
        fireEvent.click(screen.getByRole('radio', { name: /Азамат/ }));
        expect(line()?.textContent).toContain('в 16:30');
        expect(screen.getByRole('link', { name: clientQueueRu['queue.client.book'] }).getAttribute('href')).toBe(`/b/barber/booking?branch=${BRANCH}&service=${CUT}&staff=${AZAMAT}`);
        fireEvent.click(screen.getByRole('radio', { name: /Эрлан/ }));
        expect(line()).toBeNull();
    });

    test('an own booking later today is named, so that nobody holds two places by mistake', async () => {
        routes['/api/queue/preview'] = () => ok({ ...preview(), own_booking: { id: 'b9', start_at: '2026-12-04T11:00:00Z', staff_name: 'Эрлан' } });
        await openForm();
        expect(screen.getByText('Сегодня в 17:00 у вас запись к мастеру Эрлан. Место в очереди её не отменяет.')).toBeTruthy();
    });

    test('a client without a number is asked for it at once, and the same form goes again with the number', async () => {
        routes['/api/queue/join'] = () => reply(400, { ok: false, error: 'client_phone_required', message: 'Укажите телефон' });
        await openForm();
        expect(screen.queryByTestId('walk-in-queue-phone')).toBeNull();
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        const phone = await screen.findByTestId('walk-in-queue-phone') as HTMLInputElement;
        const joins = () => fetchMock.mock.calls.filter(([url]) => url === '/api/queue/join');
        expect(joins()).toHaveLength(1);
        fireEvent.change(phone, { target: { value: '12' } });
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        expect(joins()).toHaveLength(1);
        routes['/api/queue/join'] = () => ok({ entry: ticket(), replayed: false });
        fireEvent.change(screen.getByTestId('walk-in-queue-phone'), { target: { value: '0700 111 222' } });
        fireEvent.click(screen.getByTestId('walk-in-queue-join'));
        await waitFor(() => expect(push).toHaveBeenCalledWith('/cabinet/queue'));
        expect(JSON.parse(joins()[1][1].body)).toEqual({ branch_id: BRANCH, staff_id: null, service_ids: [CUT], client_phone: '+996700111222' });
        expect(joins()[1][1].headers['Idempotency-Key']).toBe(joins()[0][1].headers['Idempotency-Key']);
    });
});

describe('«Моя очередь»', () => {
    test('the place, the time in the salon zone, the master and the branch; polls every 15 s while visible', async () => {
        jest.useFakeTimers();
        render(<MyQueueClient />);
        await act(async () => { await jest.advanceTimersByTimeAsync(1); });
        expect(screen.getByTestId('my-queue-headline').textContent).toBe('Перед вами 2 человека');
        expect(screen.getByText('Ожидаемое время — 14:40')).toBeTruthy();
        expect(screen.getByText('Азамат')).toBeTruthy();
        expect(screen.getByText('Ленина, 1')).toBeTruthy();
        const reads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/queue/my').length;
        expect(reads()).toBe(1);
        await act(async () => { await jest.advanceTimersByTimeAsync(CLIENT_QUEUE_POLL_MS); });
        expect(reads()).toBe(2);
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        await act(async () => { await jest.advanceTimersByTimeAsync(CLIENT_QUEUE_POLL_MS); });
        expect(reads()).toBe(2);
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });

    test('the wait is explained: who comes by time, how late the master is, and that today may not be enough', async () => {
        routes['/api/queue/my'] = () => ok({ items: [ticket({ position: 1, people_ahead: 0, booked_ahead: 1, delay_min: 15 })] });
        const { unmount } = render(<MyQueueClient />);
        expect((await screen.findByTestId('my-queue-headline')).textContent).toBe(clientQueueRu['queue.client.ticket.first']);
        expect(screen.getByText('До вас ещё 1 запись на время')).toBeTruthy();
        expect(screen.getByText('Мастер задерживается на 15 мин, это уже учтено')).toBeTruthy();
        expect(screen.queryByText(clientQueueRu['queue.client.ticket.notToday'])).toBeNull();
        unmount();
        routes['/api/queue/my'] = () => ok({ items: [ticket({ fits_today: false })] });
        render(<MyQueueClient />);
        expect(await screen.findByText(clientQueueRu['queue.client.ticket.notToday'])).toBeTruthy();
        expect(screen.queryByText(/Ожидаемое время/)).toBeNull();
    });

    test('says how the client will hear that it is their turn; whoever nothing reaches keeps the page open or connects Telegram', async () => {
        const open = async (extra: Record<string, unknown>) => {
            routes['/api/queue/my'] = () => ok({ items: [ticket(extra)] });
            const { unmount } = render(<MyQueueClient />);
            await screen.findByTestId('my-queue-headline');
            return unmount;
        };
        let close = await open({ told_by: 'app' });
        expect(screen.getByTestId('my-queue-told').textContent).toBe(clientQueueRu['queue.client.told.app']);
        close();
        close = await open({ told_by: 'telegram' });
        expect(screen.getByTestId('my-queue-told').textContent).toBe(clientQueueRu['queue.client.told.telegram']);
        close();
        close = await open({ told_by: 'none' });
        expect(screen.getByText(clientQueueRu['queue.client.told.none'])).toBeTruthy();
        expect(screen.getByTestId('my-queue-connect-telegram').getAttribute('href')).toBe('/cabinet/profile#telegram-connection');
        expect(screen.queryByTestId('my-queue-told')).toBeNull();
        close();
        // Called: they are reading it. A database without the field says nothing.
        for (const extra of [{ told_by: 'none', status: 'called' }, {}]) {
            close = await open(extra);
            expect(screen.queryByTestId('my-queue-connect-telegram')).toBeNull();
            expect(screen.queryByTestId('my-queue-told')).toBeNull();
            close();
        }
    });

    test('called reads «Мастер готов — подходите», and whoever cannot come still leaves; a closed ticket says why', async () => {
        routes['/api/queue/my'] = () => ok({ items: [ticket({ status: 'called' })] });
        const { unmount } = render(<MyQueueClient />);
        expect(await screen.findByText('Мастер готов — подходите')).toBeTruthy();
        expect(screen.getByTestId('my-queue-leave')).toBeTruthy();
        unmount();
        routes['/api/queue/my'] = () => ok({ items: [ticket({ status: 'expired', close_reason: 'shift_closed', closed_at: '2026-12-04T09:00:00Z' })] });
        render(<MyQueueClient />);
        expect(await screen.findByTestId('my-queue-closed')).toBeTruthy();
        expect(screen.getByText(clientQueueRu['queue.client.closed.shiftClosed'])).toBeTruthy();
        expect(screen.queryByTestId('my-queue-leave')).toBeNull();
    });

    test('«Я у мастера» against a place that was closed: said once, and the page says who knows it', async () => {
        const skipped = { status: 'skipped', close_reason: 'no_show', closed_at: '2026-12-04T09:00:00Z' };
        routes['/api/queue/my'] = () => ok({ items: [ticket({ ...skipped, here_until: '2026-12-04T10:00:00Z' })] });
        routes['/api/queue/e1/here'] = () => reply(500, { ok: false });
        render(<MyQueueClient entryId="e1" />);
        fireEvent.click(await screen.findByTestId('my-queue-here'));
        expect(await screen.findByText(clientQueueRu['queue.client.here.error'])).toBeTruthy();
        expect(screen.getByTestId('my-queue-here-text').textContent).toBe(clientQueueRu['queue.client.here.hint']);
        routes['/api/queue/e1/here'] = () => ok({ entry: ticket(skipped) });
        routes['/api/queue/my'] = () => ok({ items: [ticket({ ...skipped, here_at: '2026-12-04T09:10:00Z' })] });
        fireEvent.click(screen.getByTestId('my-queue-here'));
        expect(await screen.findByText(clientQueueRu['queue.client.here.done'])).toBeTruthy();
        expect(screen.queryByTestId('my-queue-here')).toBeNull();
        expect(screen.queryByText(clientQueueRu['queue.client.here.error'])).toBeNull();
        expect(fetchMock).toHaveBeenLastCalledWith('/api/queue/my', { cache: 'no-store' });
        expect(fetchMock.mock.calls.filter(([url]) => url === '/api/queue/e1/here')).toHaveLength(2);
    });

    test('nothing to answer: the hour has passed, or the client left', async () => {
        routes['/api/queue/my'] = () => ok({ items: [ticket({ status: 'skipped', closed_at: '2026-12-04T09:00:00Z' })] });
        render(<MyQueueClient />);
        expect(await screen.findByTestId('my-queue-closed')).toBeTruthy();
        expect([screen.queryByTestId('my-queue-here'), screen.queryByTestId('my-queue-here-text')]).toEqual([null, null]);
    });

    test('«Выйти из очереди» asks in the site dialog first, then leaves and reloads', async () => {
        const confirm = jest.spyOn(window, 'confirm');
        render(<MyQueueClient />);
        fireEvent.click(await screen.findByTestId('my-queue-leave'));
        expect(screen.getByText(clientQueueRu['queue.client.leave.message'])).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: walkInQueueRu['queue.add.cancel'] }));
        expect(fetchMock.mock.calls.some(([url]) => url === '/api/queue/e1/leave')).toBe(false);
        routes['/api/queue/my'] = () => ok({ items: [ticket({ status: 'left', closed_at: '2026-12-04T09:00:00Z' })] });
        fireEvent.click(screen.getByTestId('my-queue-leave'));
        fireEvent.click(screen.getByRole('button', { name: clientQueueRu['queue.client.leave.confirm'] }));
        expect((await screen.findByTestId('my-queue-closed')).textContent).toBe(clientQueueRu['queue.client.closed.clientLeft']);
        expect(fetchMock).toHaveBeenCalledWith('/api/queue/e1/leave', { method: 'POST' });
        expect(confirm).not.toHaveBeenCalled();
        confirm.mockRestore();
    });

    test('no ticket: an empty state that leads to the salons', async () => {
        routes['/api/queue/my'] = () => ok({ items: [] });
        render(<MyQueueClient />);
        expect(await screen.findByText(clientQueueRu['queue.client.ticket.emptyTitle'])).toBeTruthy();
    });

    test('the cabinet card shows only an active ticket and opens it', async () => {
        jest.useFakeTimers();
        const { unmount } = render(<ActiveQueueCard />);
        await act(async () => { await jest.advanceTimersByTimeAsync(1); });
        const card = screen.getByTestId('active-queue-card');
        expect(card.getAttribute('href')).toBe('/cabinet/queue?entry=e1');
        expect(card.textContent).toContain('Очередь');
        expect(card.textContent).toContain('Барбершоп · Азамат · Ожидаемое время — 14:40');
        unmount();
        routes['/api/queue/my'] = () => ok({ items: [ticket({ status: 'done', closed_at: '2026-12-04T09:00:00Z' })] });
        render(<ActiveQueueCard />);
        await act(async () => { await jest.advanceTimersByTimeAsync(1); });
        expect(screen.queryByTestId('active-queue-card')).toBeNull();
    });

    test('the card stands in for the visit the list has left to it, even while the ticket does not load', async () => {
        routes['/api/queue/my'] = () => reply(503, { ok: false });
        render(<ActiveQueueCard expected />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/queue/my', { cache: 'no-store' }));
        expect(screen.getByTestId('active-queue-card').getAttribute('href')).toBe('/cabinet/queue');
    });
});

describe('«Время» of a booking for today', () => {
    test('says that the branch also takes people without a booking, and only then', async () => {
        const { unmount } = render(<QueueHint bizId={BIZ} slug="barber" branchId={BRANCH} />);
        const hint = await screen.findByTestId('booking-queue-hint');
        expect(hint.textContent).toBe(`${clientQueueRu['queue.client.hint.today']} ${clientQueueRu['queue.client.join']}`);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/b/barber?queue=1#queue');
        unmount();
        render(<QueueHint bizId={BIZ} slug="barber" branchId={AZAMAT} />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByTestId('booking-queue-hint')).toBeNull();
    });
});

test('ky and en have every client queue text with the same placeholders', () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const other of [clientQueueKy, clientQueueEn] as Array<Record<string, string>>) {
        expect(Object.keys(other).sort()).toEqual(Object.keys(clientQueueRu).sort());
        for (const [key, text] of Object.entries(clientQueueRu as Record<string, string>)) expect(placeholders(other[key])).toBe(placeholders(text));
    }
});
