import React from 'react';
import { Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';

import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';
import { apiRequest } from '../../../lib/api';
import { launchTold } from '../../../screens/manage/overview/overviewData';
import ManageStaffListScreen from '../../../screens/manageStaff/ManageStaffListScreen';
import ManageStaffNewScreen from '../../../screens/manageStaff/ManageStaffNewScreen';
import { staffQueryKeys } from '../../../screens/manageStaff/queryKeys';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
/** What the owner's three tables answer; readCardBranches ends every read with `order`. */
let mockTables: Record<string, unknown[]> = {};
/** A request that never left the phone. */
let mockTablesError: Error | null = null;
jest.mock('../../../lib/supabase', () => ({
    supabase: {
        from: jest.fn((table: string) => {
            const query = { select: jest.fn(), eq: jest.fn(), order: jest.fn(async () => (mockTablesError ? { data: null, error: mockTablesError } : { data: mockTables[table] ?? [], error: null })) };
            query.select.mockReturnValue(query);
            query.eq.mockReturnValue(query);
            return query;
        }),
        auth: { getSession: jest.fn() },
    },
}));

const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, unknown> = {};
/** Coming back to the screen. */
let mockFocus: () => void = () => undefined;
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, replace: mockReplace, push: mockPush, goBack: jest.fn() }),
    useFocusEffect: (effect: () => void) => { mockFocus = effect; jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]); },
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const share = jest.spyOn(Share, 'share');
const route = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };

const CENTRE = { id: 'b1', name: 'Центр' };
const service = (id: string, name_ru: string, more = {}) => ({ id, branch_id: 'b1', name_ru, name_ky: null, name_en: null, active: true, ...more });
/** Every day but Sunday. */
const HOURS = [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({
    branch_id: 'b1', day_of_week, intervals: day_of_week === 0 ? [] : [{ start: '09:00', end: '18:00' }], breaks: [],
}));
/** The answer of the server about a card with everything on it. */
const SET_UP = { services_linked: 2, schedule_initialized: true, schedule_error: null };

type Posted = { endpoint: string; body: unknown };
let posted: Posted[] = [];
let canAddSelf = false;
let checklist = launchChecklistFixture(ALL_LAUNCH_STEPS);

function serve(answers: Record<string, unknown> = {}) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (options?.method === 'POST') {
            posted.push({ endpoint, body: options.body ? JSON.parse(String(options.body)) : null });
            const answer = answers[endpoint] ?? { ok: true, data: { id: 'st-new', ...SET_UP } };
            if (answer instanceof Error) throw answer;
            return answer;
        }
        if (endpoint === '/api/dashboard/overview') {
            return {
                ok: true,
                data: {
                    staffApplications: null, bizName: 'Low Fade', bizCity: null, formattedDate: '2026-11-26T06:00:00Z', timezone: 'Asia/Bishkek',
                    bookingsToday: 0, staffActive: 1, servicesActive: 1, branchesCount: 1,
                    launchChecklist: checklist, bookingLink: 'https://kelchi.kg/b/low-fade/booking',
                    needOnboarding: !checklist.ready, canAddSelfAsStaff: canAddSelf,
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
const byNameForm = () => screen.findByTestId('manage-staff-new-by-name-submit', {}, { timeout: 5000 });
const addAigul = async () => {
    await byNameForm();
    fireEvent.changeText(screen.getByTestId('manage-staff-new-name'), ' Айгуль ');
    fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));
    return screen.findByText('Мастер «Айгуль» добавлен.', {}, { timeout: 5000 });
};
const created = () => posted.filter(({ endpoint }) => endpoint !== '/api/users/search');

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    posted = [];
    canAddSelf = false;
    checklist = launchChecklistFixture(ALL_LAUNCH_STEPS);
    launchTold('biz-1');
    mockConfirm.mockResolvedValue(false);
    share.mockResolvedValue({ action: 'sharedAction' });
    mockTables = { branches: [CENTRE], services: [service('s1', 'Стрижка'), service('s2', 'Укладка', { active: false })], branch_working_hours: HOURS };
    mockTablesError = null;
    mockParams = { ...route };
    serve();
});

