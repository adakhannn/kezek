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
        expect(screen.getByText('Часы работы ещё не заданы')).not.toBeNull();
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

    test('a working day becomes a day off, and a changed day goes back to the regular week', async () => {
        const fetchMock = mockApi({ days: [day(TODAY, { source: 'week', intervals: [{ start: '10:00', end: '19:00' }] }), day('2026-12-06', { source: 'day' })] });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        let dialog = await screen.findByRole('dialog');
        expect(within(dialog).queryByRole('radio', { name: 'Как в обычной неделе' })).toBeNull();
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Выходной' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('сб, 5 декабря — выходной.');

        fireEvent.click(screen.getByRole('button', { name: /Изменить: вс, 6 декабря/ }));
        dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Как в обычной неделе' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('вс, 6 декабря — снова по обычной неделе.');
        expect(posts(fetchMock)).toEqual([
            { kind: 'day', from: TODAY, branchId: BRANCH, expectedRevision: 3, days: { day: { intervals: [], breaks: [] } } },
            { action: 'reset-day', from: '2026-12-06', expectedRevision: 3 },
        ]);
    });

    test('booking conflicts are listed and the dialog stays open', async () => {
        mockApi({ postStatus: 409, post: { ok: false, error: 'conflict', message: 'm', details: [{ id: 'b1', start_at: '2026-12-05T06:00:00Z' }] } });
        renderEditor();
        fireEvent.click(await screen.findByRole('button', { name: /Изменить: сб, 5 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('radio', { name: 'Выходной' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await within(dialog).findByText(/На это время есть записи клиентов/);
        expect(within(dialog).getByText(/5 дек\. • 12:00/)).not.toBeNull();
    });

    test('regular week: tick Monday, copy it to the weekdays, confirm once', async () => {
        const fetchMock = mockApi();
        renderEditor();
        fireEvent.click(await screen.findByLabelText('Понедельник: Рабочий день'));
        fireEvent.change(screen.getByLabelText('Понедельник: Начало'), { target: { value: '10:00' } });
        fireEvent.change(screen.getByLabelText('Понедельник: Окончание'), { target: { value: '19:00' } });
        fireEvent.click(screen.getAllByRole('button', { name: 'Скопировать на другие дни' })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'Будни' }));
        fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
        expect((screen.getByLabelText('Пятница: Начало') as HTMLInputElement).value).toBe('10:00');
        expect((screen.getByLabelText('Суббота: Рабочий день') as HTMLInputElement).checked).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Сохранить неделю' }));
        const confirm = await screen.findByRole('dialog');
        expect(posts(fetchMock)).toEqual([]);
        fireEvent.click(within(confirm).getByRole('button', { name: 'Сохранить неделю' }));
        await screen.findByText('Обычная неделя сохранена.');
        const hours = { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };
        const off = { intervals: [], breaks: [] };
        expect(posts(fetchMock)).toEqual([{ kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 3,
            days: { 1: hours, 2: hours, 3: hours, 4: hours, 5: hours, 6: off, 7: off } }]);
    });

    test('regular week on days the branch is closed is explained before sending', async () => {
        const fetchMock = mockApi({ branchRows: [{ day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }] });
        renderEditor();
        fireEvent.click(await screen.findByLabelText('Вторник: Рабочий день'));
        fireEvent.change(screen.getByLabelText('Вторник: Начало'), { target: { value: '10:00' } });
        fireEvent.change(screen.getByLabelText('Вторник: Окончание'), { target: { value: '15:00' } });
        await waitFor(() => expect(screen.getAllByText('Филиал закрыт').length).toBe(6));
        fireEvent.click(screen.getByRole('button', { name: 'Сохранить неделю' }));
        await screen.findByText(/Филиал закрыт в эти дни: Вторник/);
        expect(screen.getByRole('link', { name: 'Настроить часы работы филиала' })).not.toBeNull();
        expect(posts(fetchMock)).toEqual([]);
    });

    test('a failed read offers a retry instead of an empty schedule', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('Связь прервана'));
        renderEditor();
        expect((await screen.findAllByText('Связь прервана')).length).toBeGreaterThan(0);
        expect(screen.getAllByRole('button', { name: 'Повторить' }).length).toBeGreaterThan(0);
        expect(screen.queryByText('Часы работы ещё не заданы')).toBeNull();
    });
});
