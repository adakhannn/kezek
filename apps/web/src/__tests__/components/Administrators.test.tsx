/** @jest-environment jsdom */
/** The owner's block of «Сотрудники», the page of the one-time link and the administrator's card (docs/ADMINISTRATOR.md). */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { DeskBookingClient } from '@/app/administrator/booking/[id]/DeskBookingClient';
import { DeskDayClient } from '@/app/administrator/DeskDayClient';
import { DeskHeader } from '@/app/administrator/DeskHeader';
import { InviteClient } from '@/app/administrator/invite/InviteClient';
import { AdministratorsSection } from '@/app/dashboard/staff/AdministratorsSection';
import type { DeskBookingCard } from '@/lib/administrator/desk';
import type { AdministratorsView } from '@/lib/administrator/team';

const mockRouter = { push: jest.fn(), refresh: jest.fn() };
const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
const reply = (body: object, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
const fetchMock = jest.fn();
const calls = () => fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body ? JSON.parse(init.body) : null]);
const button = (key: string) => screen.getByRole('button', { name: t(key) }) as HTMLButtonElement;

beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/administrator/invite');
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
});

describe('the owner', () => {
    const branches = [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }];
    const view: AdministratorsView = {
        administrators: [{ user_id: 'u1', name: 'Эля', contact: null, all_branches: false, branch_ids: ['b1'], since: '2026-12-01T05:00:00Z', is_master: false, phones_30d: 4, clients_30d: 0 }],
        invitations: [{ id: 'i1', for_team: false, target_name: null, all_branches: true, branch_ids: [], created_at: '2026-12-16T05:00:00Z', expires_at: '2026-12-23T05:00:00Z' }],
        team: [{ user_id: 'u2', name: 'Айгуль', dismissed: false }, { user_id: 'u3', name: 'Бермет', dismissed: true }],
        log: [],
    } as unknown as AdministratorsView;
    const show = (value: AdministratorsView | null = view) => render(<AdministratorsSection view={value} branches={branches} timeZone="Asia/Bishkek" />);

    test('creates a link for a person of the team and two ticked branches; it is shown once, with a copy button', async () => {
        fetchMock.mockImplementation(() => reply({ ok: true, data: { id: 'i2', link: 'https://kezek.test/administrator/invite#tok', expires_at: '2026-12-24T05:00:00Z' } }));
        show();
        fireEvent.click(button('administrators.invite'));
        // Who was dismissed is told apart: a link for them is the only way back.
        expect([...screen.getByLabelText<HTMLSelectElement>(t('administrators.who')).options].map(({ text }) => text))
            .toEqual([t('administrators.newPerson'), 'Айгуль', t('administrators.dismissed').replace('{name}', 'Бермет')]);
        fireEvent.change(screen.getByLabelText(t('administrators.who')), { target: { value: 'u2' } });
        fireEvent.click(screen.getByLabelText(t('administrators.onlyListed')));
        fireEvent.click(button('administrators.createLink'));
        expect(screen.getByText(t('administrators.pickBranch'))).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.click(screen.getByLabelText('Центр'));
        fireEvent.click(screen.getByLabelText('Юг'));
        fireEvent.click(button('administrators.createLink'));
        expect(((await screen.findByLabelText(t('administrators.link'))) as HTMLInputElement).value).toBe('https://kezek.test/administrator/invite#tok');
        expect(calls()).toEqual([['/api/dashboard/administrators/invitations', 'POST', { all_branches: false, branch_ids: ['b1', 'b2'], user_id: 'u2' }]]);
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        fireEvent.click(button('administrators.copy'));
        await waitFor(() => expect(button('administrators.copied')).toBeTruthy());
        expect(writeText).toHaveBeenCalledWith('https://kezek.test/administrator/invite#tok');
    });

    test('limits, withdraws a link and removes after a question; a refusal is shown', async () => {
        fetchMock.mockImplementation(() => reply({ ok: true, data: {} }));
        show();
        expect(screen.getByTestId('administrator-row').textContent).toContain('Центр');
        fireEvent.click(button('administrators.change'));
        fireEvent.click(screen.getByLabelText(t('administrators.allBranches')));
        fireEvent.click(button('administrators.save'));
        await waitFor(() => expect(button('administrators.change')).toBeTruthy());
        await waitFor(() => expect(button('administrators.revoke').disabled).toBe(false));
        fireEvent.click(button('administrators.revoke'));
        await waitFor(() => expect(button('administrators.remove').disabled).toBe(false));
        fetchMock.mockImplementation(() => reply({ ok: false, message: 'Нельзя сейчас' }, 409));
        fireEvent.click(button('administrators.remove'));
        expect(calls()).toHaveLength(2);
        fireEvent.click(screen.getAllByRole('button', { name: t('administrators.remove') }).at(-1)!);
        expect(await screen.findByText('Нельзя сейчас')).toBeTruthy();
        expect(calls()).toEqual([
            ['/api/dashboard/administrators/u1', 'PATCH', { all_branches: true, branch_ids: [] }],
            ['/api/dashboard/administrators/invitations/i1', 'DELETE', null],
            ['/api/dashboard/administrators/u1', 'DELETE', null],
        ]);
        expect(mockRouter.refresh).toHaveBeenCalledTimes(3);
    });

    test('how many numbers one opened and clients one added; nothing to say is not said', () => {
        const [person] = view.administrators;
        const { unmount } = show();
        expect(screen.getByTestId('administrator-row').textContent).toContain('Номеров клиентов открыто за 30 дней: 4');
        expect(screen.getByTestId('administrator-row').textContent).not.toContain('Клиентов добавлено');
        unmount();
        show({ ...view, administrators: [{ ...person, phones_30d: 0, clients_30d: 12 }] });
        expect(screen.getByTestId('administrator-row').textContent).toContain('Клиентов добавлено за 30 дней: 12');
        expect(screen.getByTestId('administrator-row').textContent).not.toContain('Номеров клиентов');
    });

    test('a failed read is told, not shown as «no administrators»', () => {
        show(null);
        expect(screen.getByText(t('administrators.loadError'))).toBeTruthy();
        expect(screen.queryByText(t('administrators.empty'))).toBeNull();
    });
});

