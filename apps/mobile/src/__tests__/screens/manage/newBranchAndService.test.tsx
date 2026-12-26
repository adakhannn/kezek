/** The short forms of a new branch, its hours and a new service: what a client needs is asked, the rest is folded, and they are open to clients at once. */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import BranchEditScreen from '../../../screens/manage/catalog/BranchEditScreen';
import BranchScheduleScreen from '../../../screens/manage/catalog/BranchScheduleScreen';
import ServiceEditScreen from '../../../screens/manage/catalog/ServiceEditScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
const mockGuide = jest.fn();
jest.mock('../../../screens/manage/overview/launchNav', () => ({ useLaunchGuide: () => mockGuide }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
const params = { bizId: 'biz-1', bizName: 'Салон Гульмира', tz: 'Asia/Bishkek' };
const props = { navigation, route: { key: 'k', name: 'x', params } } as any; // eslint-disable-line @typescript-eslint/no-explicit-any

const noContacts = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null };
const branchesPage = {
    branches: [], branchLimit: 1, isSuperAdmin: false, canManageBranches: true, canCreateBranch: true,
    businessSlug: 'salon-gulmira', businessName: 'Салон Гульмира', businessContacts: { ...noContacts, contact_phone: '+996555000111' },
};
const servicesPage = (branches: { id: string; name: string }[]) => ({ services: [], branches, bizName: 'Салон Гульмира', bizCity: null, businessAudience: 'all' });

/** The last body sent to the address. */
const sent = (path: string) => JSON.parse(String(api.mock.calls.filter(([endpoint]) => endpoint === path).at(-1)![1]!.body));
const asked = (path: string) => api.mock.calls.filter(([endpoint]) => endpoint === path).length;

function staff(result: { data: unknown; error: unknown }) {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq']) builder[method] = jest.fn(() => builder);
    builder.order = jest.fn(async () => result);
    (supabase.from as jest.Mock).mockReturnValue(builder);
}

function open(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

beforeEach(() => {
    jest.clearAllMocks();
    staff({ data: [], error: null });
});

describe('a new branch', () => {
    const answers = (created: unknown) => api.mockImplementation(async (endpoint: string) => (endpoint === '/branches/create'
        ? { ok: true, data: created }
        : { ok: true, data: branchesPage }));

    test('asks the name, the address and the hours; the branch without an address says so itself', async () => {
        answers({ id: 'b1', schedule_saved: true });
        open(<BranchEditScreen {...props} />);
        fireEvent.press(await screen.findByTestId('branch-save', {}, { timeout: 10000 }));

        expect(await screen.findByText('Впишите название филиала.')).toBeTruthy();
        expect(screen.getByText('Впишите адрес: клиенты увидят, куда прийти.')).toBeTruthy();
        expect(asked('/branches/create')).toBe(0);
        // Nothing here that a first branch does not need: no numbers of a map point, no «Активен», the contacts are folded.
        for (const id of ['branch-lat', 'branch-active', 'branch-contact_phone', 'branch-open-schedule']) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.getByText('Сейчас клиенты видят контакты бизнеса.')).toBeTruthy();

        fireEvent.changeText(screen.getByTestId('branch-name'), 'Центр');
        fireEvent.press(screen.getByTestId('branch-no-address'));
        fireEvent.press(screen.getByTestId('branch-hours-day-0'));
        fireEvent.press(screen.getByTestId('branch-save'));

        await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
        const body = sent('/branches/create');
        expect(body).toMatchObject({ name: 'Центр', is_active: true });
        expect(body.schedule).toHaveLength(7);
        expect(body.schedule.find((day: { day_of_week: number }) => day.day_of_week === 1)).toEqual({ day_of_week: 1, intervals: [{ start: '09:00', end: '20:00' }], breaks: [] });
        expect(body.schedule.find((day: { day_of_week: number }) => day.day_of_week === 0).intervals).toEqual([]);
        expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'success');
        expect(mockGuide).toHaveBeenCalled();
    });

    test('a week without a working day is not sent', async () => {
        answers({ id: 'b1', schedule_saved: true });
        open(<BranchEditScreen {...props} />);
        fireEvent.changeText(await screen.findByTestId('branch-name'), 'Центр');
        fireEvent.changeText(screen.getByTestId('branch-address'), 'ул. Ленина, 205');
        for (const day of [0, 1, 2, 3, 4, 5, 6]) fireEvent.press(screen.getByTestId(`branch-hours-day-${day}`));
        fireEvent.press(screen.getByTestId('branch-save'));
        expect(await screen.findByText('Отметьте хотя бы один рабочий день.')).toBeTruthy();
        expect(asked('/branches/create')).toBe(0);
        // A day chosen again takes the refusal away.
        fireEvent.press(screen.getByTestId('branch-hours-day-1'));
        expect(screen.queryByText('Отметьте хотя бы один рабочий день.')).toBeNull();
    });

    test('a refused contact unfolds the contacts', async () => {
        answers({ id: 'b1', schedule_saved: true });
        open(<BranchEditScreen {...props} />);
        fireEvent.changeText(await screen.findByTestId('branch-name'), 'Центр');
        fireEvent.changeText(screen.getByTestId('branch-address'), 'ул. Ленина, 205');
        fireEvent.press(screen.getByTestId('branch-contacts'));
        fireEvent.changeText(screen.getByTestId('branch-contact_email'), 'salon');
        fireEvent.press(screen.getByTestId('branch-contacts'));
        expect(screen.queryByTestId('branch-contact_email')).toBeNull();
        fireEvent.press(screen.getByTestId('branch-save'));
        expect(await screen.findByText('Проверьте email: например, salon@mail.ru.')).toBeTruthy();
        expect(screen.getByTestId('branch-contact_email')).toBeTruthy();
        expect(asked('/branches/create')).toBe(0);
    });

    test('a branch saved without its hours leads to them', async () => {
        answers({ id: 'b1', schedule_saved: false });
        open(<BranchEditScreen {...props} />);
        fireEvent.changeText(await screen.findByTestId('branch-name'), 'Центр');
        fireEvent.changeText(screen.getByTestId('branch-address'), 'ул. Ленина, 205');
        fireEvent.press(screen.getByTestId('branch-save'));
        fireEvent.press(await screen.findByTestId('branch-set-hours'));
        expect(navigation.replace).toHaveBeenCalledWith('ManageBranchSchedule', { ...params, branchId: 'b1', branchName: 'Центр' });
        expect(navigation.goBack).not.toHaveBeenCalled();
        expect(mockGuide).not.toHaveBeenCalled();
    });
});