describe('ManageStaffNewScreen (/dashboard/staff/new)', () => {
    test('by name: what is wrong stands under the fields, then the card gets every service and the hours of the branch', async () => {
        renderWithClient(<ManageStaffNewScreen />);

        fireEvent.press(await byNameForm());
        expect(screen.getByText('Укажите имя мастера.')).toBeTruthy();

        fireEvent.changeText(screen.getByTestId('manage-staff-new-name'), ' Айгуль ');
        expect(screen.queryByText('Укажите имя мастера.')).toBeNull();
        fireEvent.changeText(screen.getByTestId('manage-staff-new-phone'), '0555 12');
        fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));
        expect(screen.getByText('Введите 9 цифр после +996. Номер другой страны начните с «+».')).toBeTruthy();
        expect(posted).toEqual([]);

        // One branch: there is nothing to choose. The hidden service is marked, the week is said in words.
        expect(screen.queryByTestId('manage-staff-new-branch-b1')).toBeNull();
        expect(screen.getByText('Скрыта')).toBeTruthy();
        expect(screen.getByText(/09:00–18:00/)).toBeTruthy();

        fireEvent.changeText(screen.getByTestId('manage-staff-new-phone'), '0555 123 456');
        fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));

        expect(await screen.findByText('Мастер «Айгуль» добавлен.')).toBeTruthy();
        expect(posted).toEqual([{
            endpoint: '/api/staff/create',
            body: { full_name: 'Айгуль', phone: '+996555123456', branch_id: 'b1', is_active: true, service_ids: ['s1', 's2'], schedule: 'branch' },
        }]);
        expect(screen.getByText('Услуг: 2. График как у филиала.')).toBeTruthy();
        // The business takes bookings: nobody is told what to do next.
        expect(mockConfirm).not.toHaveBeenCalled();

        fireEvent.press(screen.getByTestId('manage-staff-new-open'));
        expect(mockReplace).toHaveBeenCalledWith('ManageStaffDetail', { ...route, staffId: 'st-new', staffName: 'Айгуль' });
        // «Добавить ещё мастера» is an empty form again.
        fireEvent.press(screen.getByTestId('manage-staff-new-more'));
        expect((await screen.findByTestId('manage-staff-new-name')).props.value).toBe('');
    });

    test('what the owner clears is not on the card', async () => {
        mockTables.branches = [CENTRE, { id: 'b2', name: 'Юг' }];
        mockTables.services.push({ ...service('s3', 'Маникюр'), branch_id: 'b2' });
        renderWithClient(<ManageStaffNewScreen />);
        await byNameForm();
        fireEvent.press(screen.getByTestId('manage-staff-new-services-s2'));
        fireEvent.press(screen.getByTestId('manage-staff-new-hours'));
        await addAigul();
        expect(created().at(-1)?.body).toEqual({ full_name: 'Айгуль', phone: null, branch_id: 'b1', is_active: true, service_ids: ['s1'] });

        // Another branch: its own services, and no hours to take over.
        fireEvent.press(screen.getByTestId('manage-staff-new-more'));
        fireEvent.press(await screen.findByTestId('manage-staff-new-branch-b2'));
        expect(screen.queryByTestId('manage-staff-new-services-s1')).toBeNull();
        expect(screen.queryByTestId('manage-staff-new-hours')).toBeNull();
        await addAigul();
        expect(created().at(-1)?.body).toEqual({ full_name: 'Айгуль', phone: null, branch_id: 'b2', is_active: true, service_ids: ['s3'] });
    });

    test('what could not be saved with the card is said, and the form is kept when the card itself was refused', async () => {
        serve({ '/api/staff/create': new Error('offline') });
        renderWithClient(<ManageStaffNewScreen />);
        await byNameForm();
        fireEvent.changeText(screen.getByTestId('manage-staff-new-name'), 'Айгуль');
        fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));
        expect(await screen.findByText('Не удалось создать сотрудника', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('manage-staff-new-name').props.value).toBe('Айгуль');

        serve({ '/api/staff/create': { ok: true, data: { id: 'st-new', services_linked: null, schedule_initialized: false, schedule_error: 'failed' } } });
        fireEvent.press(screen.getByTestId('manage-staff-new-by-name-submit'));
        expect(await screen.findByText('Услуги не сохранились: отметьте их в карточке. График не сохранился: задайте его в карточке.', {}, { timeout: 5000 })).toBeTruthy();
    });

    test('while the business is being launched the next step is offered after the card', async () => {
        checklist = launchChecklistFixture(['branch', 'services']);
        renderWithClient(<ManageStaffNewScreen />);
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/overview', expect.anything()));
        await byNameForm();
        checklist = launchChecklistFixture(['branch', 'services', 'staff'], { serviceStaff: 1 });
        mockConfirm.mockResolvedValueOnce(true);
        await addAigul();
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Готово. Следующий шаг: Кто какие услуги делает', confirmLabel: 'Отметить мастеров' })));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageServiceEdit', { ...route, serviceId: 's1' }));
    });

    test('the master is invited by a link at once: the share sheet opens, and the button opens it again', async () => {
        serve({ '/api/staff/st-new/invitation/link': { ok: true, data: { link: 'https://kelchi.kg/invite#code', expires_at: '2026-12-01T06:00:00Z' } } });
        renderWithClient(<ManageStaffNewScreen />);
        await addAigul();
        expect(screen.getByText(/У мастера пока нет входа в Kelchi/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('staff-access-make'));

        const message = 'Здравствуйте, Айгуль! «Low Fade» приглашает вас в Kelchi: там ваши записи и график. Откройте ссылку и войдите: https://kelchi.kg/invite#code';
        await waitFor(() => expect(share).toHaveBeenCalledWith({ message }));
        expect(await screen.findByText('Ссылка готова. Отправьте её мастеру.')).toBeTruthy();
        expect(screen.getByText(/Ссылка для одного человека, действует до 1 дек/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('staff-access-send'));
        await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
        expect(created().filter(({ endpoint }) => endpoint.endsWith('/invitation/link'))).toHaveLength(1);
    });

    test('a link that was not made is said next to the button; the account can be looked for instead', async () => {
        serve({ '/api/staff/st-new/invitation/link': new Error('offline') });
        renderWithClient(<ManageStaffNewScreen />);
        await addAigul();
        fireEvent.press(screen.getByTestId('staff-access-make'));
        expect(await screen.findByText('Не получилось. Проверьте интернет и повторите.', {}, { timeout: 5000 })).toBeTruthy();
        expect(share).not.toHaveBeenCalled();
        fireEvent.press(screen.getByTestId('staff-access-find'));
        expect(mockPush).toHaveBeenCalledWith('ManageStaffNew', { ...route, staffId: 'st-new', staffName: 'Айгуль' });
    });

    test('by account: one line says what happens, and nothing else is asked until somebody is found', async () => {
        renderWithClient(<ManageStaffNewScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-new-mode-byAccount', {}, { timeout: 5000 }));
        expect(screen.getByText('Точный телефон или e-mail')).toBeTruthy();
        expect(screen.getByText(/Найдите человека по точному телефону или e-mail/)).toBeTruthy();
        for (const id of ['manage-staff-new-create', 'manage-staff-new-services-s1', 'manage-staff-new-hours']) expect(screen.queryByTestId(id)).toBeNull();
    });

    test('by account: the only one found is chosen, another search forgets the former person', async () => {
        const person = (id: string) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, phone: null });
        const search = (items: unknown[], status = 'pending') => serve({
            '/api/users/search': { ok: true, items }, '/api/staff/create-from-user': { ok: true, data: { id: 'st-new', status, ...SET_UP } },
        });
        search([person('first')]);
        renderWithClient(<ManageStaffNewScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-new-mode-byAccount', {}, { timeout: 5000 }));
        const find = (q: string) => {
            fireEvent.changeText(screen.getByTestId('manage-staff-new-query'), q);
            fireEvent(screen.getByTestId('manage-staff-new-query'), 'submitEditing');
        };
        find('first@example.test');
        expect(await screen.findByText('Person first')).toBeTruthy();

        search([]);
        find('nobody@example.test');
        expect(await screen.findByText(/Никого не нашли/)).toBeTruthy();
        expect(screen.queryByTestId('manage-staff-new-create')).toBeNull();

        // On the team already: nothing was created, and it is said next to the button.
        search([person('mate')], 'already_staff');
        find('mate@example.test');
        fireEvent.press(await screen.findByTestId('manage-staff-new-create'));
        expect(await screen.findByText('Этот пользователь уже в команде бизнеса.')).toBeTruthy();

        search([person('second')]);
        find('second@example.test');
        expect(await screen.findByText('Person second')).toBeTruthy();
        expect(screen.queryByText('Этот пользователь уже в команде бизнеса.')).toBeNull();
        fireEvent.press(screen.getByTestId('manage-staff-new-create'));
        expect(await screen.findByText('Приглашение отправлено: Person second')).toBeTruthy();
        expect(screen.getByText(/Карточка уже в команде\..* Услуг: 2\. График как у филиала\./)).toBeTruthy();
        expect(posted.at(-1)).toEqual({
            endpoint: '/api/staff/create-from-user', body: { user_id: 'second', branch_id: 'b1', is_active: true, service_ids: ['s1', 's2'], schedule: 'branch' },
        });
        // Their account is invited already: no link is offered.
        expect(screen.queryByTestId('staff-access')).toBeNull();
    });

    test('without a branch the screen offers the branch, and coming back with one shows the form', async () => {
        mockTables.branches = [];
        renderWithClient(<ManageStaffNewScreen />);
        fireEvent.press(await screen.findByTestId('add-branch-first', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBranchEdit', route);
        expect(screen.queryByTestId('manage-staff-new-by-name-submit')).toBeNull();

        mockTables.branches = [CENTRE];
        act(() => mockFocus());
        expect(await byNameForm()).toBeTruthy();
    });

    test('opened again after a branch was added: the old empty list is read again before anything is said', async () => {
        const client = createTestQueryClient();
        // As in the app: what was read is fresh for five minutes.
        client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, staleTime: 5 * 60 * 1000 } });
        client.setQueryData([...staffQueryKeys.business('biz-1'), 'card-branches'], []);
        renderWithClient(<ManageStaffNewScreen />, client);
        expect(screen.queryByTestId('add-branch-first')).toBeNull();
        expect(await byNameForm()).toBeTruthy();
        expect(screen.queryByTestId('add-branch-first')).toBeNull();
    });

    test('opened without a connection: that is said, not «no branch»; a card is linked without the list', async () => {
        onlineManager.setOnline(false);
        mockTablesError = new TypeError('Network request failed');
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

    test('«Я тоже работаю мастером» only while the owner has no card; one tap makes it with everything on it', async () => {
        canAddSelf = true;
        serve({ '/api/staff/self': { ok: true, data: { staff_id: 'card-1', status: 'created', ...SET_UP } } });
        renderWithClient(<ManageStaffNewScreen />);

        fireEvent.press(await screen.findByTestId('manage-staff-new-self-button', {}, { timeout: 5000 }));
        expect(await screen.findByText('Ваша карточка мастера готова. Вы по-прежнему владелец.')).toBeTruthy();
        expect(posted).toEqual([{ endpoint: '/api/staff/self', body: { set_up: true } }]);
        expect(screen.getByText('Услуг: 2. График как у филиала.')).toBeTruthy();
        // It is their own account: there is nobody to invite.
        expect(screen.queryByTestId('staff-access')).toBeNull();
    });

    test('without the offer the self action is hidden', async () => {
        renderWithClient(<ManageStaffNewScreen />);
        expect(await byNameForm()).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/overview', { headers: { 'X-Kezek-Biz-Id': expect.any(String) } }));
        expect(screen.queryByTestId('manage-staff-new-self')).toBeNull();
    });

    test('link mode: invites the found account to the existing card', async () => {
        mockParams = { ...route, staffId: 'st-name', staffName: 'Айгуль' };
        serve({
            '/api/users/search': { ok: true, items: [{ id: 'acc', full_name: 'Айгуль К.', email: null, phone: '+996555123456' }] },
            '/api/staff/create-from-user': { ok: true, data: { id: 'st-name', status: 'pending', services_linked: 0, schedule_initialized: false, schedule_error: null } },
        });
        renderWithClient(<ManageStaffNewScreen />);

        expect(await screen.findByText('Связать карточку «Айгуль» с аккаунтом', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('manage-staff-new-mode')).toBeNull();
        fireEvent.changeText(screen.getByTestId('manage-staff-new-query'), '+996555123456');
        fireEvent(screen.getByTestId('manage-staff-new-query'), 'submitEditing');
        fireEvent.press(await screen.findByText('Айгуль К.'));
        expect(screen.queryByTestId('manage-staff-new-services-s1')).toBeNull();
        fireEvent.press(screen.getByTestId('manage-staff-new-create'));

        // The card has had its services for long: the result says only that the invitation is sent.
        expect(await screen.findByText('Карточка уже в команде. Свои записи мастер увидит, когда примет приглашение в Kelchi.')).toBeTruthy();
        expect(posted.at(-1)).toEqual({ endpoint: '/api/staff/create-from-user', body: { user_id: 'acc', staff_id: 'st-name' } });
        expect(screen.queryByTestId('manage-staff-new-more')).toBeNull();
        fireEvent.press(screen.getByTestId('manage-staff-new-open'));
        expect(mockReplace).toHaveBeenCalledWith('ManageStaffDetail', expect.objectContaining({ staffId: 'st-name' }));
    });
});

describe('ManageStaffListScreen: the way to a new master', () => {
    test('an empty list says why to add the first one', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff'
            ? { ok: true, data: { rows: [], pendingInvitationStaffIds: [], staffApplications: null, business: { name: null, city: null } } }
            : { ok: true }));
        renderWithClient(<ManageStaffListScreen />);
        expect(await screen.findByText('Добавьте первого мастера, и клиенты смогут к нему записаться.', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('manage-staff-add'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', route);
    });
});