describe('the one-time link', () => {
    const offer = { business_name: 'Салон', all_branches: false, branches: ['Центр'], accepted: false, expires_at: '2026-12-24T05:00:00Z' };
    const open = (signedIn = true, hash = '#tok') => {
        window.history.replaceState(null, '', `/administrator/invite${hash}`);
        return render(<InviteClient signedIn={signedIn} account={signedIn ? 'Анара' : null} />);
    };

    test('signed out: the token leaves the address, waits in this tab and is not sent anywhere', async () => {
        const { unmount } = open(false);
        expect((await screen.findByRole('link', { name: t('administrator.invite.signInButton') })).getAttribute('href')).toBe('/auth/sign-in?redirect=%2Fadministrator%2Finvite');
        expect(window.location.hash).toBe('');
        expect(fetchMock).not.toHaveBeenCalled();
        unmount();
        fetchMock.mockImplementation(() => reply({ ok: true, data: offer }));
        open(true, '');
        expect(await screen.findByText(t('administrator.invite.where').replace('{branches}', 'Центр'))).toBeTruthy();
        expect(calls()).toEqual([['/api/administrator/invitation/preview', 'POST', { token: 'tok' }]]);
    });

    test('nothing is accepted before the button; after it the cabinet opens and the token is forgotten', async () => {
        fetchMock.mockImplementationOnce(() => reply({ ok: true, data: offer })).mockImplementationOnce(() => reply({ ok: true, data: { already: false, business_name: 'Салон' } }));
        open();
        // Whose account will get the rights is said before the press, with the way to another one.
        expect((await screen.findByTestId('signed-in-as')).textContent).toBe('Вы вошли как Анара. Войти под другим аккаунтом');
        expect(screen.getByRole('link', { name: 'Войти под другим аккаунтом' }).getAttribute('href')).toBe('/auth/sign-in?switch=1&redirect=%2Fadministrator%2Finvite');
        fireEvent.click(await screen.findByRole('button', { name: t('administrator.invite.accept') }));
        expect((await screen.findByRole('link', { name: t('administrator.invite.open') })).getAttribute('href')).toBe('/administrator');
        expect(calls()).toHaveLength(2);
        expect(window.sessionStorage).toHaveLength(0);
    });

    test('a used link says why, and there is no button; without a token it says how to get one', async () => {
        fetchMock.mockImplementation(() => reply({ ok: false, message: 'Ссылку уже использовали' }, 409));
        const { unmount } = open();
        expect(await screen.findByText('Ссылку уже использовали')).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
        unmount();
        window.sessionStorage.clear();
        open(true, '');
        expect(await screen.findByText(t('administrator.invite.missing'))).toBeTruthy();
    });
});

