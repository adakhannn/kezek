/** @jest-environment jsdom */
/** «Ресепшен» of the owner: who is with whom, the day of every master, the tablets and the people (docs/RECEPTION_DESK.md). */
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

import type { DeskDay, DeskDayMaster, DeskOverview } from '@shared-client/reception';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { holdDate } from '@/__tests__/helpers/heldDate';
import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { DeskSettings } from '@/app/dashboard/reception/DeskSettings';
import { ReceptionPageClient } from '@/app/dashboard/reception/ReceptionPageClient';

const mockRouter = { push: jest.fn(), refresh: jest.fn() };
const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
const fetchMock = jest.fn();
const reply = (body: object, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
const calls = () => fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body ? JSON.parse(init.body) : null]);

const view: DeskOverview = {
    enabled: true, branches: [{ id: 'b1', name: 'Центр', people: [
        { user_id: 'u1', name: 'Эля', automatic: true, last_open_at: null }, { user_id: 'u2', name: 'Айгуль', automatic: false, last_open_at: '2026-12-24T05:00:00Z' },
    ] }],
    devices: [{ id: 'd1', name: 'Планшет', branch_id: 'b1', connected_at: '2026-12-17T04:00:00Z', last_seen_at: '2026-12-17T04:00:00Z', expires_at: '2026-12-31T04:00:00Z', blocked: true, copied_at: null }],
    team: [{ user_id: 'u3', name: 'Бермет', branch_id: 'b1', owner: false }, { user_id: 'u4', name: 'Нурия', branch_id: 'b1', owner: false }, { user_id: 'own', name: 'Хозяйка', branch_id: null, owner: true }],
    without_account: 2, log: [], openings: [{ name: 'Айгуль', device_name: 'Планшет', opened_at: '2026-12-24T05:00:00Z', until: '2026-12-24T05:12:00Z' }],
};
const none = { served: 0, unmarked: 0, ahead: 0, waiting: 0, no_show: 0, left: 0, removed: 0, expired: 0, ways: { online: 0, phone: 0, tablet: 0, master: 0, team: 0 } };
const master = (over: Partial<DeskDayMaster>): DeskDayMaster => ({
    id: 's1', name: 'Азиз', shift: 'open', shift_opened_at: '2026-12-25T03:00:00Z', shift_closed_at: null, work: [{ start_at: '2026-12-25T03:00:00Z', end_at: '2026-12-25T12:00:00Z' }],
    visits: [], gaps: [], work_min: 180, free_min: 0, now: { state: 'free', since: '2026-12-25T05:20:00Z', until: null }, counts: none, ...over,
});
const today: DeskDay = {
    day: '2026-12-25', today: '2026-12-25', time_zone: 'Asia/Bishkek', at: '2026-12-25T06:00:00Z', shifts: true, queue: true, claims: [],
    staff: [
        master({
            visits: [{ start_at: '2026-12-25T03:00:00Z', end_at: '2026-12-25T04:00:00Z', queue: true }], gaps: [{ start_at: '2026-12-25T04:00:00Z', end_at: '2026-12-25T05:00:00Z' }],
            free_min: 100, counts: { ...none, served: 3, waiting: 1, no_show: 1, ways: { ...none.ways, tablet: 3, master: 1 } },
        }),
        master({ id: 's2', name: 'Эльмира', now: { state: 'queue', since: '2026-12-25T05:35:00Z', client_name: 'Айгуль' }, counts: { ...none, served: 1, ways: { ...none.ways, online: 1 } } }),
        master({ id: 's3', name: 'Бек', shift: null, shift_opened_at: null, work: [], work_min: 0, now: { state: 'off' } }),
    ],
};
const page = (over: Partial<Parameters<typeof ReceptionPageClient>[0]> = {}) => (
    <ReceptionPageClient bizId="biz" overview={view} timeZone="Asia/Bishkek" today="2026-12-25" first={{ branch: 'b1', wanted: null, day: today }} {...over} />
);

beforeAll(() => { AbortSignal.timeout ??= () => new AbortController().signal; });
beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    window.history.replaceState(null, '', '/dashboard/reception');
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
});
afterEach(() => { jest.useRealTimers(); });

