/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';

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

let queries: QueryClient;
const render = (ui: ReactElement) => {
    queries = new QueryClient();
    return renderBare(ui, { wrapper: ({ children }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider> });
};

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
    queries.setQueryData(['finance', 'current', 'today'], { today: {} });
    fireEvent.click(await screen.findByTestId('walk-in-call-next'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff/queue/call-next', expect.objectContaining({ body: JSON.stringify({ entry_id: 'e1' }) })));
    // The command may have put a line into the shift: «Смена» reads it again.
    await waitFor(() => expect(queries.getQueryState(['finance', 'current', 'today'])?.isInvalidated).toBe(true));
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

test('without the live queue there is only «Принять клиента»; whoever still waits is served, and nobody new is added', async () => {
    const { unmount } = show(board({ accepts: false, entries: [] }));
    await waitFor(() => expect((screen.getByTestId('take-client-open') as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Принять клиента');
    expect(screen.queryByTestId('walk-in-staff')).toBeNull();
    expect(screen.queryByText(walkInQueueRu['queue.empty'])).toBeNull();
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

describe('«Принять клиента»', () => {
    const begun = { ...waiting, id: 'e2', status: 'serving', client_id: null, client_name: null, serving_at: inMin(0) };
    const asks = {
        minutes: 30, waiting: { entry_id: 'e1', status: 'waiting', client_name: 'Бакыт', count: 1 },
        booking: { start_at: inMin(20), end_at: inMin(50), now: false, client_name: 'Айгуль' },
    };
    /** The board before and after, and what the server answers to «Принять клиента». */
    const open = (answers: unknown[], first = board({ accepts: false, entries: [] }, 'off')) => {
        let now: unknown = first;
        fetchMock = jest.fn((url: string) => {
            if (url.endsWith('/visit-link')) return reply({ url: 'https://kelchi.kg/v/key', expiresAt: inMin(60) });
            if (url.endsWith('/take')) {
                const answer = answers.shift() as { entry: unknown };
                if (answer.entry) now = board({ accepts: false, entries: [begun] }, 'off');
                return reply(answer);
            }
            return reply(now);
        });
        global.fetch = fetchMock as unknown as typeof fetch;
        render(<StaffQueueBlock staffId={STAFF} bizId="biz" services={[{ ...service, id: 'other', name_ru: 'Борода' }, service]} recentServiceIds={[SERVICE]} />);
    };
    const taken = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/take')).map(([, init]) => ({ body: JSON.parse(init.body), key: init.headers['Idempotency-Key'] }));
    const openForm = async () => {
        await waitFor(() => expect((screen.getByTestId('take-client-open') as HTMLButtonElement).disabled).toBe(false));
        fireEvent.click(screen.getByTestId('take-client-open'));
    };

    test('one service and the visit goes on: no name, no phone; the QR of the visit opens by itself', async () => {
        open([{ entry: begun, changed: true, moved: false, conflict: null }]);
        await openForm();
        const services = screen.getAllByRole('button', { name: /мин$/ });
        // What the master does most often comes first.
        expect(services.map((button) => button.textContent)).toEqual(['Стрижка · 30 мин', 'Борода · 30 мин']);
        fireEvent.click(screen.getByTestId('take-client-submit'));
        expect(await screen.findByText(walkInQueueRu['queue.add.needServices'])).toBeTruthy();
        fireEvent.click(services[0]);
        fireEvent.click(screen.getByTestId('take-client-submit'));
        expect(await screen.findByText(walkInQueueRu['queue.visitQr.hint'])).toBeTruthy();
        expect(taken()).toHaveLength(1);
        expect(taken()[0].body).toEqual({ service_ids: [SERVICE], client_name: null, client_phone: null });
        expect(fetchMock).toHaveBeenCalledWith('/api/staff/queue/e2/visit-link', expect.objectContaining({ method: 'POST' }));
        expect(screen.getByRole('button', { name: /^Готово/ })).toBeTruthy();
        expect(screen.queryByText(walkInQueueRu['queue.waiting'])).toBeNull();
    });

    test('somebody waits and a booking is near: the master reads it, and begins all the same with the same key', async () => {
        open([{ entry: null, asks }, { entry: begun, changed: true, moved: false, conflict: null }]);
        await openForm();
        fireEvent.click(screen.getAllByRole('button', { name: /мин$/ })[0]);
        fireEvent.click(screen.getByTestId('take-client-submit'));
        const question = await screen.findByTestId('take-client-asks');
        expect(question.textContent).toContain('Бакыт уже ждёт в очереди.');
        expect(question.textContent).toContain('запись: Айгуль. Этот визит займёт 30 мин.');
        expect(screen.getByTestId('take-client-call-first').textContent).toBe('Позвать: Бакыт');
        fireEvent.click(screen.getByTestId('take-client-anyway'));
        await waitFor(() => expect(taken()).toHaveLength(2));
        expect(taken()[1].body.confirmed).toBe(true);
        expect(taken()[1].key).toBe(taken()[0].key);
    });

    test('«Позвать» the first one instead', async () => {
        open([{ entry: null, asks }]);
        await openForm();
        fireEvent.click(screen.getAllByRole('button', { name: /мин$/ })[0]);
        fireEvent.click(screen.getByTestId('take-client-submit'));
        fireEvent.click(await screen.findByTestId('take-client-call-first'));
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff/queue/call-next', expect.objectContaining({ body: JSON.stringify({ entry_id: 'e1' }) })));
        expect(taken()).toHaveLength(1);
    });

    test('whoever is called already is begun, not called once more', async () => {
        open([{ entry: null, asks: { ...asks, waiting: { ...asks.waiting, status: 'called' } } }], board({ accepts: true, entries: [{ ...waiting, status: 'called', called_at: inMin(-1) }] }));
        await openForm();
        fireEvent.click(screen.getAllByRole('button', { name: /мин$/ })[0]);
        fireEvent.click(screen.getByTestId('take-client-submit'));
        const first = await screen.findByTestId('take-client-call-first');
        expect(first.textContent).toBe('Начать: Бакыт');
        fireEvent.click(first);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff/queue/e1/start', expect.objectContaining({ method: 'POST' })));
    });

    test('the shift is closed: the service will not get there, and there is nothing to open', async () => {
        open([], board({ accepts: false, shift: 'closed', entries: [begun] }, 'off'));
        expect(await screen.findByText(walkInQueueRu['queue.take.shiftClosed'])).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Открыть смену' })).toBeNull();
    });

    test('no shift: the service will not reach it by itself, and here is the way to open one', async () => {
        open([], board({ accepts: false, shift: null, entries: [begun] }, 'off'));
        expect(await screen.findByText(walkInQueueRu['queue.take.noShift'])).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Открыть смену' }).getAttribute('href')).toBe('/staff/finance');
    });
});
