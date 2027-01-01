/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import TeamSchedule from '@/components/scheduling/TeamSchedule';

const BRANCH = '00000000-0000-0000-0000-000000000001';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const TODAY = '2026-12-16'; // a Wednesday
const DATES = Array.from({ length: 7 }, (_, index) => `2026-12-${String(14 + index).padStart(2, '0')}`);

const day = (date: string, extra: Record<string, unknown> = {}) => ({ date, branch_id: BRANCH, tz: 'Asia/Bishkek', source: 'week', intervals: [], breaks: [], ...extra });
const works = { intervals: [{ start: '10:00', end: '19:00' }] };

function weekAnswer(from = '2026-12-14', extra: Record<string, unknown> = {}) {
    return {
        today: TODAY, timezone: 'Asia/Bishkek', from, to: '2026-12-20', dates: DATES, branches: [{ id: BRANCH, name: 'Центр' }], daysOffSettings: false,
        staff: [
            { id: A, name: 'Айгуль', branchId: BRANCH, revision: 5, scheduleSet: true, days: DATES.map((date, index) =>
                index === 3 ? day(date, { source: 'absence', time_off_kind: 'absence' })
                    : index === 4 ? day(date, { branch_closed: true, branch_closed_until: date, branch_closed_note: null })
                        : index === 5 ? day(date, { source: 'day', ...works })
                            : index === 6 ? day(date) : day(date, works)) },
            { id: B, name: 'Бермет', branchId: BRANCH, revision: 0, scheduleSet: false, days: DATES.map((date) => day(date, { source: 'unconfigured' })) },
        ],
        ...extra,
    };
}

function mockApi({ week = weekAnswer() as Record<string, unknown>, toDecide = { bookings: [], total: 0 } as Record<string, unknown> } = {}) {
    const fetchMock = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
        const reply = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
        if (url.startsWith('/api/dashboard/schedule/week')) return reply({ ok: true, data: week });
        if (url.startsWith('/api/bookings/to-decide')) return reply({ ok: true, ...toDecide });
        if (url.startsWith('/api/branches/closures')) return reply({ ok: true, data: { today: TODAY, items: [] } });
        if (url.startsWith('/api/branches/')) return reply({ ok: true, data: { schedule: Array.from({ length: 7 }, (_, dow) => ({ day_of_week: dow, intervals: [{ start: '09:00', end: '20:00' }], breaks: [] })) } });
        if (init?.method === 'POST') return reply({ ok: true, data: { ok: true } });
        return reply({ ok: true });
    });
    global.fetch = fetchMock;
    return fetchMock;
}

const renderPage = () => render(<LanguageProvider><TeamSchedule bizId="biz-1" /></LanguageProvider>);

