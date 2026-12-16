/** @jest-environment jsdom */
import type { DayOffTeamBoard } from '@shared-client/dayOff';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';
import TeamDaysOffClient from '@/app/dashboard/staff/days-off/TeamDaysOffClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const occ = (staffId: string, name: string, kind: 'picked' | 'assigned' | 'absence' | 'fixed', claimId?: string, forced = false) => ({
    staffId, name, kind, branchId: 'b1', branchName: 'Центр', forced, ...(claimId ? { claimId } : {}),
});

function teamBoard(patch: Partial<DayOffTeamBoard> = {}): DayOffTeamBoard {
    const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'].map((date) => ({
        date, branchClosed: date === '2026-12-20', conflict: date === '2026-12-17',
        occupants: date === '2026-12-15' ? [occ('s2', 'Бека', 'picked', 'c2')]
            : date === '2026-12-17' ? [occ('s1', 'Айбек', 'assigned', 'c1'), occ('s3', 'Азамат', 'picked', 'c3')]
                : date === '2026-12-19' ? [occ('s3', 'Азамат', 'absence'), occ('s4', 'Нурлан', 'fixed', undefined, true)] : [],
    }));
    return {
        enabled: true,
        settings: { enabled: true, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 },
        window: {
            now: '2026-12-09T05:00:00Z', timeZone: 'Asia/Bishkek', today: '2026-12-09', currentWeekStart: '2026-12-07', nextWeekStart: '2026-12-14',
            opensAt: '2026-12-07T04:00:00Z', isOpen: true, freezesAt: '2026-12-13T18:00:00Z',
        },
        weekStart: '2026-12-14',
        frozen: false,
        groups: [{
            key: 'b1,b2', branches: [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }], via: [{ staffId: 's1', name: 'Айбек' }],
            staffIds: ['s1', 's2', 's3'], days,
        }],
        conflicts: [{ date: '2026-12-17', groupKey: 'b1,b2', occupants: [occ('s1', 'Айбек', 'assigned', 'c1'), occ('s3', 'Азамат', 'picked', 'c3')] }],
        staff: [
            { staffId: 's1', name: 'Айбек', mode: 'pick', modeIsDefault: false, quotaPerWeek: 1, quotaIsDefault: true, used: 1, hasFixedDaysOff: false },
            { staffId: 's2', name: 'Бека', mode: 'fixed', modeIsDefault: true, quotaPerWeek: 1, quotaIsDefault: true, used: 1, hasFixedDaysOff: false },
            { staffId: 's3', name: 'Азамат', mode: 'pick', modeIsDefault: false, quotaPerWeek: 2, quotaIsDefault: false, used: 1, hasFixedDaysOff: true },
        ],
        ...patch,
    };
}

type Reply = { status: number; body: unknown };
let replies: Reply[] = [];
const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    void init;
    if (url.includes('/log')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { items: [
            { id: 2, at: '2026-12-09T05:00:00Z', action: 'picked', staffId: 's3', staffName: 'Азамат', day: '2026-12-17', actorName: 'Азамат', actorIsManager: false, frozen: false, forced: false },
            { id: 1, at: '2026-12-09T04:00:00Z', action: 'kept_over_rule', staffId: 's1', staffName: 'Айбек', day: '2026-12-10', actorName: 'Владелец', actorIsManager: true, frozen: true, forced: true },
        ], nextBefore: null } }) } as Response;
    }
    const reply = replies.shift() ?? { status: 200, body: { ok: true, data: teamBoard() } };
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body } as Response;
});

beforeEach(() => {
    replies = [];
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
});

const ok = (data: unknown, status = 200): Reply => ({ status, body: { ok: true, data } });
const fail = (status: number, error: string, message = '', details?: unknown): Reply => ({ status, body: { ok: false, error, message, details } });
const writes = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method)
    .map(([url, init]) => ({ url, method: (init as RequestInit).method, body: JSON.parse(String((init as RequestInit).body)) }));
const dayCell = (date: string) => document.querySelector(`[data-testid="days-off-group"] li[data-date="${date}"]`) as HTMLElement;

