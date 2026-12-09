/**
 * «Выходные команды» (day-off SPEC v3 §4.6, CONTRACT §4): the group calendar W−1..W+1, assigning with an
 * explicit over-the-rule confirmation, conflicts, modes and quotas, settings, the log, the staff list entry
 * and the calm states of a server without the feature.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import { LanguageProvider } from '../../../i18n';
import { setRequestLocale } from '../../../i18n/locale';
import { LOCALE_STORAGE_KEY } from '../../../i18n/localeStorage';
import { apiRequest } from '../../../lib/api';
import ManageDaysOffLogScreen from '../../../screens/manageDaysOff/ManageDaysOffLogScreen';
import ManageDaysOffScreen from '../../../screens/manageDaysOff/ManageDaysOffScreen';
import ManageStaffListScreen from '../../../screens/manageStaff/ManageStaffListScreen';
import { createTestQueryClient } from '../../testQueryClient';
import { W, W1, dayOf, httpError, occupant, teamBoard } from '../dayOffFixtures';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const BASE = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };

type Call = { endpoint: string; method: string; body: unknown };
let calls: Call[] = [];
type Handler = (endpoint: string, method: string, body: unknown) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const method = options?.method ?? 'GET';
        const body = options?.body ? JSON.parse(String(options.body)) : undefined;
        calls.push({ endpoint, method, body });
        const result = handler(endpoint, method, body);
        if (result instanceof Error) throw result;
        return result as never;
    });
}
const writes = () => calls.filter((call) => call.method !== 'GET');

const renderScreen = (node: React.ReactElement = <ManageDaysOffScreen />, withLanguage = false) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        {withLanguage ? <LanguageProvider>{node}</LanguageProvider> : node}
    </QueryClientProvider>,
);

const day = (index: number) => screen.findByTestId(`days-off-team-day-br-1,br-2-${dayOf(W1, index)}`, {}, { timeout: 5000 });

beforeEach(() => {
    jest.clearAllMocks();
    calls = [];
    mockParams = { ...BASE };
    mockConfirm.mockResolvedValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
});

describe('ManageDaysOffScreen', () => {
    test('opens on next week: the group line, who is off, a closed branch, the hint and the masters', async () => {
        mockApi(() => ({ ok: true, data: teamBoard() }));
        renderScreen();

        expect(within(await day(1)).getByText('Бека · Выбрал(а) сам(а)')).toBeTruthy();
        expect(calls[0]).toEqual({ endpoint: '/api/dashboard/days-off', method: 'GET', body: undefined });
        expect(screen.getByText('Филиалы Центр и Юг — общий выходной (через Айбек)')).toBeTruthy();
        expect(within(screen.getByTestId(`days-off-team-day-br-1,br-2-${dayOf(W1, 6)}`)).getByText('Филиал закрыт')).toBeTruthy();
        expect(within(screen.getByTestId(`days-off-team-day-br-1,br-2-${dayOf(W1, 0)}`)).getByText('Никто не отдыхает')).toBeTruthy();
        expect(screen.getByText('Опубликуйте гостевые дни до понедельника 10:00')).toBeTruthy();
        expect(screen.getByText('21 дек.–27 дек.')).toBeTruthy();
        // Modes and quotas; a pick-mode master with regular days off is flagged with «Заполнить по часам филиала».
        expect(within(screen.getByTestId('days-off-staff-staff-1')).getByText('Выбирает сам · лимит 1 · выбрано 0')).toBeTruthy();
        expect(within(screen.getByTestId('days-off-staff-staff-3')).getByText('По умолчанию (Постоянные выходные)')).toBeTruthy();
        expect(screen.getByText('У мастера остались постоянные выходные')).toBeTruthy();
        fireEvent.press(screen.getByTestId('days-off-fill-staff-1'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffSchedule', expect.objectContaining({ bizId: 'biz-1', staffId: 'staff-1', staffName: 'Айбек' }));
        // The log of the shown week.
        fireEvent.press(screen.getByTestId('days-off-log-link'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageDaysOffLog', expect.objectContaining({ bizId: 'biz-1', weekStart: W1 }));
    });

    test('the week switch reads W and W−1 by their Mondays; a frozen week says so', async () => {
        mockApi((endpoint) => {
            if (endpoint === `/api/dashboard/days-off?weekStart=${W}`) return { ok: true, data: teamBoard({ weekStart: W, frozen: true }) };
            if (endpoint === '/api/dashboard/days-off?weekStart=2026-12-07') return { ok: true, data: teamBoard({ weekStart: '2026-12-07', frozen: true }) };
            return { ok: true, data: teamBoard() };
        });
        renderScreen();
        await day(1);
        fireEvent.press(screen.getByText('Текущая'));
        expect(await screen.findByText('Неделя закрыта: изменения пишутся в журнал и приходят мастеру')).toBeTruthy();
        expect(screen.queryByText('Опубликуйте гостевые дни до понедельника 10:00')).toBeNull();
        fireEvent.press(screen.getByText('Прошлая'));
        await waitFor(() => expect(calls.map((call) => call.endpoint)).toContain('/api/dashboard/days-off?weekStart=2026-12-07'));
    });

    test('assigning from a day: the sheet lists the free masters of the group; a plain POST', async () => {
        mockApi((_endpoint, method) => (method === 'POST'
            ? { ok: true, data: { claimId: 'c9', date: dayOf(W1, 0), repeat: false, forced: false, frozen: false, groupBranchIds: [] } }
            : { ok: true, data: teamBoard() }));
        renderScreen();
        fireEvent.press(await day(1));
        // Бека is off that day, so only the others are offered.
        expect(await screen.findByTestId('days-off-occupant-staff-2')).toBeTruthy();
        expect(screen.queryByTestId('days-off-assign-staff-2')).toBeNull();
        fireEvent.press(screen.getByTestId('days-off-assign-staff-1'));
        await waitFor(() => expect(writes()).toEqual([{ endpoint: '/api/dashboard/days-off', method: 'POST', body: { staffId: 'staff-1', date: dayOf(W1, 1) } }]));
        expect(mockShowToast).toHaveBeenCalledWith('Выходной поставлен: Айбек, Вт, 22 дек.', 'success');
    });

    test('409 day_off_taken: «День уже занят» with the names, then force only after yes', async () => {
        mockApi((_endpoint, method, body) => {
            if (method !== 'POST') return { ok: true, data: teamBoard() };
            return (body as { force?: boolean }).force
                ? { ok: true, data: { claimId: 'c9', date: dayOf(W1, 1), repeat: false, forced: true, frozen: false, groupBranchIds: [] } }
                : httpError(409, 'day_off_taken', { occupants: [occupant()] });
        });
        renderScreen();
        fireEvent.press(await day(1));
        fireEvent.press(await screen.findByTestId('days-off-assign-staff-3'));
        await waitFor(() => expect(writes()).toHaveLength(2));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'День уже занят',
            message: 'В этот день уже отдыхает Бека. Всё равно поставить?',
            confirmLabel: 'Поставить сверх правила',
        }));
        expect(writes()[1].body).toEqual({ staffId: 'staff-3', date: dayOf(W1, 1), force: true });
    });

    test('409 day_off_quota asks with the quota; «no» sends nothing more', async () => {
        mockApi((_endpoint, method) => (method === 'POST' ? httpError(409, 'day_off_quota', { quota: 1, used: 1, weekStart: W1 }) : { ok: true, data: teamBoard() }));
        mockConfirm.mockResolvedValue(false);
        renderScreen();
        fireEvent.press(await day(0));
        fireEvent.press(await screen.findByTestId('days-off-assign-staff-2'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            message: 'Лимит мастера на неделю исчерпан (1 из 1). Всё равно поставить?',
        })));
        expect(writes()).toHaveLength(1);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    test('409 day_off_has_bookings cannot be forced: the bookings are named', async () => {
        mockApi((_endpoint, method) => (method === 'POST'
            ? httpError(409, 'day_off_has_bookings', { bookings: [{ id: 'b', startAt: '2026-12-21T04:00:00Z', endAt: '2026-12-21T05:00:00Z', serviceName: 'Стрижка', clientName: 'Нурлан' }] })
            : { ok: true, data: teamBoard() }));
        renderScreen();
        fireEvent.press(await day(0));
        fireEvent.press(await screen.findByTestId('days-off-assign-staff-1'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(
            'У мастера на этот день есть записи. Сначала уберите их: 10:00–11:00 · Стрижка · Нурлан', 'error'));
        expect(mockConfirm).not.toHaveBeenCalled();
    });

    test('conflicts: «Снять выходной» asks and cancels the claim; «Оставить сверх правила» keeps it', async () => {
        const two = [occupant({ claimId: 'claim-a', name: 'Айбек', staffId: 'staff-1' }), occupant({ claimId: 'claim-b', name: 'Бека' })];
        const board = teamBoard({ conflicts: [{ date: dayOf(W1, 3), groupKey: 'br-1,br-2', occupants: two }] });
        mockApi((endpoint, method) => {
            if (method === 'POST' && endpoint.endsWith('/cancel')) return { ok: true, data: { claimId: 'claim-a', date: dayOf(W1, 3) } };
            if (method === 'POST' && endpoint.endsWith('/keep')) return { ok: true, data: { claimId: 'claim-b' } };
            return { ok: true, data: board };
        });
        renderScreen();
        expect(await screen.findByText('Чт, 24 дек.: в группе отдыхают двое — Айбек и Бека', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Снять выходной: Айбек'));
        await waitFor(() => expect(writes()[0]).toEqual({ endpoint: '/api/dashboard/days-off/claim-a/cancel', method: 'POST', body: {} }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Снять выходной?', message: 'Айбек, Чт, 24 дек.. Мастер получит уведомление.', variant: 'danger' }));
        fireEvent.press(screen.getByLabelText('Оставить сверх правила: Бека'));
        await waitFor(() => expect(writes()[1]).toEqual({ endpoint: '/api/dashboard/days-off/claim-b/keep', method: 'POST', body: {} }));
        expect(mockShowToast).toHaveBeenCalledWith('Оставлено сверх правила', 'success');
    });

    test('a master\'s mode: «Выбирает сам» is saved and offers «Заполнить по часам филиала»', async () => {
        mockApi((_endpoint, method) => (method === 'PUT' ? { ok: true, data: { updated: 1 } } : { ok: true, data: teamBoard() }));
        renderScreen();
        fireEvent.press(await screen.findByTestId('days-off-staff-staff-3', {}, { timeout: 5000 }));
        const sheet = await screen.findByTestId('days-off-profile-sheet');
        fireEvent.press(within(sheet).getByLabelText('Выбирает сам'));
        fireEvent.press(within(sheet).getByLabelText('3'));
        fireEvent.press(screen.getByTestId('days-off-profile-save'));
        await waitFor(() => expect(writes()).toEqual([{ endpoint: '/api/dashboard/days-off/profile', method: 'PUT', body: { staffIds: ['staff-3'], mode: 'pick', quotaPerWeek: 3 } }]));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageStaffSchedule', expect.objectContaining({ staffId: 'staff-3' })));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Заполнить по часам филиала', confirmLabel: 'Открыть график' }));
    });

    test('«Перевести всех на «Выбирает сам»» sends every master at once', async () => {
        mockApi((_endpoint, method) => (method === 'PUT' ? { ok: true, data: { updated: 3 } } : { ok: true, data: teamBoard() }));
        renderScreen();
        fireEvent.press(await screen.findByText('Перевести всех на «Выбирает сам»', {}, { timeout: 5000 }));
        await waitFor(() => expect(writes()[0]).toEqual({ endpoint: '/api/dashboard/days-off/profile', method: 'PUT', body: { staffIds: ['staff-1', 'staff-2', 'staff-3'], mode: 'pick' } }));
        expect(mockShowToast).toHaveBeenCalledWith('Изменено мастеров: 3', 'success');
    });

    test('off in the business: the note and the settings only; turning it on saves the setting', async () => {
        const off = teamBoard({ enabled: false, settings: { enabled: false, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 } });
        mockApi((_endpoint, method) => (method === 'PUT' ? { ok: true, data: { ...off.settings, enabled: true } } : { ok: true, data: off }));
        renderScreen();
        expect(await screen.findByTestId('manage-days-off-disabled', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('days-off-staff')).toBeNull();
        expect(screen.getByText('Выбор на следующую неделю открывается в понедельник в 10:00')).toBeTruthy();
        fireEvent.press(screen.getByTestId('days-off-enabled'));
        await waitFor(() => expect(writes()[0]).toEqual({ endpoint: '/api/dashboard/days-off/settings', method: 'PUT', body: { enabled: true } }));
    });

    test('settings: the default quota is saved on tap', async () => {
        mockApi((_endpoint, method) => (method === 'PUT' ? { ok: true, data: {} } : { ok: true, data: teamBoard() }));
        renderScreen();
        const settings = await screen.findByTestId('days-off-settings', {}, { timeout: 5000 });
        fireEvent.press(within(settings).getByLabelText('2'));
        await waitFor(() => expect(writes()[0]).toEqual({ endpoint: '/api/dashboard/days-off/settings', method: 'PUT', body: { defaultQuota: 2 } }));
    });

    test.each([
        [httpError(503, 'service_unavailable'), 'manage-days-off-unavailable', 'Выбор выходных пока недоступен'],
        [httpError(403, 'forbidden'), 'manage-days-off-forbidden', 'Нет доступа к выходным этого бизнеса'],
    ])('a calm state instead of an error wall (%#)', async (error, testID, title) => {
        mockApi(() => error);
        renderScreen();
        expect(await screen.findByTestId(testID, {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(title)).toBeTruthy();
        expect(screen.queryByText('Повторить')).toBeNull();
    });

    test('in Kyrgyz: the group line and the days', async () => {
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => (key === LOCALE_STORAGE_KEY ? 'ky' : null));
        (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
        mockApi(() => ({ ok: true, data: teamBoard() }));
        try {
            renderScreen(<ManageDaysOffScreen />, true);
            expect(await screen.findByText('Центр жана Юг филиалдары — жалпы дем алыш (Айбек аркылуу)', {}, { timeout: 5000 })).toBeTruthy();
            expect(screen.getByText('Бека · Өзү тандаган')).toBeTruthy();
            expect(screen.getByText('Шш, 22-декабрь')).toBeTruthy();
            expect(screen.getByText('Филиал жабык')).toBeTruthy();
        } finally {
            setRequestLocale('ru');
        }
    });
});

describe('ManageDaysOffLogScreen', () => {
    test('lines in the app language, the frozen mark, «Показать ещё» by the cursor', async () => {
        mockParams = { ...BASE, weekStart: W1 };
        mockApi((endpoint) => (endpoint.includes('before=10')
            ? { ok: true, data: { items: [{ id: 5, at: '2026-12-15T05:00:00Z', action: 'settings_changed', staffId: null, staffName: null, day: null, actorName: null, actorIsManager: true, frozen: false, forced: false }], nextBefore: null } }
            : { ok: true, data: { items: [
                { id: 12, at: '2026-12-16T06:30:00Z', action: 'picked', staffId: 's2', staffName: 'Бека', day: dayOf(W1, 1), actorName: 'Бека', actorIsManager: false, frozen: false, forced: false },
                { id: 10, at: '2026-12-16T07:00:00Z', action: 'assigned', staffId: 's1', staffName: 'Айбек', day: dayOf(W1, 1), actorName: 'Владелец', actorIsManager: true, frozen: true, forced: true },
            ], nextBefore: 10 } }));
        renderScreen(<ManageDaysOffLogScreen />);
        expect(await screen.findByText('Бека выбрал(а) Вт, 22 дек.', {}, { timeout: 5000 })).toBeTruthy();
        expect(calls[0].endpoint).toBe(`/api/dashboard/days-off/log?weekStart=${W1}`);
        expect(screen.getByText('Владелец поставил(а) Айбек выходной Вт, 22 дек. · после закрытия недели')).toBeTruthy();
        expect(screen.getByText('Сверх правила')).toBeTruthy();
        expect(screen.getByText('16 дек. • 12:30')).toBeTruthy();
        fireEvent.press(screen.getByTestId('days-off-log-more'));
        expect(await screen.findByText('Система изменил(а) настройки выходных')).toBeTruthy();
        expect(calls[1].endpoint).toBe(`/api/dashboard/days-off/log?weekStart=${W1}&before=10`);
    });

    test('an empty week', async () => {
        mockParams = { ...BASE, weekStart: W1 };
        mockApi(() => ({ ok: true, data: { items: [], nextBefore: null } }));
        renderScreen(<ManageDaysOffLogScreen />);
        expect(await screen.findByText('За эту неделю изменений нет', {}, { timeout: 5000 })).toBeTruthy();
    });
});

describe('the staff list entry', () => {
    const LIST = { ok: true, data: { rows: [], pendingInvitationStaffIds: [], staffApplications: null, business: { name: 'Low Fade', city: null } } };

    test('«Выходные команды» with the conflict count opens the board', async () => {
        mockApi((endpoint) => (endpoint === '/api/dashboard/staff' ? LIST
            : { ok: true, data: teamBoard({ conflicts: [{ date: dayOf(W1, 3), groupKey: 'br-1,br-2', occupants: [] }] }) }));
        renderScreen(<ManageStaffListScreen />);
        const entry = await screen.findByTestId('manage-staff-days-off', {}, { timeout: 5000 });
        expect(within(entry).getByText('Мастера выбирают сами')).toBeTruthy();
        expect(within(entry).getByText('1')).toBeTruthy();
        fireEvent.press(entry);
        expect(mockNavigate).toHaveBeenCalledWith('ManageDaysOff', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('a server without the feature (503) hides the entry', async () => {
        mockApi((endpoint) => (endpoint === '/api/dashboard/staff' ? LIST : httpError(503, 'service_unavailable')));
        renderScreen(<ManageStaffListScreen />);
        expect(await screen.findByText('Low Fade', {}, { timeout: 5000 })).toBeTruthy();
        await waitFor(() => expect(calls.some((call) => call.endpoint === '/api/dashboard/days-off')).toBe(true));
        expect(screen.queryByTestId('manage-staff-days-off')).toBeNull();
    });
});
