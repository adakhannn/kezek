/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import ScheduleEditor from '@/components/scheduling/ScheduleEditor';

const BRANCH = '00000000-0000-0000-0000-000000000001';
const TODAY = '2026-12-05'; // a Saturday
const ENDPOINT = '/api/staff/staff/schedule';

type Day = { date: string; branch_id: string | null; tz: string; source: string; intervals: { start: string; end: string }[]; breaks: { start: string; end: string }[] };
const day = (date: string, extra: Partial<Day> = {}): Day => ({ date, branch_id: BRANCH, tz: 'Asia/Bishkek', source: 'unconfigured', intervals: [], breaks: [], ...extra });
const openAllWeek = Array.from({ length: 7 }, (_, dow) => ({ day_of_week: dow, intervals: [{ start: '09:00', end: '20:00' }], breaks: [] }));
const emptyDraftWeek = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [String(i + 1), { intervals: [], breaks: [] }]));

function mockApi({ days = [day('2026-12-04'), day(TODAY), day('2026-12-06')], branchRows = openAllWeek as unknown, branchFails = false,
    draft = { days: emptyDraftWeek, branchId: BRANCH, source: 'unconfigured', revision: 3 }, post = { ok: true, data: { ok: true } } as Record<string, unknown>, postStatus = 200 } = {}) {
    const fetchMock = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
        const reply = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
        if (init?.method === 'POST' && url === ENDPOINT) return reply(post, postStatus);
        if (url.startsWith('/api/branches/')) return branchFails ? reply({ ok: false }, 500) : reply({ ok: true, data: { schedule: branchRows } });
        if (url.includes('/time-off')) return reply({ ok: true, data: { items: [], today: TODAY } });
        if (url.includes('draftKind=week')) return reply({ ok: true, data: draft });
        if (url.startsWith(ENDPOINT)) return reply({ ok: true, data: { revision: 3, timezone: 'Asia/Bishkek', today: TODAY, days } });
        return reply({ ok: true });
    });
    global.fetch = fetchMock;
    return fetchMock;
}

const posts = (fetchMock: jest.Mock) => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body));

function renderEditor() {
    return render(<LanguageProvider><ScheduleEditor staffId="staff" homeBranchId={BRANCH} branches={[{ id: BRANCH, name: 'Филиал 1' }]} /></LanguageProvider>);
}

