import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';

import { launchChecklistFixture } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';
import { apiRequest } from '../../../lib/api';
import ManageStaffListScreen from '../../../screens/manageStaff/ManageStaffListScreen';
import ManageStaffNewScreen from '../../../screens/manageStaff/ManageStaffNewScreen';
import { staffQueryKeys } from '../../../screens/manageStaff/queryKeys';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
let mockBranches: { id: string; name: string }[] = [{ id: 'b1', name: 'Центр' }];
jest.mock('../../../lib/supabase', () => {
    const query = { select: jest.fn(), eq: jest.fn(), order: jest.fn() };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockImplementation(async () => ({ data: mockBranches, error: null }));
    return { supabase: { from: jest.fn(() => query), auth: { getSession: jest.fn() } } };
});

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = {};
/** Coming back to the screen. */
let mockFocus: () => void = () => undefined;
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
    useFocusEffect: (effect: () => void) => { mockFocus = effect; jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]); },
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn(async () => true) }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const route = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };

type Posted = { endpoint: string; body: unknown };
let posted: Posted[] = [];
let canAddSelf = false;

function serve(answers: Record<string, unknown> = {}) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (options?.method === 'POST') {
            posted.push({ endpoint, body: options.body ? JSON.parse(String(options.body)) : null });
            return answers[endpoint] ?? { ok: true, data: {} };
        }
        if (endpoint === '/api/dashboard/overview') {
            return {
                ok: true,
                data: {
                    staffApplications: null, bizName: 'Low Fade', bizCity: null, formattedDate: '2026-11-26T06:00:00Z', timezone: 'Asia/Bishkek',
                    bookingsToday: 0, staffActive: 1, servicesActive: 1, branchesCount: 1,
                    launchChecklist: launchChecklistFixture(['branch', 'services', 'staff'], { serviceStaff: 1 }),
                    needOnboarding: true, canAddSelfAsStaff: canAddSelf,
                    ratingScore: null, ratingConfigScope: null, ratingWeights: null,
                },
            };
        }
        if (endpoint === '/api/dashboard/staff') {
            return {
                ok: true,
                data: {
                    rows: [
                        { id: 'st-name', full_name: 'Айгуль', is_active: true, branch_id: 'b1', branches: { name: 'Центр' }, has_account: false },
                        { id: 'st-acc', full_name: 'Бекзат', is_active: true, branch_id: 'b1', branches: { name: 'Центр' }, has_account: true },
                    ],
                    pendingInvitationStaffIds: [],
                    staffApplications: null,
                    business: { name: 'Low Fade', city: null },
                },
            };
        }
        return { ok: true, items: [] };
    });
}

const renderWithClient = (node: React.ReactElement, client = createTestQueryClient()) => render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    posted = [];
    canAddSelf = false;
    mockBranches = [{ id: 'b1', name: 'Центр' }];
    mockParams = { ...route };
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    serve();
});

