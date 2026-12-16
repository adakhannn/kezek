import { Text } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../../lib/api';
import DashboardScreen from '../../../screens/DashboardScreen';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { MANAGE_MENU } from '../../../screens/manage/manageMenu';
import ManageSectionsScreen from '../../../screens/manage/sections/ManageSectionsScreen';
import { withManageSection, withStaffSection } from '../../../screens/manage/sections/SectionGate';
import ManageVisitPackagesScreen from '../../../screens/manage/visitPackages/ManageVisitPackagesScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'owner-1' } }) }));
const mockNavigate = jest.fn();
const mockRoute: { params: Record<string, unknown> } = { params: {} };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }), useRoute: () => mockRoute }));
const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
const mockStaff = { isLoading: false, staffRecords: [{ id: 'staff-1' }, { id: 'staff-2' }], staffInfo: { id: 'staff-1' } };
jest.mock('../../../hooks/useCurrentStaff', () => ({ useCurrentStaff: () => mockStaff }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const BIZ = { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', address: null, phones: null, tz: 'Asia/Bishkek', role: 'owner' };

const FEATURES = [
    { key: 'walk_in_queue', mode: 'off' },
    { key: 'digest_email', on: true },
    { key: 'digest_push', on: false },
    { key: 'client_chat', on: false, block: 'not_in_plan' },
];
const settings = (off: string[] = []) => ({
    ok: true,
    sections: ['supplies', 'visit_packages', 'promotions', 'assistant', 'reports'].map((key) => ({ key, state: off.includes(key) ? 'off' : 'on' })),
    features: FEATURES,
    supplies_pending: 3,
    obligations: { packages: 4, package_clients: 3, package_visits: 11, promotions: 2, promotion_bookings: 5 },
});

type Answer = unknown | (() => unknown);
function mockApi(routes: Record<string, Answer>) {
    api.mockImplementation((async (endpoint: string) => {
        const key = Object.keys(routes).find((path) => endpoint.startsWith(path));
        if (key) {
            const answer = routes[key];
            return typeof answer === 'function' ? (answer as () => unknown)() : answer;
        }
        if (endpoint === '/api/mobile/manager/businesses') return { ok: true, data: [BIZ] };
        if (endpoint.startsWith('/api/mobile/manager/bookings')) {
            return { ok: true, data: [], timezone: 'Asia/Bishkek', page: { offset: 0, limit: 30, has_more: false, next_offset: null } };
        }
        if (endpoint === '/api/dashboard/assistant/quota') return { ok: true, enabled: true, used: 0, quota: 10 };
        return { ok: true };
    }) as typeof apiRequest);
}

const member = (off: string[], canEdit = true) => ({ ok: true, biz_id: 'biz-1', can_edit: canEdit, sections: Object.fromEntries(off.map((key) => [key, 'off'])) });
const show = (element: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{element}</QueryClientProvider>);
const puts = () => api.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT').map(([path, init]) => [path, JSON.parse(String((init as RequestInit).body))]);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    mockRoute.params = { bizId: 'biz-1' };
    mockConfirm.mockResolvedValue(true);
});

describe('the menu of the Business tab', () => {
    it('every item is either always there or belongs to a section', () => {
        const always = ['overview', 'bookings', 'clients', 'services', 'staff', 'branches', 'roleApplications', 'billing', 'settings'];
        expect(MANAGE_MENU.filter((item) => !item.section).map((item) => item.key)).toEqual(always);
        expect(Object.fromEntries(MANAGE_MENU.filter((item) => item.section).map((item) => [item.key, item.section]))).toEqual({
            supplies: 'supplies', finance: 'finance', analytics: 'reports', assistant: 'assistant', visitPackages: 'visit_packages',
        });
    });

    it('hides what the owner switched off and leads back to it', async () => {
        mockApi({ '/api/me/business-sections': member(['reports', 'assistant']) });
        show(<DashboardScreen />);
        fireEvent.press(await screen.findByTestId('manage-more-sections', {}, { timeout: 5000 }));
        expect(screen.getByText('Ещё разделы (2)')).toBeTruthy();
        expect(screen.queryByTestId('manage-analytics')).toBeNull();
        expect(screen.queryByTestId('manage-assistant')).toBeNull();
        expect(screen.getByTestId('manage-finance')).toBeTruthy();
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageSections', expect.objectContaining({ bizId: 'biz-1' })));
    });

    it('does not flash a section before the answer, and shows all after a failure', async () => {
        let fail: (error: Error) => void = () => undefined;
        mockApi({ '/api/me/business-sections': () => new Promise((_, reject) => { fail = reject; }) });
        show(<DashboardScreen />);
        expect(await screen.findByTestId('manage-finance', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('manage-analytics')).toBeNull();
        // An older server has no such route.
        fail(new ApiError('Not found', 404, {}));
        expect(await screen.findByTestId('manage-analytics')).toBeTruthy();
        expect(screen.queryByTestId('manage-more-sections')).toBeNull();
    });

    it('someone who cannot change sections gets no «Ещё разделы»', async () => {
        mockApi({ '/api/me/business-sections': member(['reports'], false) });
        show(<DashboardScreen />);
        expect(await screen.findByTestId('manage-finance', {}, { timeout: 5000 })).toBeTruthy();
        await waitFor(() => expect(screen.queryByTestId('manage-analytics')).toBeNull());
        expect(screen.queryByTestId('manage-more-sections')).toBeNull();
    });
});

describe('a screen of a hidden section', () => {
    const Content = () => <Text>Содержимое</Text>;

    it('the owner switches it on right there', async () => {
        let off = ['supplies'];
        mockApi({
            '/api/me/business-sections': () => member(off),
            '/api/dashboard/sections': () => { off = []; return settings(); },
        });
        const Gated = withManageSection(Content, 'supplies');
        show(<Gated />);
        expect(screen.queryByText('Содержимое')).toBeNull();
        expect(await screen.findByText('Раздел «Закупки» выключен')).toBeTruthy();
        fireEvent.press(screen.getByTestId('section-turn-on'));
        expect(await screen.findByText('Содержимое')).toBeTruthy();
        expect(puts()).toEqual([['/api/dashboard/sections', { section: 'supplies', on: true }]]);
    });

    it('a master reads whom to ask, for the card the push names', async () => {
        mockRoute.params = { staffId: 'staff-2' };
        mockApi({ '/api/me/business-sections': member(['supplies'], false) });
        const Gated = withStaffSection(Content, 'supplies');
        show(<Gated />);
        expect(await screen.findByText('Данные сохранены. Попросите владельца включить раздел в «Настройки → Разделы».')).toBeTruthy();
        expect(screen.queryByTestId('section-turn-on')).toBeNull();
        expect(api).toHaveBeenCalledWith('/api/me/business-sections?staffId=staff-2');
    });

    it('opens when the states cannot be read', async () => {
        mockApi({ '/api/me/business-sections': () => Promise.reject(new Error('offline')) });
        const Gated = withManageSection(Content, 'reports');
        show(<Gated />);
        expect(await screen.findByText('Содержимое')).toBeTruthy();
    });
});

describe('visit packages switched off while clients still have visits', () => {
    const PLANS = { ok: true, data: { plans: [] } };
    const SOLD = {
        id: 'pkg-1', client_id: 'c-1', client_name: 'Айпери', plan_id: 'p-1', remaining_visits: 2, valid_until: '2027-01-01',
        purchased_at: '2026-12-01T06:00:00Z', plan_name_ru: '5 визитов', visits_total: 5, kind: 'prepaid', sale_price: 4000, payment_method: 'cash', status: 'active', refund_preview: 1600,
    };
    const closing = { ok: true, biz_id: 'biz-1', can_edit: true, sections: { visit_packages: 'closing' } };
    const routes = {
        '/api/me/business-sections': closing,
        '/api/dashboard/visit-package-plans': PLANS,
        '/api/dashboard/visit-packages': { ok: true, data: { packages: [SOLD] } },
    };
    const Packages = withManageSection(ManageVisitPackagesScreen, 'visit_packages');

    it('the menu item stays', async () => {
        mockApi(routes);
        show(<DashboardScreen />);
        expect(await screen.findByTestId('manage-visitPackages', {}, { timeout: 5000 })).toBeTruthy();
    });

    it('the screen serves the sold ones: no plans and no «create», the refund stays', async () => {
        mockApi(routes);
        show(<Packages />);
        expect(await screen.findByText('Айпери', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Продажа пакетов выключена')).toBeTruthy();
        expect(screen.getByText(/Пакетов с неиспользованными визитами: 1\./)).toBeTruthy();
        expect(screen.queryByTestId('visit-packages-tabs')).toBeNull();
        expect(screen.getByText('Отменить пакет')).toBeTruthy();
        fireEvent.press(screen.getByTestId('section-turn-on'));
        await waitFor(() => expect(puts()).toEqual([['/api/dashboard/sections', { section: 'visit_packages', on: true }]]));
    });

    it('a form that creates a plan is closed', async () => {
        mockApi(routes);
        const Form = withManageSection(() => <Text>Форма</Text>, 'visit_packages', { createsNew: true });
        show(<Form />);
        expect(await screen.findByText('Раздел «Пакеты визитов» выключен')).toBeTruthy();
        expect(screen.queryByText('Форма')).toBeNull();
    });
});

describe('ManageSectionsScreen', () => {
    const open = () => show(<ManageSectionsScreen
        navigation={{ navigate: mockNavigate } as never}
        route={{ key: 'k', name: 'ManageSections', params: { bizId: 'biz-1' } } as never}
    />);

    it('asks before hiding, names the waiting items, and does nothing when the owner steps back', async () => {
        mockConfirm.mockResolvedValue(false);
        mockApi({ '/api/dashboard/sections': settings() });
        open();
        fireEvent(await screen.findByTestId('section-switch-supplies'), 'press');
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: 'Выключить раздел «Закупки»?', confirmLabel: 'Выключить' });
        expect(mockConfirm.mock.calls[0][0].message).toContain('Сейчас в списках пунктов: 3.');
        expect(mockConfirm.mock.calls[0][0].message).toContain('Цена тарифа не меняется.');
        expect(puts()).toEqual([]);
    });

    it('packages: what clients keep is said before switching off', async () => {
        mockConfirm.mockResolvedValue(false);
        mockApi({ '/api/dashboard/sections': settings() });
        open();
        fireEvent(await screen.findByTestId('section-switch-visit_packages'), 'press');
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        const { message } = mockConfirm.mock.calls[0][0];
        expect(message).toContain('Купленные пакеты остаются у клиентов: визиты списываются как обычно, деньги можно вернуть.');
        expect(message).toContain('Клиентов с неиспользованными визитами: 3, визитов осталось: 11.');
    });

    it('promotions: what clients see, and that they do not start again by themselves', async () => {
        mockConfirm.mockResolvedValue(false);
        mockApi({ '/api/dashboard/sections': settings() });
        open();
        fireEvent(await screen.findByTestId('section-switch-promotions'), 'press');
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        const { message } = mockConfirm.mock.calls[0][0];
        expect(message).toContain('Клиенты перестанут видеть акции на странице салона, при записи и в приложении. Для тех, кто уже записался, скидки сохранятся.');
        expect(message).toContain('Действующих акций: 2. Они остановятся, и сами потом не включатся: когда вернёте раздел, запустите нужные заново. Будущих записей клиентов в филиалах с акциями: 5.');
    });

    it('packages closing: the switch is off and the row says why the item is still in the menu', async () => {
        const answer = settings();
        answer.sections[1].state = 'closing';
        mockApi({ '/api/dashboard/sections': answer });
        open();
        expect(await screen.findByText('Выключен. Пункт останется в меню, пока у клиентов есть неиспользованные визиты.')).toBeTruthy();
        fireEvent(screen.getByTestId('section-switch-visit_packages'), 'press');
        await waitFor(() => expect(puts()).toEqual([['/api/dashboard/sections', { section: 'visit_packages', on: true }]]));
    });

    it('hiding the reports can stop the weekly summary, through its own route', async () => {
        mockApi({ '/api/dashboard/sections': settings() });
        open();
        fireEvent(await screen.findByTestId('section-switch-reports'), 'press');
        await waitFor(() => expect(puts()).toEqual([
            ['/api/dashboard/sections', { section: 'reports', on: false }],
            ['/api/dashboard/weekly-digest', { email_enabled: false }],
        ]));
        expect(mockConfirm).toHaveBeenCalledTimes(2);
        expect(await screen.findByText('Сохранено')).toBeTruthy();
    });

    it('the website opened another business: says so, not «Сохранено»', async () => {
        const message = 'Открыт другой бизнес. Обновите экран и повторите.';
        mockApi({
            '/api/dashboard/sections': settings(),
            '/api/dashboard/contact-settings': () => Promise.reject(new ApiError(message, 409, { error: 'business_mismatch', message })),
        });
        open();
        fireEvent.press(await screen.findByTestId('section-queue-staff'));
        expect(await screen.findByText(message)).toBeTruthy();
        expect(screen.queryByText('Сохранено')).toBeNull();
        const call = api.mock.calls.find(([path]) => path === '/api/dashboard/contact-settings');
        expect(JSON.stringify(call?.[1]?.headers)).toContain('biz-1');
    });

    it('no queue block when the server could not read it', async () => {
        mockApi({ '/api/dashboard/sections': { ...settings(), features: FEATURES.slice(1) } });
        open();
        expect(await screen.findByTestId('section-switch-supplies')).toBeTruthy();
        expect(screen.queryByTestId('section-queue-off')).toBeNull();
    });

    it('changes the queue where its settings do, and says why the chat cannot be switched on', async () => {
        mockApi({ '/api/dashboard/sections': settings() });
        open();
        fireEvent.press(await screen.findByTestId('section-queue-staff'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/contact-settings', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ walkInQueue: { mode: 'staff' } }),
        })));
        expect(screen.getByText(/Не входит в ваш тариф\./)).toBeTruthy();
    });
});