describe('owner schedule page', () => {
    const originalFetch = global.fetch;
    beforeEach(() => {
        document.cookie = 'kezek_lang=ru; path=/';
        localStorage.setItem('kezek_locale', 'ru');
    });
    afterEach(() => { global.fetch = originalFetch; });

    test('opening the page writes nothing and past days cannot be edited', async () => {
        const fetchMock = mockApi();
        renderEditor();
        await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ });
        expect(screen.getByText('График мастера не задан')).not.toBeNull();
        expect(screen.queryByRole('button', { name: /Изменить: пт, 4 декабря/ })).toBeNull();
        expect(screen.queryByText(/Asia\/Bishkek/)).toBeNull();
        await screen.findByLabelText('Понедельник: Рабочий день');
        expect(posts(fetchMock)).toEqual([]);
    });

    test('«сегодня работает 10–15»: click today, enter the hours, save once', async () => {
        const fetchMock = mockApi();
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByRole('radio', { name: 'Работает' })).toHaveProperty('checked', true);
        await within(dialog).findByText('Филиал работает: 09:00–20:00');
        fireEvent.change(within(dialog).getByLabelText(/: Начало$/), { target: { value: '10:00' } });
        fireEvent.change(within(dialog).getByLabelText(/: Окончание$/), { target: { value: '15:00' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('Часы на сб, 5 декабря сохранены.');
        expect(posts(fetchMock)).toEqual([{ kind: 'day', from: TODAY, branchId: BRANCH, expectedRevision: 3,
            days: { day: { intervals: [{ start: '10:00', end: '15:00' }], breaks: [] } } }]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('a branch closed that day is explained with a link to its hours, and nothing is sent', async () => {
        const fetchMock = mockApi({ branchRows: [{ day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }] });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        await within(dialog).findByText('Филиал в этот день закрыт — сначала откройте его часы.');
        expect(within(dialog).getByRole('link', { name: 'Настроить часы работы филиала' }).getAttribute('href')).toBe(`/dashboard/branches/${BRANCH}`);
        fireEvent.change(within(dialog).getByLabelText(/: Начало$/), { target: { value: '10:00' } });
        fireEvent.change(within(dialog).getByLabelText(/: Окончание$/), { target: { value: '15:00' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await within(dialog).findByText('Филиал в этот день закрыт — сначала откройте его часы.');
        expect(posts(fetchMock)).toEqual([]);
    });

    test('hours outside the branch hours are refused before sending', async () => {
        const fetchMock = mockApi();
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        await within(dialog).findByText('Филиал работает: 09:00–20:00');
        fireEvent.change(within(dialog).getByLabelText(/: Начало$/), { target: { value: '08:00' } });
        fireEvent.change(within(dialog).getByLabelText(/: Окончание$/), { target: { value: '15:00' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await within(dialog).findByText('Часы мастера должны быть внутри часов филиала: 09:00–20:00.');
        expect(posts(fetchMock)).toEqual([]);
    });

    test('a server refusal for branch hours is shown in plain words, never as a code', async () => {
        mockApi({ branchFails: true, postStatus: 400, post: { ok: false, error: 'SCHEDULE_OUTSIDE_BRANCH_HOURS', message: 'x' } });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/: Начало$/), { target: { value: '10:00' } });
        fireEvent.change(within(dialog).getByLabelText(/: Окончание$/), { target: { value: '15:00' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await within(dialog).findByText(/Часы мастера выходят за часы работы филиала/);
        expect(within(dialog).getByRole('link', { name: 'Настроить часы работы филиала' })).not.toBeNull();
        expect(within(dialog).queryByText(/SCHEDULE_/)).toBeNull();
    });

    test('«Не работает» on one date is an absence of that day, and a changed day goes back to the regular week', async () => {
        const fetchMock = mockApi({ days: [day(TODAY, { source: 'week', intervals: [{ start: '10:00', end: '19:00' }] }), day('2026-12-06', { source: 'day' })] });
        const schedule = fetchMock.getMockImplementation()!;
        const absences: object[] = [];
        fetchMock.mockImplementation((url: string, init?: RequestInit) => {
            if (init?.method !== 'POST' || !url.endsWith('/time-off')) return schedule(url, init);
            absences.push(JSON.parse(String(init.body)));
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: { openBookings: 0 } }) });
        });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        let dialog = await screen.findByRole('dialog');
        expect(within(dialog).queryByRole('radio', { name: 'Вернуть обычный график' })).toBeNull();
        expect(within(dialog).queryByRole('radio', { name: 'Выходной' })).toBeNull();
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Не работает' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('сб, 5 декабря — не работает.');
        expect(absences).toEqual([{ from: TODAY, to: TODAY }]);

        fireEvent.click(screen.getByRole('button', { name: /Изменить: вс, 6 декабря/ }));
        dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Вернуть обычный график' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('вс, 6 декабря — снова обычный график.');
        expect(posts(fetchMock).filter((body) => 'action' in body || 'kind' in body)).toEqual([{ action: 'reset-day', from: '2026-12-06', expectedRevision: 3 }]);
    });

    test('«Не работает» for a period with a comment is one absence', async () => {
        const fetchMock = mockApi({ days: [day(TODAY, { source: 'week', intervals: [{ start: '10:00', end: '19:00' }] })] });
        const schedule = fetchMock.getMockImplementation()!;
        const absences: object[] = [];
        fetchMock.mockImplementation((url: string, init?: RequestInit) => {
            if (init?.method !== 'POST' || !url.endsWith('/time-off')) return schedule(url, init);
            absences.push(JSON.parse(String(init.body)));
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) });
        });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Не работает' }));
        fireEvent.change(within(dialog).getByLabelText('По дату включительно'), { target: { value: '2026-12-07' } });
        fireEvent.change(within(dialog).getByLabelText('Причина (необязательно)'), { target: { value: ' Отпуск ' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('Не работает с 5 декабря по 7 декабря.');
        expect(absences).toEqual([{ from: TODAY, to: '2026-12-07', reason: 'Отпуск' }]);
    });

    test('«Не работает» over bookings lists them; the days can be closed at once and decided later, the rule of the picks is asked about once', async () => {
        const fetchMock = mockApi();
        const schedule = fetchMock.getMockImplementation()!;
        const absences: object[] = [];
        fetchMock.mockImplementation((url: string, init?: RequestInit) => {
            if (init?.method !== 'POST' || !url.endsWith('/time-off')) return schedule(url, init);
            absences.push(JSON.parse(String(init.body)));
            const answers = [
                { ok: false, status: 409, json: async () => ({ ok: false, error: 'conflict', message: 'm', details: [{ id: 'b1', start_at: '2026-12-05T06:00:00Z' }] }) },
                { ok: false, status: 409, json: async () => ({ ok: false, error: 'day_off_occupied', message: 'Дни уже заняты.' }) },
                { ok: true, status: 200, json: async () => ({ ok: true, data: { openBookings: 1 } }) },
            ];
            return Promise.resolve(answers[absences.length - 1]);
        });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Не работает' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await within(dialog).findByText(/На эти даты есть записи клиентов/);
        expect(within(dialog).getByText(/5 дек\. • 12:00/)).not.toBeNull();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть и решить позже' }));
        await within(dialog).findByText('Дни уже заняты.');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Назначить сверх правила' }));
        await screen.findByText(/Осталось решить по записям: 1\./);
        expect(absences).toEqual([{ from: TODAY, to: TODAY }, { from: TODAY, to: TODAY, closeWithBookings: true }, { from: TODAY, to: TODAY, closeWithBookings: true, confirmOverRule: true }]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('a day the master is taken off shows the absence: before it starts it is undone whole', async () => {
        const fetchMock = mockApi({ days: [day(TODAY, { source: 'week', intervals: [{ start: '10:00', end: '19:00' }] }), day('2026-12-06', { source: 'absence', time_off_kind: 'absence' } as Partial<Day>)] });
        const schedule = fetchMock.getMockImplementation()!;
        const patches: object[] = [];
        fetchMock.mockImplementation((url: string, init?: RequestInit) => {
            if (!url.endsWith('/time-off')) return schedule(url, init);
            if (init?.method === 'PATCH') {
                patches.push(JSON.parse(String(init.body)));
                return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) });
            }
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: { today: TODAY, items: [
                { id: 't1', date_from: '2026-12-06', date_to: '2026-12-08', reason: 'Больничный', kind: 'absence', cancelled_at: null, created_at: '' },
            ] } }) });
        });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: вс, 6 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        await within(dialog).findByText('Не работает с 6 декабря по 8 декабря');
        expect(within(dialog).getByText('Больничный')).not.toBeNull();
        expect(within(dialog).queryByRole('radio')).toBeNull();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Вернуть обычный график' }));
        await screen.findByText('Отсутствие отменено. История сохранена.');
        expect(patches).toEqual([{ id: 't1' }]);
        expect(posts(fetchMock)).toEqual([]);
    });

    test('an absence that has begun is ended today after one more press', async () => {
        const fetchMock = mockApi({ days: [day(TODAY, { source: 'absence', time_off_kind: 'absence' } as Partial<Day>)] });
        const schedule = fetchMock.getMockImplementation()!;
        const patches: object[] = [];
        fetchMock.mockImplementation((url: string, init?: RequestInit) => {
            if (!url.endsWith('/time-off')) return schedule(url, init);
            if (init?.method === 'PATCH') {
                patches.push(JSON.parse(String(init.body)));
                return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: {} }) });
            }
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: { today: TODAY, items: [
                { id: 't2', date_from: '2026-12-01', date_to: '2026-12-25', reason: null, kind: 'absence', cancelled_at: null, created_at: '' },
            ] } }) });
        });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(await within(dialog).findByRole('button', { name: 'Выйти раньше' }));
        expect(patches).toEqual([]);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Да, выходит сегодня' }));
        await screen.findByText('Мастер работает с сегодняшнего дня. Запись открыта.');
        expect(patches).toEqual([{ id: 't2', endEarly: true }]);
    });

    test('shorter hours over bookings are not a closed day: nothing to decide later', async () => {
        mockApi({ postStatus: 409, post: { ok: false, error: 'conflict', message: 'm', details: [{ id: 'b1', start_at: '2026-12-05T06:00:00Z' }] } });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        await within(dialog).findByText('Филиал работает: 09:00–20:00');
        fireEvent.change(within(dialog).getByLabelText(/: Начало$/), { target: { value: '14:00' } });
        fireEvent.change(within(dialog).getByLabelText(/: Окончание$/), { target: { value: '15:00' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await within(dialog).findByText(/На это время есть записи клиентов/);
        expect(within(dialog).queryByRole('button', { name: 'Закрыть и решить позже' })).toBeNull();
    });

    describe('a master without a schedule', () => {
        const unset = [day(TODAY), day('2026-12-06')];

        test('the hours of the branch are offered and saved with one tap; two weeks of empty days fold', async () => {
            const fetchMock = mockApi({ days: unset });
            renderEditor();
            const banner = (await screen.findByText('Часы филиала: Пн–Вс 09:00–20:00')).closest('[role="status"]') as HTMLElement;
            expect(screen.getByText('Ближайшие дни').closest('details')?.open).toBe(false);
            expect(screen.queryByText('График мастера не задан')).toBeNull();
            expect(screen.queryByText('Есть несохранённые изменения')).toBeNull();
            expect(posts(fetchMock)).toEqual([]);

            fireEvent.click(within(banner).getByRole('button', { name: 'Сохранить график' }));
            await screen.findByText('Обычный график сохранён.');
            const hours = { intervals: [{ start: '09:00', end: '20:00' }], breaks: [] };
            expect(posts(fetchMock)).toEqual([{ kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 3,
                days: { 1: hours, 2: hours, 3: hours, 4: hours, 5: hours, 6: hours, 7: hours } }]);
        });

        test('changed hours are the owner’s own: they can be saved or dropped', async () => {
            const fetchMock = mockApi({ days: unset });
            renderEditor();
            await screen.findByText(/^Часы филиала: /);
            fireEvent.click(screen.getByLabelText('Воскресенье: Рабочий день'));
            expect(screen.queryByText(/^Часы филиала: /)).toBeNull();
            expect(screen.getByText('Есть несохранённые изменения')).not.toBeNull();
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            await screen.findByText('Обычный график сохранён.');
            expect(posts(fetchMock)[0].days[7]).toEqual({ intervals: [], breaks: [] });
        });

        test('without the hours of the branch the week is ticked by hand', async () => {
            mockApi({ days: unset, branchFails: true });
            renderEditor();
            await screen.findByText('График не задан: отметьте рабочие дни и укажите часы.');
            expect((screen.getByLabelText('Понедельник: Рабочий день') as HTMLInputElement).checked).toBe(false);
        });

        test('a schedule planned for later is not talked over', async () => {
            const planned = { from: '2027-02-01', branchId: BRANCH, days: { ...emptyDraftWeek, 1: { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] } } };
            mockApi({ days: unset, draft: { days: emptyDraftWeek, branchId: BRANCH, source: 'unconfigured', revision: 3, planned: [planned] } as never });
            renderEditor();
            await screen.findByTestId('planned-week-2027-02-01');
            expect(screen.queryByText(/^Часы филиала: /)).toBeNull();
        });
    });

    test('regular week: tick Monday, copy it to the weekdays, confirm once', async () => {
        const fetchMock = mockApi({ draft: { days: emptyDraftWeek, branchId: BRANCH, source: 'week', revision: 3 } });
        renderEditor();
        fireEvent.click(await screen.findByLabelText('Понедельник: Рабочий день'));
        fireEvent.change(screen.getByLabelText('Понедельник: Начало'), { target: { value: '10:00' } });
        fireEvent.change(screen.getByLabelText('Понедельник: Окончание'), { target: { value: '19:00' } });
        fireEvent.click(screen.getAllByRole('button', { name: 'Скопировать на другие дни' })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'Будни' }));
        fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
        expect((screen.getByLabelText('Пятница: Начало') as HTMLInputElement).value).toBe('10:00');
        expect((screen.getByLabelText('Суббота: Рабочий день') as HTMLInputElement).checked).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
        const confirm = await screen.findByRole('dialog');
        expect(posts(fetchMock)).toEqual([]);
        fireEvent.click(within(confirm).getByRole('button', { name: 'Сохранить график' }));
        await screen.findByText('Обычный график сохранён.');
        const hours = { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };
        const off = { intervals: [], breaks: [] };
        expect(posts(fetchMock)).toEqual([{ kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 3,
            days: { 1: hours, 2: hours, 3: hours, 4: hours, 5: hours, 6: off, 7: off } }]);
    });

    test('the first working day ticked by hand opens with the hours of the branch on that day, the next one with the hours of the first', async () => {
        const branchRows = openAllWeek.map(row => (row.day_of_week === 0 ? { ...row, intervals: [{ start: '11:00', end: '17:00' }] } : row));
        mockApi({ branchRows, draft: { days: emptyDraftWeek, branchId: BRANCH, source: 'week', revision: 3 } });
        renderEditor();
        const hours = (name: string) => ['Начало', 'Окончание'].map(part => (screen.getByLabelText(`${name}: ${part}`) as HTMLInputElement).value);
        await screen.findByText('Филиал: 11:00–17:00');
        fireEvent.click(screen.getByLabelText('Воскресенье: Рабочий день'));
        expect(hours('Воскресенье')).toEqual(['11:00', '17:00']);
        fireEvent.change(screen.getByLabelText('Воскресенье: Окончание'), { target: { value: '16:00' } });
        fireEvent.click(screen.getByLabelText('Понедельник: Рабочий день'));
        expect(hours('Понедельник')).toEqual(['11:00', '16:00']);
    });

    describe('a week that takes working days away (B-013)', () => {
        const hours = { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };
        const off = { intervals: [], breaks: [] };
        const working = { days: { ...emptyDraftWeek, 1: hours, 2: hours }, branchId: BRANCH, source: 'week', revision: 3 };

        test('names the days that become days off, and cancelling saves nothing', async () => {
            const fetchMock = mockApi({ draft: working });
            renderEditor();
            fireEvent.click(await screen.findByLabelText('Вторник: Рабочий день'));
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            const confirm = await screen.findByRole('dialog', { name: 'Убрать рабочие дни?' });
            expect(within(confirm).getByText('Станут выходными: Вторник. Клиенты не смогут записаться на эти дни.')).not.toBeNull();
            fireEvent.click(within(confirm).getByRole('button', { name: 'Отмена' }));
            expect(posts(fetchMock)).toEqual([]);
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Сохранить график' }));
            await waitFor(() => expect(posts(fetchMock)).toEqual([expect.objectContaining({ kind: 'week', days: { 1: hours, 2: off, 3: off, 4: off, 5: off, 6: off, 7: off } })]));
        });

        test('a week with no working days is asked about separately', async () => {
            mockApi({ draft: working });
            renderEditor();
            fireEvent.click(await screen.findByLabelText('Понедельник: Рабочий день'));
            fireEvent.click(screen.getByLabelText('Вторник: Рабочий день'));
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            const confirm = await screen.findByRole('dialog', { name: 'Сохранить график без рабочих дней?' });
            expect(within(confirm).getByText(/Станут выходными: Понедельник, Вторник\./)).not.toBeNull();
        });

        test('a week that was not read whole cannot be saved, only read again', async () => {
            const draft = { ...working, days: { 6: hours } as never };
            mockApi({ draft });
            renderEditor();
            await screen.findByText(/Не удалось загрузить обычный график\. Сохранить изменения можно будет/);
            expect(screen.queryByRole('button', { name: 'Сохранить график' })).toBeNull();
            draft.days = working.days as never;
            fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
            expect((await screen.findByLabelText('Понедельник: Рабочий день') as HTMLInputElement).checked).toBe(true);
        });
    });

    describe('a schedule saved for a later date', () => {
        const hours = { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };
        const off = { intervals: [], breaks: [] };
        const weekdays = { 1: hours, 2: hours, 3: hours, 4: hours, 5: hours, 6: off, 7: off };
        const draft = (planned: unknown[]) => ({ days: weekdays, branchId: BRANCH, source: 'week', revision: 3, planned }) as never;
        const february = { from: '2027-02-01', branchId: BRANCH, days: { ...weekdays, 1: off } };

        test('is shown beside the current one right after saving', async () => {
            const fetchMock = mockApi({ draft: draft([]) });
            renderEditor();
            fireEvent.click(await screen.findByLabelText('Понедельник: Рабочий день'));
            fireEvent.change(screen.getByLabelText('Начинает действовать с'), { target: { value: '2027-02-01' } });
            // The week is not reset by the new date: the edit is kept.
            expect((screen.getByLabelText('Понедельник: Рабочий день') as HTMLInputElement).checked).toBe(false);
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            const confirm = await screen.findByRole('dialog');
            const before = fetchMock.getMockImplementation()!;
            fetchMock.mockImplementation((url: string, init?: RequestInit) => url.includes('draftKind=week')
                ? Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: draft([february]) }) }) : before(url, init));
            fireEvent.click(within(confirm).getByRole('button', { name: 'Сохранить график' }));
            await screen.findByText('График сохранён. Он начнёт действовать с 1 февраля 2027.');
            const planned = await screen.findByTestId('planned-week-2027-02-01');
            expect(within(planned).getByText('С 1 февраля 2027: другой график')).not.toBeNull();
            expect(within(planned).getByText('Пн выходной · Вт–Пт 10:00–19:00 · Сб–Вс выходной')).not.toBeNull();
            // The form is back on the week in force today.
            expect((screen.getByLabelText('Понедельник: Рабочий день') as HTMLInputElement).checked).toBe(true);
            expect(screen.getByLabelText('Начинает действовать с')).toHaveProperty('value', TODAY);
        });

        test('can be opened and changed; its start date goes with it', async () => {
            const fetchMock = mockApi({ draft: draft([february]) });
            renderEditor();
            fireEvent.click(within(await screen.findByTestId('planned-week-2027-02-01')).getByRole('button', { name: 'Открыть' }));
            expect((screen.getByLabelText('Понедельник: Рабочий день') as HTMLInputElement).checked).toBe(false);
            fireEvent.click(screen.getByLabelText('Суббота: Рабочий день'));
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Сохранить график' }));
            await waitFor(() => expect(posts(fetchMock)).toEqual([expect.objectContaining({ from: '2027-02-01', days: { ...weekdays, 1: off, 6: hours } })]));
        });

        test('an edit it will override says until when it works', async () => {
            mockApi({ draft: draft([february]) });
            renderEditor();
            await screen.findByTestId('planned-week-2027-02-01');
            expect(screen.queryByText(/он уже запланирован/)).toBeNull();
            fireEvent.click(screen.getByLabelText('Суббота: Рабочий день'));
            expect(screen.getByText(/С 1 февраля 2027 начнёт действовать другой график, он уже запланирован/)).not.toBeNull();
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            expect(within(await screen.findByRole('dialog')).getByText(/он уже запланирован/)).not.toBeNull();
        });
    });

    test('regular week on days the branch is closed is explained before sending', async () => {
        const fetchMock = mockApi({ branchRows: [{ day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }] });
        renderEditor();
        fireEvent.click(await screen.findByLabelText('Вторник: Рабочий день'));
        fireEvent.change(screen.getByLabelText('Вторник: Начало'), { target: { value: '10:00' } });
        fireEvent.change(screen.getByLabelText('Вторник: Окончание'), { target: { value: '15:00' } });
        await waitFor(() => expect(screen.getAllByText('Филиал закрыт').length).toBe(6));
        fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
        await screen.findByText(/Филиал закрыт в эти дни: Вторник/);
        expect(screen.getByRole('link', { name: 'Настроить часы работы филиала' })).not.toBeNull();
        expect(posts(fetchMock)).toEqual([]);
    });

    describe('shift cycles (step 7)', () => {
        const hours = (start: string, end: string) => ({ intervals: [{ start, end }], breaks: [] });
        const off = { intervals: [], breaks: [] };
        const fillDay = (n: number, start: string, end: string) => {
            fireEvent.change(screen.getByLabelText(`День ${n}: Начало`), { target: { value: start } });
            fireEvent.change(screen.getByLabelText(`День ${n}: Окончание`), { target: { value: end } });
        };

        test('2/2 from a past first day: saved from today with the same phase, once', async () => {
            const fetchMock = mockApi();
            renderEditor();
            fireEvent.click(await screen.findByRole('radio', { name: 'Сменный' }));
            expect(screen.getByRole('button', { name: '2/2' }).getAttribute('aria-pressed')).toBe('true');
            fillDay(1, '10:00', '19:00');
            fillDay(2, '10:00', '19:00');
            // Day 1 was on Thursday the 3rd: today (Saturday the 5th) is day 3, a free day.
            fireEvent.change(screen.getByLabelText('Первый рабочий день'), { target: { value: '2026-12-03' } });
            expect(screen.getByText('Дни считаются от этой даты. Новый график начнёт действовать сегодня.')).not.toBeNull();
            expect(screen.getByLabelText('Сб 5: выходной')).not.toBeNull();
            expect(screen.getByLabelText('Пн 7: работает')).not.toBeNull();
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            const dialog = await screen.findByRole('dialog');
            expect(within(dialog).getByText('Сохранить сменный график?')).not.toBeNull();
            fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить график' }));
            await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
            expect(posts(fetchMock)[0]).toEqual({ kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 3, cycleLength: 4,
                days: { 1: off, 2: off, 3: hours('10:00', '19:00'), 4: hours('10:00', '19:00') } });
        });

        test('an own cycle of 5 days from a later date', async () => {
            const fetchMock = mockApi();
            renderEditor();
            fireEvent.click(await screen.findByRole('radio', { name: 'Сменный' }));
            fireEvent.click(screen.getByRole('button', { name: 'Свой цикл' }));
            fireEvent.change(screen.getByLabelText('Дней в цикле'), { target: { value: '5' } });
            fillDay(1, '09:00', '18:00');
            fillDay(2, '09:00', '18:00');
            fireEvent.click(screen.getByLabelText('День 4: Рабочий день'));
            fireEvent.change(screen.getByLabelText('Первый рабочий день'), { target: { value: '2026-12-10' } });
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Сохранить график' }));
            await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
            expect(posts(fetchMock)[0]).toEqual({ kind: 'week', from: '2026-12-10', branchId: BRANCH, expectedRevision: 3, cycleLength: 5,
                days: { 1: hours('09:00', '18:00'), 2: hours('09:00', '18:00'), 3: off, 4: hours('09:00', '18:00'), 5: off } });
        });

        test('a cycle in force opens as it is, asked for with cycles=1, and is not saved again untouched', async () => {
            const fetchMock = mockApi({ draft: { days: { 1: hours('10:00', '19:00'), 2: hours('10:00', '19:00'), 3: off, 4: off },
                branchId: BRANCH, source: 'week', revision: 3, cycleLength: 4, cycleStart: '2026-12-01' } as never });
            renderEditor();
            expect((await screen.findByRole('radio', { name: 'Сменный' })).getAttribute('aria-checked')).toBe('true');
            expect(fetchMock.mock.calls.some(([url]) => String(url).includes('draftKind=week') && String(url).includes('cycles=1'))).toBe(true);
            expect(screen.getByRole('button', { name: '2/2' }).getAttribute('aria-pressed')).toBe('true');
            expect((screen.getByLabelText('Первый рабочий день') as HTMLInputElement).value).toBe('2026-12-05');
            expect((screen.getByRole('button', { name: 'Сохранить график' }) as HTMLButtonElement).disabled).toBe(true);
            // Back to weekdays: an empty week, which asks before it is saved.
            fireEvent.click(screen.getByRole('radio', { name: 'По дням недели' }));
            expect(await screen.findByLabelText('Понедельник: Рабочий день')).not.toBeNull();
            expect(posts(fetchMock)).toEqual([]);
        });

        test('hours outside the branch on every weekday are refused before sending', async () => {
            const fetchMock = mockApi();
            renderEditor();
            fireEvent.click(await screen.findByRole('radio', { name: 'Сменный' }));
            fillDay(1, '07:00', '15:00');
            fillDay(2, '10:00', '15:00');
            await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/branches/'))).toBe(true));
            fireEvent.click(screen.getByRole('button', { name: 'Сохранить график' }));
            await screen.findByText('Часы не помещаются в часы филиала ни в один день недели: День 1.');
            expect(posts(fetchMock)).toEqual([]);
        });
    });

    test('a failed read offers a retry instead of an empty schedule', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('Связь прервана'));
        renderEditor();
        expect((await screen.findAllByText('Связь прервана')).length).toBeGreaterThan(0);
        expect(screen.getAllByRole('button', { name: 'Повторить' }).length).toBeGreaterThan(0);
        expect(screen.queryByText('График мастера не задан')).toBeNull();
    });
});
