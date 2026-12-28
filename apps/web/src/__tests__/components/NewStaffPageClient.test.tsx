/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { branchesRu } from '@/app/_components/i18n/dictionaries/branches.ru';
import { commonRu } from '@/app/_components/i18n/dictionaries/common.ru';
import { dashboardRu } from '@/app/_components/i18n/dictionaries/dashboard.ru';
import { schedulingRu } from '@/app/_components/i18n/dictionaries/scheduling';
import { servicesRu } from '@/app/_components/i18n/dictionaries/services.ru';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import NewStaffPageClient from '@/app/dashboard/staff/new/NewStaffPageClient';
import type { CardBranch } from '@/lib/newCardSetup';
import { PAGES_CHANGED_EVENT } from '@/lib/pagesChanged';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({
        locale: 'ru',
        t: (key: string, fallback: string) =>
            ({ ...branchesRu, ...commonRu, ...dashboardRu, ...schedulingRu, ...servicesRu, ...staffRu } as Record<string, string>)[key] ?? fallback,
    }),
}));

const fetchMock = jest.fn();
const changed = jest.fn();
const service = (id: string, name: string, active = true) => ({ id, name_ru: name, name_ky: null, name_en: null, active });
const day = (start: string, end: string) => ({ intervals: [{ start, end }], breaks: [] });
const off = { intervals: [], breaks: [] };
const centre: CardBranch = {
    id: 'b1',
    name: 'Центр',
    services: [service('cut', 'Стрижка'), service('colour', 'Окрашивание'), service('old', 'Завивка', false)],
    week: { 1: day('09:00', '20:00'), 2: day('09:00', '20:00'), 3: day('09:00', '20:00'), 4: day('09:00', '20:00'), 5: day('09:00', '20:00'), 6: day('10:00', '15:00'), 7: off },
};
const north: CardBranch = { id: 'b2', name: 'Север', services: [service('nails', 'Маникюр')], week: null };

const saved = { id: 'st-1', services_linked: 3, schedule_initialized: true, schedule_days_created: 6, schedule_error: null };
const answer = (json: unknown) => fetchMock.mockResolvedValue({ json: async () => json });
const sent = (call = -1) => JSON.parse(fetchMock.mock.calls.at(call)[1].body);
const byName = () => screen.getByTestId('staff-new-by-name');
const typeName = (name: string) => fireEvent.change(within(byName()).getByPlaceholderText('Например: Айгуль'), { target: { value: name } });
const submit = () => fireEvent.click(within(byName()).getByRole('button', { name: 'Добавить мастера' }));

beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as never;
    window.addEventListener(PAGES_CHANGED_EVENT, changed);
});
afterEach(() => {
    window.removeEventListener(PAGES_CHANGED_EVENT, changed);
    cleanup();
});