test('shows the group line, the board, conflicts, modes and the log', async () => {
    render(<TeamDaysOffClient />);
    expect(await screen.findByText('Филиалы Центр и Юг — общий выходной')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/dashboard/days-off');
    expect(screen.getByText('через Айбек')).toBeTruthy();
    expect(screen.getByText('14 декабря — 20 декабря')).toBeTruthy();
    expect(screen.getByText('чт, 17 декабря: в группе отдыхают двое — Айбек и Азамат')).toBeTruthy();
    expect(within(dayCell('2026-12-15')).getByText('Выбрал(а) сам(а) · Центр')).toBeTruthy();
    expect(within(dayCell('2026-12-19')).getByText('Не работает · Центр')).toBeTruthy();
    expect(within(dayCell('2026-12-19')).getByText('По графику · Центр')).toBeTruthy();
    expect(within(dayCell('2026-12-19')).getByText('Сверх правила')).toBeTruthy();
    expect(within(dayCell('2026-12-20')).getByText('Филиал закрыт')).toBeTruthy();
    expect(within(dayCell('2026-12-20')).queryByRole('button')).toBeNull();
    expect(screen.getByText('У мастера остались постоянные выходные')).toBeTruthy();
    expect((screen.getByLabelText('Режим: Бека') as HTMLSelectElement).value).toBe('default');
    expect((screen.getByLabelText('Лимит в неделю: Азамат') as HTMLSelectElement).value).toBe('2');
    expect(await screen.findByText('Азамат выбрал(а) чт, 17 декабря')).toBeTruthy();
    expect(screen.getByText(/Владелец оставил\(а\) Айбек чт, 10 декабря сверх правила/)).toBeTruthy();
});

test('the deployment flag off gives a calm state', async () => {
    replies = [fail(503, 'service_unavailable', 'Выбор выходных пока недоступен.')];
    render(<TeamDaysOffClient />);
    expect(await screen.findByText('Выбор выходных пока недоступен')).toBeTruthy();
    expect(screen.getByText('Функция ещё не подключена. Выходные задаются в графике мастера, как раньше.')).toBeTruthy();
});

test('switched off: settings first, modes locked, no assign', async () => {
    const off = teamBoard({ enabled: false, settings: { enabled: false, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 } });
    replies = [ok(off), ok({ ...off.settings, enabled: true }), ok(teamBoard())];
    render(<TeamDaysOffClient />);
    expect(await screen.findByText(/Включите, чтобы мастера/)).toBeTruthy();
    expect((screen.getByLabelText('Режим: Айбек') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryAllByTestId('days-off-assign')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('days-off-enabled'));
    expect(await screen.findByText('Сохранено')).toBeTruthy();
    expect(writes()[0]).toEqual({ url: '/api/dashboard/days-off/settings', method: 'PUT', body: { enabled: true } });
});

test('settings name the business on screen; another one is current: the text and no «Сохранено» (B-016)', async () => {
    const text = 'Открыт другой бизнес. Обновите экран и повторите.';
    replies = [ok(teamBoard()), fail(409, 'business_mismatch', text), ok(teamBoard())];
    render(<DashboardBizProvider bizId="biz-1"><TeamDaysOffClient /></DashboardBizProvider>);
    fireEvent.click(await screen.findByTestId('days-off-enabled'));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText('Сохранено')).toBeNull();
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put?.[0]).toBe('/api/dashboard/days-off/settings');
    expect((put?.[1]?.headers as Record<string, string>)['x-kezek-biz-id']).toBe('biz-1');
});

test('assign over the rule needs an explicit confirmation', async () => {
    replies = [ok(teamBoard()), fail(409, 'day_off_taken', 'Этот день уже занят: Бека.', { occupants: [occ('s2', 'Бека', 'picked', 'c2')] }), ok(teamBoard()),
        ok({ claimId: 'c9', date: '2026-12-15', repeat: false, forced: true, frozen: false, groupBranchIds: [] }, 201), ok(teamBoard())];
    render(<TeamDaysOffClient />);
    await screen.findByText('Филиалы Центр и Юг — общий выходной');
    fireEvent.click(within(dayCell('2026-12-15')).getByTestId('days-off-assign'));
    fireEvent.change(await screen.findByTestId('days-off-assign-staff'), { target: { value: 's3' } });
    fireEvent.click(screen.getByTestId('days-off-assign-submit'));
    const confirm = await screen.findByText('В этот день уже отдыхает Бека. Всё равно поставить?');
    expect(confirm).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Поставить сверх правила' }));
    expect(await screen.findByText('Выходной поставлен: Азамат, вт, 15 декабря')).toBeTruthy();
    expect(writes()).toEqual([
        { url: '/api/dashboard/days-off', method: 'POST', body: { staffId: 's3', date: '2026-12-15' } },
        { url: '/api/dashboard/days-off', method: 'POST', body: { staffId: 's3', date: '2026-12-15', force: true } },
    ]);
});

test('a used-up limit asks before going over it', async () => {
    replies = [ok(teamBoard()), fail(409, 'day_off_quota', 'На этой неделе вы уже выбрали 1 выходной день — больше нельзя.', { quota: 1, used: 1, weekStart: '2026-12-14' }), ok(teamBoard())];
    render(<TeamDaysOffClient />);
    await screen.findByText('Филиалы Центр и Юг — общий выходной');
    fireEvent.click(within(dayCell('2026-12-16')).getByTestId('days-off-assign'));
    fireEvent.click(await screen.findByTestId('days-off-assign-submit'));
    expect(await screen.findByText('Лимит мастера на неделю исчерпан (1 из 1). Всё равно поставить?')).toBeTruthy();
    expect(screen.getByText('Лимит исчерпан')).toBeTruthy();
});