describe('«График» of the team', () => {
    const originalFetch = global.fetch;
    beforeEach(() => {
        document.cookie = 'kezek_lang=ru; path=/';
        localStorage.setItem('kezek_locale', 'ru');
    });
    afterEach(() => { global.fetch = originalFetch; });

    test('a row per master, seven days, each state in its words; past days and closed days do not open', async () => {
        const fetchMock = mockApi();
        renderPage();
        const row = await screen.findByTestId(`team-row-${A}`);
        expect(within(row).getByRole('link', { name: 'Обычный график и отпуска: Айгуль' }).getAttribute('href')).toBe(`/dashboard/staff/${A}/schedule`);
        // Monday 14 is past: read only.
        expect(within(row).getByRole('img', { name: /Айгуль, пн, 14 декабря: 10:00–19:00/ })).not.toBeNull();
        // B-135: on a phone a button of the cabinet is at least 44 px wide, wider than a column of the week.
        expect(within(row).getByRole('button', { name: /Айгуль, ср, 16 декабря: 10:00–19:00/ }).className).toContain('min-w-0!');
        expect(within(row).getByRole('button', { name: /Айгуль, чт, 17 декабря: Не работает/ })).not.toBeNull();
        expect(within(row).getByRole('img', { name: /Айгуль, пт, 18 декабря: Филиал закрыт/ })).not.toBeNull();
        expect(within(row).getByRole('button', { name: /сб, 19 декабря: 10:00–19:00, изменено на этот день/ })).not.toBeNull();
        expect(within(row).getByRole('button', { name: /вс, 20 декабря: Выходной/ })).not.toBeNull();
        expect(screen.getByTestId('team-week-range').textContent).toBe('14 декабря – 20 декабря');
        expect(fetchMock.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toEqual([]);
    });

    test('a master without a schedule gets «Задать график» on the master\'s page', async () => {
        mockApi();
        renderPage();
        const row = await screen.findByTestId(`team-row-${B}`);
        expect(within(row).getByTestId(`team-set-${B}`).getAttribute('href')).toBe(`/dashboard/staff/${B}/schedule#week`);
        expect(within(row).getByRole('button', { name: /Бермет, ср, 16 декабря: График не задан/ })).not.toBeNull();
        expect(screen.queryByTestId(`team-set-${A}`)).toBeNull();
    });

    test('a tap opens the day card of that master and date; saving reads the week again', async () => {
        const fetchMock = mockApi();
        renderPage();
        fireEvent.click(await screen.findByRole('button', { name: /Айгуль, ср, 16 декабря/ }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText(/Айгуль ·/)).not.toBeNull();
        expect(within(dialog).getByRole('radio', { name: 'Работает' })).toHaveProperty('checked', true);
        expect(within(dialog).getByRole('radio', { name: 'Не работает' })).not.toBeNull();
        await within(dialog).findByText('Филиал работает: 09:00–20:00');
        fireEvent.change(within(dialog).getByLabelText(/: Окончание$/), { target: { value: '15:00' } });
        const reads = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/dashboard/schedule/week')).length;
        fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
        await screen.findByText('Часы на ср, 16 декабря сохранены.');
        const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
        expect(post?.[0]).toBe(`/api/staff/${A}/schedule`);
        expect(JSON.parse(String(post?.[1]?.body))).toEqual({ kind: 'day', from: TODAY, branchId: BRANCH, expectedRevision: 5,
            days: { day: { intervals: [{ start: '10:00', end: '15:00' }], breaks: [] } } });
        expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/dashboard/schedule/week')).length).toBe(reads + 1);
    });

    test('the red block and the outlined cell of a booking to decide', async () => {
        mockApi({ toDecide: { total: 1, bookings: [{ id: 'bk1', start_at: '2026-12-17T05:00:00Z', end_at: '2026-12-17T06:00:00Z', timezone: 'Asia/Bishkek',
            client_name: 'Нурия', staff_name: 'Айгуль', staff_id: A, services: [], branch_name: null, queue: false, can_move: true }] } });
        renderPage();
        const block = await screen.findByTestId('bookings-to-decide');
        expect(within(block).getByText(/Нужно решить/)).not.toBeNull();
        expect(await screen.findByRole('button', { name: /Айгуль, чт, 17 декабря: Не работает, нужно решить по записям: 1/ })).not.toBeNull();
    });

    test('weeks move by seven days; «Эта неделя» comes back', async () => {
        const fetchMock = mockApi();
        renderPage();
        await screen.findByTestId(`team-row-${A}`);
        expect(screen.getByRole('button', { name: 'Эта неделя' })).toHaveProperty('disabled', true);
        fireEvent.click(screen.getByRole('button', { name: 'Следующая неделя' }));
        await screen.findByTestId(`team-row-${A}`);
        expect(fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/api/dashboard/schedule/week')))
            .toEqual(expect.arrayContaining(['/api/dashboard/schedule/week', '/api/dashboard/schedule/week?from=2026-12-21']));
    });

    test('«Настройки выходных» only when the picks are on; «Закрыть филиал» is under the week', async () => {
        mockApi({ week: weekAnswer('2026-12-14', { daysOffSettings: true }) });
        renderPage();
        expect((await screen.findByTestId('days-off-settings-link')).getAttribute('href')).toBe('/dashboard/staff/days-off');
        expect(await screen.findByTestId('branch-closures')).not.toBeNull();
    });

    test('a failed read is said, with a retry, not shown as an empty team', async () => {
        global.fetch = jest.fn().mockImplementation((url: string) => Promise.resolve(url.startsWith('/api/dashboard/schedule/week')
            ? { ok: false, status: 500, json: async () => ({ ok: false, message: 'Не удалось загрузить данные. Попробуйте ещё раз.' }) }
            : { ok: true, status: 200, json: async () => ({ ok: true, bookings: [], total: 0 }) }));
        renderPage();
        expect(await screen.findByText('Не удалось загрузить данные. Попробуйте ещё раз.')).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Повторить' })).not.toBeNull();
        expect(screen.queryByText('В команде пока нет мастеров.')).toBeNull();
    });
});