describe('/dashboard/staff/new', () => {
    test('three ways: yourself, by name, and an invitation that waits folded', () => {
        const { container } = render(<NewStaffPageClient branches={[centre]} canAddSelfAsStaff />);

        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Добавить мастера');
        expect(screen.getByRole('button', { name: 'Я тоже работаю мастером' })).toBeTruthy();
        expect(byName()).toBeTruthy();
        expect(screen.getByText('Мастер уже есть в Kelchi? Пригласите его')).toBeTruthy();
        expect((container.querySelector('details.group') as HTMLDetailsElement).open).toBe(false);
        // Name search finds only this business's clients, so the hint does not promise it.
        expect(screen.getByText('Точный телефон или e-mail')).toBeTruthy();
        expect(screen.queryByText(/ФИО/)).toBeNull();
    });

    test('«Я тоже работаю мастером» is hidden when the owner already has a card', () => {
        render(<NewStaffPageClient branches={[centre]} canAddSelfAsStaff={false} />);
        expect(screen.queryByRole('button', { name: 'Я тоже работаю мастером' })).toBeNull();
    });

    test('«Я тоже работаю мастером» asks for a card that is ready for clients and says what it got', async () => {
        answer({ ok: true, data: { ...saved, staff_id: 'me', status: 'created' } });
        render(<NewStaffPageClient branches={[centre]} canAddSelfAsStaff />);
        fireEvent.click(screen.getByRole('button', { name: 'Я тоже работаю мастером' }));

        const result = await screen.findByTestId('staff-new-result');
        expect(fetchMock.mock.calls[0][0]).toBe('/api/staff/self');
        expect(sent()).toEqual({ set_up: true });
        expect(result.textContent).toContain('Ваша карточка мастера готова. Вы по-прежнему владелец.');
        expect(result.textContent).toContain('Услуг: 3. График как у филиала.');
        expect(within(result).getByRole('link', { name: 'Открыть карточку' }).getAttribute('href')).toBe('/dashboard/staff/me');
        expect(changed).toHaveBeenCalledTimes(1);
    });

    test('by name: the name is required and a wrong phone stays local', () => {
        render(<NewStaffPageClient branches={[centre]} />);
        submit();
        expect(within(byName()).getByText('Укажите имя мастера.')).toBeTruthy();

        typeName('Айгуль');
        expect(within(byName()).queryByText('Укажите имя мастера.')).toBeNull();
        fireEvent.change(within(byName()).getByPlaceholderText('555 123 456'), { target: { value: '0555 12' } });
        submit();
        expect(within(byName()).getByText('Введите 9 цифр после +996. Номер другой страны начните с «+».')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('by name: every service and the hours of the branch are on from the start and go with the card', async () => {
        answer({ ok: true, data: saved });
        render(<NewStaffPageClient branches={[centre]} />);
        // One branch: there is nothing to choose.
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(within(byName()).getByText('Пн–Пт 09:00–20:00, Сб 10:00–15:00, Вс выходной')).toBeTruthy();
        expect(within(byName()).getByText('скрыта')).toBeTruthy();
        for (const box of within(byName()).getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(true);

        typeName(' Айгуль ');
        fireEvent.change(within(byName()).getByPlaceholderText('555 123 456'), { target: { value: '0555 123 456' } });
        submit();

        const result = await screen.findByTestId('staff-new-result');
        expect(fetchMock.mock.calls[0][0]).toBe('/api/staff/create');
        expect(sent()).toEqual({ full_name: 'Айгуль', phone: '+996555123456', is_active: true, branch_id: 'b1', service_ids: ['cut', 'colour', 'old'], schedule: 'branch' });
        expect(result.textContent).toContain('Мастер «Айгуль» добавлен.');
        expect(result.textContent).toContain('Услуг: 3. График как у филиала.');
        expect(document.activeElement).toBe(result);
        expect(changed).toHaveBeenCalledTimes(1);

        // The next one starts from an empty form.
        fireEvent.click(within(result).getByRole('button', { name: 'Добавить ещё мастера' }));
        expect((within(byName()).getByPlaceholderText('Например: Айгуль') as HTMLInputElement).value).toBe('');
    });

    test('by name: what was cleared is not sent, and the result says what is left', async () => {
        answer({ ok: true, data: { ...saved, services_linked: 1, schedule_initialized: false, schedule_days_created: 0 } });
        render(<NewStaffPageClient branches={[centre]} />);
        fireEvent.click(within(byName()).getByRole('checkbox', { name: /Окрашивание/ }));
        fireEvent.click(within(byName()).getByRole('checkbox', { name: /Завивка/ }));
        fireEvent.click(within(byName()).getByRole('checkbox', { name: /График как у филиала/ }));
        typeName('Айгуль');
        submit();

        const result = await screen.findByTestId('staff-new-result');
        expect(sent()).toEqual({ full_name: 'Айгуль', phone: null, is_active: true, branch_id: 'b1', service_ids: ['cut'] });
        expect(result.textContent).toContain('Услуг: 1. График пока не задан.');
    });

    test('by name: the services and the hours follow the chosen branch', async () => {
        answer({ ok: true, data: { ...saved, services_linked: 1, schedule_initialized: false, schedule_days_created: 0 } });
        render(<NewStaffPageClient branches={[centre, north]} />);
        fireEvent.change(within(byName()).getByRole('combobox', { name: 'Филиал' }), { target: { value: 'b2' } });
        expect(within(byName()).queryByText('Стрижка')).toBeNull();
        expect(within(byName()).getByText('Маникюр')).toBeTruthy();
        // This branch has no hours to take.
        expect(within(byName()).queryByText('График как у филиала')).toBeNull();
        typeName('Айгуль');
        submit();
        await screen.findByTestId('staff-new-result');
        expect(sent()).toEqual({ full_name: 'Айгуль', phone: null, is_active: true, branch_id: 'b2', service_ids: ['nails'] });
    });

    test('by name: the card is there, and what was not saved with it is said', async () => {
        answer({ ok: true, data: { ...saved, services_linked: null, schedule_initialized: false, schedule_days_created: 0, schedule_error: 'failed' } });
        render(<NewStaffPageClient branches={[centre]} />);
        typeName('Айгуль');
        submit();
        const result = await screen.findByTestId('staff-new-result');
        expect(result.textContent).toContain('Услуги не сохранились: отметьте их в карточке. График не сохранился: задайте его в карточке.');
        expect(within(result).getByRole('link', { name: 'Открыть карточку' }).getAttribute('href')).toBe('/dashboard/staff/st-1');
    });

    test('by name: the server message is shown when the card is refused, and the form keeps what was typed', async () => {
        answer({ ok: false, message: 'Имя и филиал обязательны' });
        render(<NewStaffPageClient branches={[centre]} />);
        typeName('Айгуль');
        submit();
        await waitFor(() => expect(within(byName()).getByText('Имя и филиал обязательны')).toBeTruthy());
        expect((within(byName()).getByPlaceholderText('Например: Айгуль') as HTMLInputElement).value).toBe('Айгуль');
        expect(changed).not.toHaveBeenCalled();
    });

    test('without a branch the page offers the branch instead of forms that cannot be saved', () => {
        render(<NewStaffPageClient branches={[]} canAddSelfAsStaff />);
        expect(screen.getByText('Сначала добавьте филиал')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Добавить филиал' }).getAttribute('href')).toBe('/dashboard/branches/new');
        expect(screen.queryByTestId('staff-new-by-name')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Я тоже работаю мастером' })).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    test('link mode: invites an account to the existing card and promises nothing about its services', async () => {
        answer({ ok: true, items: [{ id: 'acc', full_name: 'Айгуль К.', email: null, phone: '+996555123456' }] });
        render(<NewStaffPageClient branches={[centre]} linkStaff={{ id: 'st-1', name: 'Айгуль' }} />);

        expect(screen.getByText('Связать карточку «Айгуль» с аккаунтом')).toBeTruthy();
        expect(screen.queryByTestId('staff-new-by-name')).toBeNull();
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '+996555123456' } });
        fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
        fireEvent.click(await screen.findByRole('radio'));
        // The card has its services and week already.
        expect(screen.queryByText('Какие услуги делает')).toBeNull();
        answer({ ok: true, data: { ...saved, services_linked: 0, schedule_initialized: false, status: 'pending' } });
        fireEvent.click(screen.getByRole('button', { name: 'Отправить приглашение' }));

        const result = await screen.findByTestId('staff-new-result');
        expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/staff/create-from-user');
        expect(sent()).toEqual({ user_id: 'acc', staff_id: 'st-1' });
        expect(result.textContent).toContain('Приглашение отправлено: Айгуль К.');
        expect(result.textContent).not.toContain('Услуги пока не отмечены');
        expect(within(result).queryByRole('button', { name: 'Добавить ещё мастера' })).toBeNull();
    });
});