describe('the day', () => {
    beforeEach(() => { jest.useFakeTimers({ now: Date.parse('2026-12-25T06:00:00Z') }); });
    const wait = async (ms: number) => { for (const step of [ms, 1, 1]) await act(async () => { await jest.advanceTimersByTimeAsync(step); }); };

    it('says who is with whom; whoever is not at work today comes last and has no card of the day', () => {
        render(page());
        expect(within(screen.getByTestId('reception-now')).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
            'АзизБез клиента 40 мин', 'ЭльмираС клиентом: Айгуль, 25 мин', 'БекСегодня не работает',
        ]);
        expect(screen.getAllByTestId('reception-master').map((card) => card.textContent)).toEqual([
            'АзизСмена с 09:0009:0012:00Приняты: 3 · ждут в очереди: 1 · не подошли: 1Откуда: через планшет 3, добавил мастер 1Без клиентов 1 ч 40 мин из 3 ч: 10:00–11:00',
            'ЭльмираСмена с 09:0009:0012:00Приняты: 1Откуда: запись онлайн 1Без клиентов 0 мин из 3 ч',
        ]);
        expect(screen.queryByTestId('reception-claims')).toBeNull();
    });

    it('the totals of the branch', () => {
        render(page());
        const totals = Array.from(screen.getByTestId('reception-masters').querySelectorAll('dl > div')).map((tile) => [tile.querySelector('dt')?.textContent, tile.querySelector('dd')?.textContent]);
        expect(totals).toEqual([['Приняты', '4'], ['Через планшет', '3'], ['Не подошли', '1'], ['Без клиентов', '1 ч 40 мин']]);
    });

    it('«Я у мастера» against a closed place comes first', () => {
        const claims: DeskDay['claims'] = [{ entry_id: 'e1', status: 'skipped', closed_at: '2026-12-25T05:20:00Z', said_at: '2026-12-25T05:31:00Z', staff_name: 'Азиз', tablet: true, called: false, client_name: 'Айгуль' }];
        render(page({ first: { branch: 'b1', wanted: null, day: { ...today, claims } } }));
        expect(screen.getByTestId('reception-claims').textContent).toContain('Айгуль · мастер АзизВ 11:20 отметили «Не подошёл», в 11:31 клиент сообщил, что он у мастера. Клиента не вызывали.');
        expect(screen.getByTestId('reception-claims').compareDocumentPosition(screen.getByTestId('reception-now'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('today is asked again every 30 seconds while the page is on the screen; without an answer the last one stays with its time', async () => {
        fetchMock.mockImplementation(() => reply({ ok: true, data: { ...today, at: '2026-12-25T06:00:30Z', staff: [master({ now: { state: 'called', since: '2026-12-25T06:00:00Z', client_name: null } })] } }));
        render(page());
        await wait(29_000);
        expect(fetchMock).not.toHaveBeenCalled();
        await wait(1_000);
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/dashboard/reception/day?branch_id=b1']);
        expect(screen.getByTestId('reception-now').textContent).toContain('Вызван клиент, 1 мин назад');
        fetchMock.mockImplementation(() => Promise.reject(new Error('offline')));
        await wait(30_000);
        expect(screen.getByText('Нет связи, данные на 12:00. Пробуем снова сами.')).toBeTruthy();
        expect(screen.getByTestId('reception-now').textContent).toContain('Азиз');
        fetchMock.mockClear();
        jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        await wait(60_000);
        expect(fetchMock).not.toHaveBeenCalled();
        jest.mocked(jest.spyOn(document, 'visibilityState', 'get')).mockRestore();
    });

    it('another day is read at once, stays in the address and is not asked again; what is not known is not shown as an empty day', async () => {
        const past: DeskDay = { ...today, day: '2026-12-24', staff: [master({ now: null, shift: 'closed', shift_opened_at: '2026-12-24T03:05:00Z', shift_closed_at: '2026-12-24T12:10:00Z' })] };
        fetchMock.mockImplementationOnce(() => reply({ ok: false }, 500)).mockImplementation(() => reply({ ok: true, data: past }));
        render(page());
        fireEvent.click(screen.getByRole('button', { name: t('administrator.prevDay') }));
        expect(within(screen.getByTestId('reception-day')).getByRole('status').textContent).toBe(t('reception.loading'));
        await wait(0);
        expect(window.location.search).toBe('?day=2026-12-24');
        expect(screen.getByText(t('receptionDay.failed'))).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: t('common.loadFailed.retry') }));
        await wait(0);
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(Array(2).fill('/api/dashboard/reception/day?branch_id=b1&day=2026-12-24'));
        expect(screen.getByTestId('reception-master').textContent).toContain('Смена 09:05–18:10');
        expect(screen.queryByTestId('reception-now')).toBeNull();
        await wait(120_000);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        fireEvent.click(screen.getByRole('button', { name: t('administrator.today') }));
        await wait(0);
        expect([window.location.search, fetchMock.mock.calls[2][0]]).toEqual(['', '/api/dashboard/reception/day?branch_id=b1']);
    });

    it('another branch is chosen where there are several', async () => {
        fetchMock.mockImplementation(() => reply({ ok: true, data: { ...today, staff: [] } }));
        render(page({ overview: { ...view, branches: [...view.branches, { id: 'b2', name: 'Юг', people: [] }] } }));
        fireEvent.change(screen.getByLabelText(t('administrator.branch')), { target: { value: 'b2' } });
        await wait(0);
        expect([window.location.search, fetchMock.mock.calls[0][0]]).toEqual(['?branch=b2', '/api/dashboard/reception/day?branch_id=b2']);
        expect(screen.getByText(t('receptionDay.nobodyToday'))).toBeTruthy();
    });

    it('says that the queue is off, and does not speak of shifts where there are none', () => {
        render(page({ first: { branch: 'b1', wanted: null, day: { ...today, queue: false, shifts: false, staff: [master({ shift: null, shift_opened_at: null })] } } }));
        expect(screen.getByText(t('receptionDay.queueOffAction')).getAttribute('href')).toBe('/dashboard/settings');
        expect(document.body.textContent).not.toMatch(/смена/i);
    });

    it('a master at work without an open shift is said so', () => {
        render(page({ first: { branch: 'b1', wanted: null, day: { ...today, staff: [master({ shift: null, shift_opened_at: null })] } } }));
        expect(screen.getByTestId('reception-now').textContent).toContain('Без клиента 40 мин · смена не открыта');
    });

    it('without a tablet the page begins with how to connect one', () => {
        const { rerender } = render(page({ overview: { ...view, devices: [] } }));
        const settingsFirst = () => Boolean(screen.getByTestId('reception-owner').compareDocumentPosition(screen.getByTestId('reception-day')) & Node.DOCUMENT_POSITION_FOLLOWING);
        expect(settingsFirst()).toBe(true);
        // The tablet has just been connected: nothing jumps under the owner's finger.
        rerender(page());
        expect(settingsFirst()).toBe(true);
    });
});

describe('the tablets and the people', () => {
    holdDate('2026-12-25T06:00:00Z');
    beforeEach(() => { fetchMock.mockImplementation((url: string) => reply({ ok: true, data: url.endsWith('preview') ? { created_at: '2026-12-17T04:00:00Z', expires_at: '2026-12-17T04:10:00Z' } : { changed: true } })); });

    it('the owner sees the code checked before the tablet is connected to a named branch', async () => {
        render(<DeskSettings bizId="biz" view={view} timeZone="Asia/Bishkek" />);
        fireEvent.click(screen.getByRole('button', { name: 'Подключить планшет' }));
        fireEvent.change(screen.getByLabelText(t('receptionOwner.code')), { target: { value: 'nn4p ye9a' } });
        fireEvent.change(screen.getByLabelText(t('receptionOwner.deviceName')), { target: { value: 'У входа' } });
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.check') }));
        expect(await screen.findByText(/Подключить его к филиалу «Центр»\?/)).toBeTruthy();
        expect(calls()).toEqual([['/api/dashboard/reception/pairing/preview', 'POST', { code: 'nn4p ye9a' }]]);
        // Another tab may have opened another business: the server is told which one this page is about.
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ headers: { 'x-kezek-biz-id': 'biz', 'content-type': 'application/json' } });
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.approve') }));
        await screen.findByText(t('receptionOwner.connected'));
        expect(calls()[1]).toEqual(['/api/dashboard/reception/pairing/approve', 'POST', { code: 'nn4p ye9a', branch_id: 'b1', name: 'У входа' }]);
    });

    it('adds all masters of the branch and removes only whom the owner added', async () => {
        render(<DeskSettings bizId="biz" view={view} timeZone="Asia/Bishkek" />);
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.addAll') }));
        await waitFor(() => expect(calls()).toEqual([['/api/dashboard/reception/people', 'PUT', { branch_id: 'b1', user_ids: ['u3', 'u4'], on: true }]]));
        // «Эля» is an administrator of the branch.
        const remove = () => screen.getByRole<HTMLButtonElement>('button', { name: t('receptionOwner.remove') });
        await waitFor(() => expect(remove().disabled).toBe(false));
        fireEvent.click(remove());
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('receptionOwner.remove') }));
        await waitFor(() => expect(calls()[1]).toEqual(['/api/dashboard/reception/people', 'PUT', { branch_id: 'b1', user_ids: ['u2'], on: false }]));
    });

    it('allows a closed tablet again, and tells who opened the work screen', async () => {
        render(<DeskSettings bizId="biz" view={view} timeZone="Asia/Bishkek" />);
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.unblock') }));
        await waitFor(() => expect(calls()).toEqual([['/api/dashboard/reception/devices/d1', 'PATCH', { action: 'unblock' }]]));
        expect(screen.getByText(t('receptionOwner.openings')).closest('details')?.textContent).toContain('Айгуль24 дек. • 11:00–11:12 · Планшет');
        expect(document.body.textContent).not.toMatch(/PIN|компьютер/i);
    });
});