describe('ManageStaffNewScreen (/dashboard/staff/new)', () => {
    test('by name: name required, wrong phone stays local, then an unlinked card and the next launch step', async () => {
        renderWithClient(<ManageStaffNewScreen />);

        fireEvent.press(await screen.findByTestId('manage-staff-new-by-name-submit', {}, { timeout: 5000 }));
        expect(screen.getByText('Укажите имя мастера.')).toBeTruthy();

        fireEvent.changeText(screen.getByTestId('manage-staff-new-name'), ' Айгуль ');
        fireEvent.changeText(screen.getByTestId('manage-staff-new-phone'), '0555 12');
        fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));
        expect(screen.getByText('Введите 9 цифр после +996. Номер другой страны начните с «+».')).toBeTruthy();
        expect(posted).toEqual([]);

        fireEvent.changeText(screen.getByTestId('manage-staff-new-phone'), '0555 123 456');
        fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));

        expect(await screen.findByText('Мастер «Айгуль» добавлен.')).toBeTruthy();
        expect(posted).toEqual([{ endpoint: '/api/staff/create', body: { full_name: 'Айгуль', phone: '+996555123456', branch_id: 'b1', is_active: true } }]);
        await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Готово', 'Следующий шаг: Кто какие услуги делает', expect.any(Array)));
        // «Перейти» opens the next step's screen.
        const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
        buttons.find((b) => b.text === 'Перейти')?.onPress?.();
        expect(mockNavigate).toHaveBeenCalledWith('ManageServiceEdit', { ...route, serviceId: 's1' });
    });

    test('by account: the hint asks for an exact phone or e-mail, not a name', async () => {
        renderWithClient(<ManageStaffNewScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-new-mode-byAccount', {}, { timeout: 5000 }));
        expect(screen.getByText('Точный телефон или e-mail')).toBeTruthy();
        expect(screen.queryByText(/ФИО/)).toBeNull();
        expect(screen.getByTestId('manage-staff-new-create')).toBeTruthy();
        // One line says what happens; the branch is asked when somebody is found.
        expect(screen.getByText(/В команде он появится, когда примет его в личном кабинете/)).toBeTruthy();
        expect(screen.queryByTestId('manage-staff-new-branch-b1')).toBeNull();
    });

    test('by account: the only one found is chosen, another search forgets the former person', async () => {
        const person = (id: string) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, phone: null });
        serve({ '/api/users/search': { ok: true, items: [person('first')] }, '/api/staff/create-from-user': { ok: true, data: { status: 'pending' } } });
        renderWithClient(<ManageStaffNewScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-new-mode-byAccount', {}, { timeout: 5000 }));
        const find = (q: string) => {
            fireEvent.changeText(screen.getByTestId('manage-staff-new-query'), q);
            fireEvent(screen.getByTestId('manage-staff-new-query'), 'submitEditing');
        };
        find('first@example.test');
        expect(await screen.findByText('Person first')).toBeTruthy();

        serve({ '/api/users/search': { ok: true, items: [] } });
        find('nobody@example.test');
        expect(await screen.findByText(/Никого не нашли/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('manage-staff-new-create'));
        expect(mockShowToast).toHaveBeenCalledWith('Выберите пользователя', 'error');
        expect(posted.map((p) => p.endpoint)).not.toContain('/api/staff/create-from-user');

        serve({ '/api/users/search': { ok: true, items: [person('second')] }, '/api/staff/create-from-user': { ok: true, data: { status: 'pending' } } });
        find('second@example.test');
        expect(await screen.findByText('Person second')).toBeTruthy();
        fireEvent.press(screen.getByTestId('manage-staff-new-create'));
        expect(await screen.findByText('Приглашение отправлено. Сотрудник появится в команде после подтверждения.')).toBeTruthy();
        expect(posted.at(-1)).toEqual({ endpoint: '/api/staff/create-from-user', body: { user_id: 'second', branch_id: 'b1', is_active: true } });
        expect(screen.queryByText('Person second')).toBeNull();
    });

    test('without a branch the screen offers the branch, and coming back with one shows the form', async () => {
        mockBranches = [];
        renderWithClient(<ManageStaffNewScreen />);
        fireEvent.press(await screen.findByTestId('add-branch-first', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBranchEdit', route);
        expect(screen.queryByTestId('manage-staff-new-by-name-submit')).toBeNull();

        mockBranches = [{ id: 'b1', name: 'Центр' }];
        act(() => mockFocus());
        expect(await screen.findByTestId('manage-staff-new-by-name-submit', {}, { timeout: 5000 })).toBeTruthy();
    });

    test('opened again after a branch was added: the old empty list is read again before anything is said', async () => {
        const client = createTestQueryClient();
        // As in the app: what was read is fresh for five minutes.
        client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, staleTime: 5 * 60 * 1000 } });
        client.setQueryData([...staffQueryKeys.business('biz-1'), 'branches'], []);
        renderWithClient(<ManageStaffNewScreen />, client);
        expect(screen.queryByTestId('add-branch-first')).toBeNull();
        expect(await screen.findByTestId('manage-staff-new-by-name-submit', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('add-branch-first')).toBeNull();
    });

    test('opened without a connection: that is said, not «no branch»; a card is linked without the list', async () => {
        onlineManager.setOnline(false);
        try {
            const view = renderWithClient(<ManageStaffNewScreen />);
            expect(await screen.findByText('Не удалось загрузить данные', {}, { timeout: 5000 })).toBeTruthy();
            expect(screen.queryByTestId('add-branch-first')).toBeNull();
            view.unmount();

            mockParams = { ...route, staffId: 'st-name', staffName: 'Айгуль' };
            renderWithClient(<ManageStaffNewScreen />);
            expect(await screen.findByTestId('manage-staff-new-query', {}, { timeout: 5000 })).toBeTruthy();
        } finally {
            onlineManager.setOnline(true);
        }
    });

    test('«Я сам работаю мастером» only while the owner has no card; one tap posts /api/staff/self', async () => {
        canAddSelf = true;
        serve({ '/api/staff/self': { ok: true, data: { staff_id: 'card-1', status: 'created' } } });
        renderWithClient(<ManageStaffNewScreen />);

        fireEvent.press(await screen.findByTestId('manage-staff-new-self-button', {}, { timeout: 5000 }));
        await waitFor(() => expect(posted.map((p) => p.endpoint)).toEqual(['/api/staff/self']));
        expect(mockShowToast).toHaveBeenCalledWith('Ваша карточка мастера готова. Вы по-прежнему владелец.', 'success');
        await waitFor(() => expect(screen.queryByTestId('manage-staff-new-self')).toBeNull());
    });

    test('without the offer the self action is hidden', async () => {
        renderWithClient(<ManageStaffNewScreen />);
        expect(await screen.findByTestId('manage-staff-new-by-name-submit', {}, { timeout: 5000 })).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/overview', { headers: { 'X-Kezek-Biz-Id': expect.any(String) } }));
        expect(screen.queryByTestId('manage-staff-new-self')).toBeNull();
    });

    test('link mode: invites the found account to the existing card', async () => {
        mockParams = { ...route, staffId: 'st-name', staffName: 'Айгуль' };
        serve({ '/api/users/search': { ok: true, items: [{ id: 'acc', full_name: 'Айгуль К.', email: null, phone: '+996555123456' }] } });
        renderWithClient(<ManageStaffNewScreen />);

        expect(await screen.findByText('Связать карточку «Айгуль» с аккаунтом', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('manage-staff-new-mode')).toBeNull();
        fireEvent.changeText(screen.getByTestId('manage-staff-new-query'), '+996555123456');
        fireEvent(screen.getByTestId('manage-staff-new-query'), 'submitEditing');
        fireEvent.press(await screen.findByText('Айгуль К.'));
        fireEvent.press(screen.getByTestId('manage-staff-new-create'));

        await waitFor(() => expect(posted.at(-1)).toEqual({ endpoint: '/api/staff/create-from-user', body: { user_id: 'acc', staff_id: 'st-name' } }));
    });
});

describe('ManageStaffListScreen: cards without an account and the empty list', () => {
    test('«Связать с аккаунтом» only on a card without an account', async () => {
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-link-st-name', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', { ...route, staffId: 'st-name', staffName: 'Айгуль' });
        expect(screen.queryByTestId('manage-staff-link-st-acc')).toBeNull();
    });

    test('an empty list offers «Добавить сотрудника» as its primary action', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff'
            ? { ok: true, data: { rows: [], pendingInvitationStaffIds: [], staffApplications: null, business: { name: null, city: null } } }
            : { ok: true }));
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-empty-add', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', route);
    });
});