describe('the hours of a branch', () => {
    const SAVE = '/branches/b1/schedule';
    const PER_DAY = 'Разные часы по дням и перерывы';
    const one = (start: string, end: string) => [{ start, end }];
    const dayOf = (day: number) => sent(SAVE).schedule.find((row: { day_of_week: number }) => row.day_of_week === day);
    const ticked = (day: number) => screen.getByTestId(`schedule-simple-day-${day}`).props.accessibilityState.checked;
    const save = async () => {
        fireEvent.press(screen.getByTestId('branch-schedule-save'));
        expect(await screen.findByText('Часы работы сохранены.')).toBeTruthy();
    };
    async function openHours(schedule: object[]) {
        api.mockImplementation(async (endpoint: string) => (endpoint === SAVE ? { ok: true } : { ok: true, data: { schedule } }));
        open(<BranchScheduleScreen {...{ ...props, route: { ...props.route, params: { ...params, branchId: 'b1' } } }} />);
        await screen.findByTestId('branch-schedule-save');
    }

    test('a branch without hours starts with the usual ones and says that they are not saved yet', async () => {
        await openHours([]);
        expect(screen.getByText(/^Часы ещё не сохранены/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('schedule-simple-day-0'));
        await save();
        expect(sent(SAVE).schedule).toHaveLength(7);
        expect(dayOf(1)).toEqual({ day_of_week: 1, intervals: one('09:00', '20:00'), breaks: [] });
        expect(dayOf(0).intervals).toEqual([]);
        expect(screen.queryByText(/^Часы ещё не сохранены/)).toBeNull();
        expect(mockGuide).toHaveBeenCalled();
    });

    test('alike days are one time; days of their own and breaks are one press away and start filled', async () => {
        await openHours([1, 2, 3].map((day) => ({ day_of_week: day, intervals: one('10:00', '19:00'), breaks: [] })));
        expect([1, 2, 3, 4, 5, 6, 0].filter(ticked)).toEqual([1, 2, 3]);
        expect(screen.queryByTestId('schedule-1-work')).toBeNull();
        expect(screen.queryByText(/^Часы ещё не сохранены/)).toBeNull();

        // There and back: nothing was changed, so the days are still one time.
        fireEvent.press(screen.getByText(PER_DAY));
        fireEvent.press(screen.getByText('Одни часы на все дни'));
        expect([1, 2, 3, 4, 5, 6, 0].filter(ticked)).toEqual([1, 2, 3]);

        fireEvent.press(screen.getByText(PER_DAY));
        fireEvent.press(within(screen.getByTestId('schedule-4-work')).getByText('Указать часы'));
        fireEvent.press(within(screen.getByTestId('schedule-1-breaks')).getByText('Добавить перерыв'));
        expect(screen.queryByText('Одни часы на все дни')).toBeNull();
        await save();
        expect(dayOf(1)).toEqual({ day_of_week: 1, intervals: one('10:00', '19:00'), breaks: one('13:00', '14:00') });
        expect(dayOf(4)).toEqual({ day_of_week: 4, intervals: one('10:00', '19:00'), breaks: [] });
        expect(dayOf(5).intervals).toEqual([]);
    });

    test('a week without a working day is not sent', async () => {
        await openHours([{ day_of_week: 1, intervals: one('10:00', '19:00'), breaks: [] }]);
        fireEvent.press(screen.getByTestId('schedule-simple-day-1'));
        fireEvent.press(screen.getByTestId('branch-schedule-save'));
        expect(await screen.findByText('Отметьте хотя бы один рабочий день.')).toBeTruthy();
        expect(asked(SAVE)).toBe(0);
    });
});

describe('a new service', () => {
    const answers = (branches: { id: string; name: string }[], created: unknown = { id: 's1', ids: ['s1'], masters_linked: 1 }) =>
        api.mockImplementation(async (endpoint: string) => (endpoint === '/services/create' ? { ok: true, data: created } : { ok: true, data: servicesPage(branches) }));
    const masters = [
        { id: 'm1', full_name: 'Айгуль', branch_id: 'b1' },
        { id: 'm2', full_name: 'Чолпон', branch_id: 'b1' },
        { id: 'm3', full_name: 'Бермет', branch_id: 'b2' },
    ];

    test('its masters are ticked, the only branch is not a question, the rest is folded', async () => {
        staff({ data: masters.slice(0, 2), error: null });
        answers([{ id: 'b1', name: 'Центр' }]);
        open(<ServiceEditScreen {...props} />);
        fireEvent.changeText(await screen.findByTestId('service-name-ru'), 'Стрижка');
        for (const id of ['service-branch', 'service-name-ky', 'service-active']) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.getByTestId('service-new-masters-m1').props.accessibilityState.checked).toBe(true);
        fireEvent.press(screen.getByTestId('service-new-masters-m2'));
        fireEvent.changeText(screen.getByTestId('service-price-from'), '500');
        fireEvent.press(screen.getByTestId('service-save'));

        await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
        expect(sent('/services/create')).toMatchObject({ name_ru: 'Стрижка', active: true, branch_ids: ['b1'], staff_ids: ['m1'], price_from: 500, price_to: 500 });
        expect(mockGuide).toHaveBeenCalled();
    });

    test('with two branches the masters are those of the chosen ones', async () => {
        staff({ data: masters, error: null });
        answers([{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }]);
        open(<ServiceEditScreen {...props} />);
        fireEvent.changeText(await screen.findByTestId('service-name-ru'), 'Стрижка');
        expect(screen.queryByTestId('service-new-masters')).toBeNull();
        fireEvent.press(screen.getByTestId('service-branch-b2'));
        expect(screen.getByTestId('service-new-masters-m3')).toBeTruthy();
        expect(screen.queryByTestId('service-new-masters-m1')).toBeNull();
        fireEvent.press(screen.getByTestId('service-save'));
        await waitFor(() => expect(asked('/services/create')).toBe(1));
        expect(sent('/services/create')).toMatchObject({ branch_ids: ['b2'], staff_ids: ['m3'] });
    });

    test('a service whose masters were not saved leads to them', async () => {
        staff({ data: masters.slice(0, 1), error: null });
        answers([{ id: 'b1', name: 'Центр' }], { id: 's1', ids: ['s1'], masters_linked: null });
        open(<ServiceEditScreen {...props} />);
        fireEvent.changeText(await screen.findByTestId('service-name-ru'), 'Стрижка');
        fireEvent.press(screen.getByTestId('service-save'));
        fireEvent.press(await screen.findByTestId('service-set-masters'));
        expect(navigation.replace).toHaveBeenCalledWith('ManageServiceEdit', { ...params, serviceId: 's1' });
        expect(mockGuide).not.toHaveBeenCalled();
    });

    test('masters that could not be read are an error with a retry, not a service without masters', async () => {
        staff({ data: null, error: { message: 'boom' } });
        answers([{ id: 'b1', name: 'Центр' }]);
        open(<ServiceEditScreen {...props} />);
        expect(await screen.findByText('Не удалось загрузить данные')).toBeTruthy();
        staff({ data: masters.slice(0, 1), error: null });
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByTestId('service-new-masters-m1')).toBeTruthy();
    });
});
