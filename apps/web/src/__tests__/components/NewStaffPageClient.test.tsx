/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import NewStaffPageClient from '@/app/dashboard/staff/new/NewStaffPageClient';
import { staffPhoneLooksValid } from '@/app/dashboard/staff/NewByName';
import { dashboardRu } from '@/app/_components/i18n/dictionaries/dashboard.ru';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({
        t: (key: string, fallback: string) => ({ ...dashboardRu, ...staffRu } as Record<string, string>)[key] ?? fallback,
    }),
}));
jest.mock('@/hooks/useToast', () => ({ useToast: () => ({ showError: jest.fn(), toasts: [], removeToast: jest.fn() }) }));
jest.mock('@/components/ui/Toast', () => ({ ToastContainer: () => null }));

const fetchMock = jest.fn();
const branches = [{ id: 'b1', name: 'Центр' }];

/** POST /api/staff/create, then the overview the «next step» notice reads. */
function answer(create: unknown) {
    fetchMock.mockImplementation(async (url: string) => ({
        json: async () => (url === '/api/dashboard/overview'
            ? {
                ok: true,
                data: {
                    launchChecklist: {
                        ready: false,
                        next: 'serviceStaff',
                        steps: [{ key: 'serviceStaff', done: false, required: true, missing: 1, href: '/dashboard/services/s1', target: { screen: 'service', id: 's1', name: null } }],
                    },
                },
            }
            : create),
    }));
}

beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as never;
});
afterEach(cleanup);

describe('/dashboard/staff/new', () => {
    test('three ways: yourself, by name, by Kezek account with the exact-contact hint', () => {
        render(<NewStaffPageClient branches={branches} canAddSelfAsStaff />);

        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Добавить сотрудника');
        expect(screen.getByRole('button', { name: 'Я сам работаю мастером' })).toBeTruthy();
        expect(screen.getByText('Добавить мастера по имени')).toBeTruthy();
        expect(screen.getByText('Пригласить по аккаунту Kezek')).toBeTruthy();
        // Name search finds only this business's clients, so the hint no longer promises it.
        expect(screen.getByText('Точный телефон или e-mail')).toBeTruthy();
        expect(screen.queryByText(/ФИО/)).toBeNull();
    });

    test('«Я сам работаю мастером» is hidden when the owner already has a card', () => {
        render(<NewStaffPageClient branches={branches} canAddSelfAsStaff={false} />);
        expect(screen.queryByRole('button', { name: 'Я сам работаю мастером' })).toBeNull();
    });

    test('by name: the name is required and a wrong phone stays local', () => {
        render(<NewStaffPageClient branches={branches} />);
        const form = screen.getByTestId('staff-new-by-name');

        fireEvent.submit(form);
        expect(within(form).getByText('Укажите имя мастера.')).toBeTruthy();

        fireEvent.change(within(form).getByPlaceholderText('Например: Айгуль'), { target: { value: 'Айгуль' } });
        fireEvent.change(within(form).getByPlaceholderText('+996 555 123 456'), { target: { value: 'позвонить' } });
        fireEvent.submit(form);
        expect(within(form).getByText('Проверьте телефон, например: +996 555 123 456.')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('by name: creates a card without an account and points to the next launch step', async () => {
        answer({ ok: true, data: { id: 'st-1' } });
        render(<NewStaffPageClient branches={branches} />);
        const form = screen.getByTestId('staff-new-by-name');

        fireEvent.change(within(form).getByPlaceholderText('Например: Айгуль'), { target: { value: ' Айгуль ' } });
        fireEvent.change(within(form).getByPlaceholderText('+996 555 123 456'), { target: { value: '0555 123 456' } });
        fireEvent.submit(form);

        await within(form).findByText('Мастер «Айгуль» добавлен.');
        expect(fetchMock).toHaveBeenCalledWith('/api/staff/create', expect.objectContaining({ method: 'POST' }));
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body).toEqual({ full_name: 'Айгуль', phone: '0555 123 456', branch_id: 'b1', is_active: true });
        const notice = await screen.findByTestId('launch-next-step');
        expect(notice.textContent).toContain('Готово. Следующий шаг: Кто какие услуги делает');
        expect(within(notice).getByRole('link').getAttribute('href')).toBe('/dashboard/services/s1');
    });

    test('by name: the server message is shown when the card is refused', async () => {
        answer({ ok: false, message: 'Имя и филиал обязательны' });
        render(<NewStaffPageClient branches={branches} />);
        const form = screen.getByTestId('staff-new-by-name');
        fireEvent.change(within(form).getByPlaceholderText('Например: Айгуль'), { target: { value: 'Айгуль' } });
        fireEvent.submit(form);
        await waitFor(() => expect(within(form).getByText('Имя и филиал обязательны')).toBeTruthy());
    });

    test('without a branch the by-name form explains what to do first', () => {
        render(<NewStaffPageClient branches={[]} />);
        expect(screen.getAllByText('Сначала добавьте филиал: мастер работает в филиале.').length).toBeGreaterThan(0);
    });

    test('link mode: invites an account to the existing card', async () => {
        fetchMock.mockResolvedValue({ json: async () => ({ ok: true, items: [{ id: 'acc', full_name: 'Айгуль К.', email: null, phone: '+996555123456' }] }) });
        render(<NewStaffPageClient branches={branches} linkStaff={{ id: 'st-1', name: 'Айгуль' }} />);

        expect(screen.getByText('Связать карточку «Айгуль» с аккаунтом')).toBeTruthy();
        expect(screen.queryByTestId('staff-new-by-name')).toBeNull();
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '+996555123456' } });
        fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
        fireEvent.click(await screen.findByRole('radio'));
        fetchMock.mockResolvedValue({ json: async () => ({ ok: true, data: { status: 'pending' } }) });
        fireEvent.click(screen.getByRole('button', { name: 'Отправить приглашение' }));

        await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith('/api/staff/create-from-user', expect.anything()));
        expect(JSON.parse(fetchMock.mock.calls.at(-1)[1].body)).toEqual({ user_id: 'acc', staff_id: 'st-1' });
    });

    test('staffPhoneLooksValid matches the server rule', () => {
        expect(staffPhoneLooksValid('')).toBe(true);
        expect(staffPhoneLooksValid('+996 555 12-34-56')).toBe(true);
        expect(staffPhoneLooksValid('0555 123 456')).toBe(true);
        expect(staffPhoneLooksValid('12')).toBe(false);
        expect(staffPhoneLooksValid('abc')).toBe(false);
    });
});