describe('the cabinet', () => {
    const card = {
        id: 'k1', status: 'hold', start_at: '2034-01-02T05:00:00Z', end_at: '2034-01-02T06:00:00Z', staff_id: 's1', staff_name: 'Айгуль', client_name: 'Нурия', client_phone_masked: '•••• 34 56',
        services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }], client_note: null, walk_in: false, branch_id: 'b1', branch_name: 'Центр', business_name: 'Салон', time_zone: 'Asia/Bishkek', duration_min: 60,
        can_confirm: true, can_attend: false, history: { created_at: '2034-01-01T05:00:00Z', events: [], request: null, actions: {} },
    } as unknown as DeskBookingCard;

    test('the number is shown on request, for one booking; confirming refreshes the page', async () => {
        fetchMock.mockImplementationOnce(() => reply({ ok: true, data: { phone: '+996555123456' } })).mockImplementation(() => reply({ ok: true, data: {} }));
        render(<DeskBookingClient booking={card} />);
        expect(document.body.textContent).not.toContain('996555123456');
        fireEvent.click(button('administrator.phoneShow'));
        await waitFor(() => expect(screen.getByTestId('desk-phone').textContent).toBe('+996555123456'));
        fireEvent.click(button('administrator.confirm'));
        await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalled());
        expect(calls()).toEqual([['/api/administrator/bookings/k1/phone', 'POST', {}], ['/api/administrator/bookings/k1/confirm', 'POST', {}]]);
        expect(screen.queryByRole('button', { name: t('administrator.attended') })).toBeNull();
    });

    test('the wish of the client stands in the day and on the booking', () => {
        const noted = { ...card, client_note: 'Длинные волосы' };
        const branch = { id: 'b1', name: 'Центр', bizId: 'z1', bizName: 'Салон', timeZone: 'Asia/Bishkek' };
        fetchMock.mockImplementation(() => reply({ ok: true, data: { requests: [] } }));
        const list = render(<DeskDayClient branches={[branch]} branch={branch} day="2034-01-02" today="2034-01-02" bookings={[noted, { ...card, id: 'k2' }]} />);
        expect(screen.getAllByTestId('desk-booking-note').map((note) => note.textContent)).toEqual(['Пожелание клиента: Длинные волосы']);
        list.unmount();
        const page = render(<DeskBookingClient booking={noted} />);
        expect(screen.getByTestId('desk-booking-note').textContent).toBe('Пожелание клиентаДлинные волосы');
        page.rerender(<DeskBookingClient booking={card} />);
        expect(screen.queryByTestId('desk-booking-note')).toBeNull();
    });

    test('«Добавить клиента»: sent for this branch, then said to be done; a known number and a refusal stay in the window', async () => {
        const branch = { id: 'b1', name: 'Центр', bizId: 'z1', bizName: 'Салон', timeZone: 'Asia/Bishkek' };
        const { rerender } = render(<DeskHeader tab="day" branches={[branch]} branchId="b1" />);
        const press = (name: string) => {
            fireEvent.change(screen.getByLabelText(t('clients.add.name')), { target: { value: name } });
            fireEvent.change(screen.getByLabelText(t('clients.add.phone')), { target: { value: '555 123 456' } });
            fireEvent.click(screen.getByTestId('client-add-submit'));
        };
        fireEvent.click(button('clients.add.button'));
        expect(screen.getByText(t('administrator.addClient.hint'))).toBeTruthy();
        fetchMock.mockImplementation(() => reply({ ok: true, data: { result: 'existing' } }));
        press('Айпери');
        expect((await screen.findByRole('status')).textContent).toBe(t('administrator.addClient.known'));
        // There is no card to open here.
        expect(screen.queryByTestId('client-add-open')).toBeNull();
        fetchMock.mockImplementation(() => reply({ ok: false, message: 'За сутки можно добавить не больше 200 клиентов.' }, 429));
        press('Айпери');
        expect(await screen.findByText('За сутки можно добавить не больше 200 клиентов.')).toBeTruthy();
        fetchMock.mockImplementation(() => Promise.reject(new Error('offline')));
        press('Айпери');
        expect(await screen.findByText(t('clients.import.error.network'))).toBeTruthy();
        fetchMock.mockImplementation(() => reply({ ok: true, data: { result: 'added' } }));
        press('Айпери $& Т.');
        expect(await screen.findByText('Клиент добавлен: Айпери $& Т.')).toBeTruthy();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(calls().at(-1)).toEqual(['/api/administrator/clients', 'POST', { branch_id: 'b1', name: 'Айпери $& Т.', phone: '+996555123456' }]);
        // A new booking and the queue keep the client by themselves.
        for (const tab of ['new', 'queue', 'messages'] as const) {
            rerender(<DeskHeader tab={tab} branches={[branch]} branchId="b1" />);
            expect(screen.queryByTestId('desk-client-add')).toBeNull();
        }
    });

    test('«Не пришёл» is missing on the administrator\'s own visit as a master', () => {
        const { rerender } = render(<DeskBookingClient booking={{ ...card, can_attend: true, can_no_show: true }} />);
        expect(button('administrator.noShow')).toBeTruthy();
        rerender(<DeskBookingClient booking={{ ...card, can_attend: true, can_no_show: false }} />);
        expect(button('administrator.attended')).toBeTruthy();
        expect(screen.queryByRole('button', { name: t('administrator.noShow') })).toBeNull();
    });

    test('the day: one row a booking, the next day keeps the branch, and leaving asks first', async () => {
        fetchMock.mockImplementation((url: string) => reply(url.startsWith('/api/bookings/cancel-requests') ? { ok: true, data: { requests: [] } } : { ok: true, data: {} }));
        const branch = { id: 'b1', name: 'Центр', bizId: 'z1', bizName: 'Салон', timeZone: 'Asia/Bishkek' };
        const day = (closed?: object) => <DeskDayClient branches={[branch]} branch={branch} day="2026-12-31" today="2026-12-17" bookings={[card]} closed={closed as never} />;
        const { rerender } = render(day({ until: '2027-01-02', note: 'Праздник' }));
        // A closed branch is explained, and what is booked stays to be settled. Closing and opening are not offered here.
        expect(screen.getByTestId('desk-branch-closed').textContent).toMatch(/Праздник$/);
        expect(screen.getByTestId('desk-booking')).toBeTruthy();
        rerender(day());
        expect(screen.queryByTestId('desk-branch-closed')).toBeNull();
        expect(screen.getByTestId('desk-booking').getAttribute('href')).toBe('/administrator/booking/k1');
        expect(screen.getByRole('link', { name: t('administrator.nextDay') }).getAttribute('href')).toBe('/administrator?branch=b1&day=2027-01-01');
        fireEvent.click(button('administrator.leave'));
        expect(calls().some(([url]) => url === '/api/administrator/leave')).toBe(false);
        fireEvent.click(button('administrator.leaveConfirm'));
        await waitFor(() => expect(calls()).toContainEqual(['/api/administrator/leave', 'POST', { biz_id: 'z1' }]));
    });
});