test('a refusal with bookings lists them from the dictionary', async () => {
    replies = [ok(teamBoard()), fail(409, 'day_off_has_bookings', 'server text', {
        bookings: [{ id: 'b1', startAt: '2026-12-16T04:00:00Z', endAt: '2026-12-16T05:00:00Z', serviceName: 'Стрижка', clientName: null }],
    }), ok(teamBoard())];
    render(<TeamDaysOffClient />);
    await screen.findByText('Филиалы Центр и Юг — общий выходной');
    fireEvent.click(within(dayCell('2026-12-16')).getByTestId('days-off-assign'));
    fireEvent.click(await screen.findByTestId('days-off-assign-submit'));
    expect(await screen.findByText('У мастера на этот день есть записи. Сначала уберите их: 10:00–11:00 · Стрижка')).toBeTruthy();
});

test('removes and keeps from the conflicts block', async () => {
    replies = [ok(teamBoard()), ok({ claimId: 'c3' }), ok(teamBoard()), ok({ claimId: 'c1', date: '2026-12-17' }), ok(teamBoard())];
    render(<TeamDaysOffClient />);
    const conflicts = await screen.findByTestId('days-off-conflicts');
    fireEvent.click(within(conflicts).getAllByRole('button', { name: 'Оставить сверх правила' })[1]);
    expect(await screen.findByText('Оставлено сверх правила')).toBeTruthy();
    fireEvent.click(within(conflicts).getAllByRole('button', { name: 'Снять выходной' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Айбек, чт, 17 декабря. Мастер получит уведомление.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Снять выходной' }));
    expect(await screen.findByText('Выходной снят')).toBeTruthy();
    expect(writes().map((write) => write.url)).toEqual(['/api/dashboard/days-off/c3/keep', '/api/dashboard/days-off/c1/cancel']);
});

test('switching a master to «Выбирает сам» offers «Заполнить по часам филиала»', async () => {
    const after = teamBoard();
    after.staff = after.staff.map((member) => member.staffId === 's2' ? { ...member, mode: 'pick', modeIsDefault: false, hasFixedDaysOff: true } : member);
    replies = [ok(teamBoard()), ok({ updated: 1 }), ok(after)];
    render(<TeamDaysOffClient />);
    fireEvent.change(await screen.findByLabelText('Режим: Бека'), { target: { value: 'pick' } });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Постоянные выходные из графика тоже занимают место в группе. Откройте график мастера и нажмите «Применить часы филиала».')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Бека: Открыть график' }).getAttribute('href')).toBe('/dashboard/staff/s2/schedule');
    expect(writes()[0]).toEqual({ url: '/api/dashboard/days-off/profile', method: 'PUT', body: { staffIds: ['s2'], mode: 'pick' } });
});

test('limit back to the default sends null; «Перевести всех» sends every master', async () => {
    replies = [ok(teamBoard()), ok({ updated: 1 }), ok(teamBoard()), ok({ updated: 3 }), ok(teamBoard())];
    render(<TeamDaysOffClient />);
    fireEvent.change(await screen.findByLabelText('Лимит в неделю: Азамат'), { target: { value: 'default' } });
    await screen.findByText('Сохранено');
    fireEvent.click(screen.getByRole('button', { name: 'Перевести всех на «Выбирает сам»' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Мастера будут сами выбирать выходные в пределах лимита. Уже выбранные дни останутся.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Выбирает сам' }));
    expect(await screen.findByText('Изменено мастеров: 3')).toBeTruthy();
    expect(writes()).toHaveLength(2);
    expect(writes()[0].body).toEqual({ staffIds: ['s3'], quotaPerWeek: null });
    expect(writes()[1].body).toEqual({ staffIds: ['s1', 's2', 's3'], mode: 'pick' });
});

test('the previous week is view-only and the week switch reloads', async () => {
    replies = [ok(teamBoard()), ok(teamBoard({ weekStart: '2026-11-30' }))];
    render(<TeamDaysOffClient />);
    await screen.findByText('Филиалы Центр и Юг — общий выходной');
    fireEvent.click(screen.getByRole('radio', { name: 'Прошлая' }));
    expect(await screen.findByText('Прошедшая неделя: только просмотр')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/dashboard/days-off?weekStart=2026-11-30')).toBe(true);
    expect(screen.queryAllByTestId('days-off-assign')).toHaveLength(0);
});
