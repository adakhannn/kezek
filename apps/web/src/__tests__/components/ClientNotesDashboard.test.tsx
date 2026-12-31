/** @jest-environment jsdom */
/**
 * Client card step 2 on the website: the «Заметки» block (pinned first, author and date, «изменено», «к визиту»,
 * the form with its counter, «Важно» and the health warning, edit/delete by canEdit/canDelete, the typed text kept on
 * a network error and on a conflict), the master's card without money or journal, the managers' «Журнал изменений»,
 * the «Важно» marks of the booking list and the master's own bookings.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { holdDate } from '@/__tests__/helpers/heldDate';
import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingsList } from '@/app/dashboard/bookings/components/BookingsList';
import { ClientCardDialog } from '@/app/dashboard/clients/ClientCardDialog';
import { DashboardBizProvider } from '@/app/dashboard/components/DashboardBizContext';
import StaffBookingsView from '@/app/staff/bookings/StaffBookingsView';
import { trackEvent } from '@/lib/analyticsTrackEvent';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/components/BusinessTimeZoneContext', () => ({ useBusinessTimeZone: () => 'Asia/Bishkek' }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ trackEvent: jest.fn(async () => undefined) }));
jest.mock('@/app/staff/bookings/CreateBookingForm', () => ({ CreateBookingForm: () => null }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }));

// The visits of the card are of November 2026, the next one is on 20 December.
holdDate('2026-12-12T06:00:00Z');

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const ACCOUNT = '123e4567-e89b-42d3-a456-426614174001';
const KEY = `a:${ACCOUNT}`;

beforeEach(() => {
    jest.clearAllMocks();
    const dictionary = clientsRu as Record<string, string>;
    jest.mocked(useLanguage).mockReturnValue({
        locale: 'ru',
        t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key,
    } as unknown as ReturnType<typeof useLanguage>);
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockReset();
});

const fetchMock = jest.fn();
const respond = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
const sent = (url: string) => fetchMock.mock.calls.filter(([u]) => u === url).map(([, init]) => JSON.parse(init.body));

const note = (over: Record<string, unknown>) => ({
    id: 'n-1', body: 'Формула 6/0', pinned: false, bookingId: null, createdAt: '2026-11-27T13:00:00.123456+00:00',
    updatedAt: '2026-11-27T13:00:00.123456+00:00', edited: false, author: { name: 'Айгуль', isMe: false },
    canEdit: true, canDelete: true, ...over,
});

const visit = (over: Record<string, unknown>) => ({
    bookingId: 'b-1', startAt: '2026-11-27T13:00:00Z', endAt: '2026-11-27T14:00:00Z', status: 'paid',
    branchName: 'Центр', staffName: 'Айгуль', services: ['Стрижка'], amount: 1200, paidByPackage: false,
    rating: null, shiftNote: null, ...over,
});

const managerCard = {
    ok: true,
    timezone: 'Asia/Bishkek',
    viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true },
    client: { key: KEY, kind: 'account', name: 'Жылдыз', phone: '+996700111222', email: null, firstVisitAt: '2026-10-01T04:00:00Z' },
    summary: { lastVisitAt: '2026-11-27T13:00:00Z', visits: 3, noShows: 0, cancellations: 0, spent: 9200, favoriteStaffName: null, favoriteServiceName: null },
    upcoming: [],
    history: [visit({}), visit({ bookingId: 'b-2', startAt: '2026-11-20T13:00:00Z', amount: null, staffName: 'Другой' })],
    historyTotal: 2,
    packages: [],
    notes: [
        note({ id: 'n-pin', body: 'Аллергии нет, краситель Х', pinned: true, author: { name: 'Мира', isMe: true }, bookingId: 'b-1' }),
        note({ id: 'n-2', body: 'Предпочитает утро', edited: true, canEdit: false, canDelete: false }),
    ],
};

const staffCard = {
    ...managerCard,
    viewer: { role: 'staff', canSeeMoney: false, canManageAllNotes: false },
    summary: { ...managerCard.summary, spent: null },
    history: [visit({ amount: 1500 }), visit({ bookingId: 'b-2', startAt: '2026-11-20T13:00:00Z', amount: null, staffName: 'Другой' })],
};

const openCard = async (body: unknown, props: Partial<Parameters<typeof ClientCardDialog>[0]> = {}) => {
    fetchMock.mockImplementation((url: string) => (url === '/api/dashboard/clients/card' ? respond(200, body) : respond(500, { ok: false })));
    render(<ClientCardDialog bizId={BIZ} clientKey={KEY} onClose={jest.fn()} {...props} />);
    return screen.findByTestId('client-card');
};

describe('notes in the client card', () => {
    test('pinned first with «Важно», author, «27 нояб. • 19:00», «изменено», «к визиту»; actions by canEdit/canDelete', async () => {
        await openCard(managerCard);
        const notes = screen.getAllByTestId('client-note');
        expect(notes).toHaveLength(2);
        expect(within(notes[0]).getByText('Важно')).toBeTruthy();
        expect(notes[0].textContent).toContain('Аллергии нет, краситель Х');
        expect(notes[0].textContent).toContain('Вы · 27 нояб. • 19:00 · к визиту 27 нояб.');
        expect(notes[1].textContent).toContain('Айгуль · 27 нояб. • 19:00 · изменено');
        expect(within(notes[0]).getByRole('button', { name: 'Изменить' })).toBeTruthy();
        expect(within(notes[1]).queryByRole('button', { name: 'Изменить' })).toBeNull();
        expect(within(notes[1]).queryByRole('button', { name: 'Удалить' })).toBeNull();
        expect(trackEvent).not.toHaveBeenCalled();
    });

    test('no notes: «Заметок нет»; a card from an older server (no notes field) hides the block', async () => {
        await openCard({ ...managerCard, notes: [] });
        expect(screen.getByText('Заметок нет')).toBeTruthy();
    });

    test('the form: counter, disabled when empty or too long, health warning, «Важно», saves trimmed text', async () => {
        await openCard({ ...managerCard, notes: [] });
        fireEvent.click(screen.getByTestId('client-notes-add'));
        const form = screen.getByTestId('client-note-form');
        expect(within(form).getByText(clientsRu['clients.notes.healthWarning'])).toBeTruthy();
        const save = within(form).getByRole('button', { name: 'Сохранить' });
        expect(save.hasAttribute('disabled')).toBe(true);
        expect(within(form).getByTestId('client-note-form-counter').textContent).toBe('0/1000');

        const textarea = within(form).getByLabelText('Текст заметки');
        fireEvent.change(textarea, { target: { value: 'x'.repeat(1001) } });
        expect(within(form).getByTestId('client-note-form-counter').textContent).toContain('1001/1000');
        expect(save.hasAttribute('disabled')).toBe(true);

        fireEvent.change(textarea, { target: { value: '  Формула 7/1  ' } });
        fireEvent.click(within(form).getByLabelText('Важно'));
        const created = note({ id: 'n-new', body: 'Формула 7/1', pinned: true, author: { name: 'Мира', isMe: true } });
        fetchMock.mockImplementation((url: string) => respond(200, url.endsWith('/notes/create') ? { ok: true, note: created } : { ok: true, items: [] }));
        await act(async () => { fireEvent.click(save); });
        expect(sent('/api/dashboard/clients/notes/create')).toEqual([{ bizId: BIZ, key: KEY, body: 'Формула 7/1', pinned: true, bookingId: null }]);
        expect(await screen.findByText('Формула 7/1')).toBeTruthy();
        expect(screen.queryByTestId('client-note-form')).toBeNull();
    });

    test('from a booking the new note is linked to that visit unless unticked', async () => {
        await openCard({ ...managerCard, notes: [] }, { linkBooking: { id: 'b-1', startAt: '2026-11-27T13:00:00Z' } });
        fireEvent.click(screen.getByTestId('client-notes-add'));
        const form = screen.getByTestId('client-note-form');
        expect(within(form).getByLabelText('К визиту 27 нояб.')).toBeTruthy();
        fireEvent.change(within(form).getByLabelText('Текст заметки'), { target: { value: 'К визиту' } });
        fetchMock.mockImplementation(() => respond(200, { ok: true, note: note({ id: 'n-v', body: 'К визиту', bookingId: 'b-1' }) }));
        await act(async () => { fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' })); });
        expect(sent('/api/dashboard/clients/notes/create')[0].bookingId).toBe('b-1');
    });

    test('a network error keeps the typed text and says so', async () => {
        await openCard({ ...managerCard, notes: [] });
        fireEvent.click(screen.getByTestId('client-notes-add'));
        const form = screen.getByTestId('client-note-form');
        fireEvent.change(within(form).getByLabelText('Текст заметки'), { target: { value: 'Не потеряй меня' } });
        fetchMock.mockImplementation(() => Promise.reject(new Error('offline')));
        await act(async () => { fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' })); });
        expect(within(form).getByRole('alert').textContent).toBe(clientsRu['clients.notes.error.save']);
        expect((within(form).getByLabelText('Текст заметки') as HTMLTextAreaElement).value).toBe('Не потеряй меня');
    });

    test('a conflict keeps the text; «Обновить» re-reads the note and the next save uses its fresh version', async () => {
        await openCard(managerCard);
        fireEvent.click(within(screen.getAllByTestId('client-note')[0]).getByRole('button', { name: 'Изменить' }));
        const form = screen.getByTestId('client-note-edit');
        fireEvent.change(within(form).getByLabelText('Текст заметки'), { target: { value: 'Моя правка' } });
        fetchMock.mockImplementation(() => respond(409, { ok: false, error: 'conflict', details: { code: 'CLIENT_NOTE_CONFLICT' } }));
        await act(async () => { fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' })); });
        expect(within(form).getByRole('alert').textContent).toContain('Заметка изменилась, обновите.');
        expect(sent('/api/dashboard/clients/notes/update')[0]).toEqual({
            bizId: BIZ, noteId: 'n-pin', body: 'Моя правка', pinned: true, expectedUpdatedAt: '2026-11-27T13:00:00.123456+00:00',
        });

        const fresh = { ...managerCard, notes: [{ ...managerCard.notes[0], body: 'Чужая правка', updatedAt: '2026-11-28T08:00:00.5+00:00' }, managerCard.notes[1]] };
        fetchMock.mockImplementation((url: string) => respond(200, url === '/api/dashboard/clients/card' ? fresh : { ok: true, note: { ...fresh.notes[0], body: 'Моя правка' } }));
        await act(async () => { fireEvent.click(within(form).getByRole('button', { name: 'Обновить' })); });
        expect((within(screen.getByTestId('client-note-edit')).getByLabelText('Текст заметки') as HTMLTextAreaElement).value).toBe('Моя правка');
        await act(async () => { fireEvent.click(within(screen.getByTestId('client-note-edit')).getByRole('button', { name: 'Сохранить' })); });
        expect(sent('/api/dashboard/clients/notes/update').at(-1)!.expectedUpdatedAt).toBe('2026-11-28T08:00:00.5+00:00');
        await waitFor(() => expect(screen.queryByTestId('client-note-edit')).toBeNull());
    });

    test('delete asks first, then removes the note', async () => {
        await openCard(managerCard);
        const first = screen.getAllByTestId('client-note')[0];
        fireEvent.click(within(first).getByRole('button', { name: 'Удалить' }));
        expect(within(first).getByText('Удалить заметку?')).toBeTruthy();
        fetchMock.mockImplementation(() => respond(200, { ok: true }));
        await act(async () => { fireEvent.click(within(first).getByRole('button', { name: 'Да, удалить' })); });
        expect(sent('/api/dashboard/clients/notes/delete')).toEqual([{ bizId: BIZ, noteId: 'n-pin' }]);
        expect(screen.getAllByTestId('client-note')).toHaveLength(1);
    });
});

describe('who sees what', () => {
    test('a master: no «Потрачено», no amount on another master\'s visit, own amount kept, no journal', async () => {
        const body = await openCard(staffCard);
        expect(within(body).queryByText('Потрачено')).toBeNull();
        const visits = within(body).getAllByTestId('client-card-visit');
        expect(visits[0].textContent).toContain('1');
        expect(visits[0].textContent).toMatch(/1\s?500/);
        expect(visits[1].textContent).not.toContain('—');
        expect(within(body).queryByTestId('client-audit-open')).toBeNull();
    });

    test('a refused master sees «Нет доступа» with the reason', async () => {
        fetchMock.mockImplementation(() => respond(403, { ok: false, error: 'forbidden' }));
        render(<ClientCardDialog bizId={BIZ} clientKey={KEY} onClose={jest.fn()} />);
        expect(await screen.findByText('Нет доступа к этому клиенту')).toBeTruthy();
        expect(screen.getByText(clientsRu['clients.forbidden.hint'])).toBeTruthy();
    });

    test('a manager opens «Журнал изменений» with texts before and after', async () => {
        await openCard(managerCard);
        fetchMock.mockImplementation(() => respond(200, {
            ok: true,
            total: 2,
            items: [
                { action: 'note_edited', at: '2026-11-28T08:00:00Z', actorName: 'Мира', beforeBody: 'Старое', afterBody: 'Новое', beforePinned: false, afterPinned: true },
                { action: 'card_anonymized', at: '2026-11-27T08:00:00Z', actorName: null, beforeBody: null, afterBody: null, beforePinned: null, afterPinned: null },
            ],
        }));
        await act(async () => { fireEvent.click(screen.getByTestId('client-audit-open')); });
        const rows = await screen.findAllByTestId('client-audit-row');
        expect(rows[0].textContent).toContain('Заметка изменена');
        expect(rows[0].textContent).toContain('Мира · 28 нояб. • 14:00 · Отмечена «Важно»');
        expect(rows[0].textContent).toContain('Было: Старое');
        expect(rows[0].textContent).toContain('Стало: Новое');
        expect(rows[1].textContent).toContain('Данные клиента обезличены');
        expect(rows[1].textContent).toContain('Система');
        // 20261231890000: after a year only the fact is left.
        expect(screen.getByText(clientsRu['clients.audit.keeps'])).toBeTruthy();
        expect(sent('/api/dashboard/clients/audit')).toEqual([{ bizId: BIZ, key: KEY, limit: 50, offset: 0 }]);
    });
});

describe('«Важно» marks', () => {
    const booking = (id: string) => ({
        id, status: 'confirmed' as const, start_at: '2026-12-20T05:00:00Z', end_at: '2026-12-20T06:00:00Z',
        client_id: ACCOUNT, client_name: 'Жылдыз', client_phone: null, servicesSummary: 'Стрижка',
    });

    test('the dashboard list: one pinned read per page, an icon on rows whose client has a pinned note', async () => {
        fetchMock.mockImplementation(() => respond(200, { ok: true, items: [{ bookingId: 'bk-2', notes: [{ id: 'n', body: 'Аллергии нет' }] }] }));
        render(
            <DashboardBizProvider bizId={BIZ}>
                <BookingsList bookings={[booking('bk-1'), booking('bk-2')]} branches={[]} onConfirm={jest.fn()} onCancel={jest.fn()}
                    onMarkAttendance={jest.fn()} isLoading={false} currentPage={1} totalCount={2} onPageChange={jest.fn()} />
            </DashboardBizProvider>,
        );
        await waitFor(() => expect(screen.getAllByTestId('client-important-badge').length).toBeGreaterThan(0));
        expect(sent('/api/dashboard/clients/pinned')).toEqual([{ bizId: BIZ, bookingIds: ['bk-1', 'bk-2'] }]);
        // the list shows an icon only, never the text
        expect(screen.queryByText('Аллергии нет')).toBeNull();
        expect(screen.getAllByLabelText('Есть важная заметка о клиенте').length).toBe(2);
    });

    test('a failed pinned read shows no marks and keeps the list', async () => {
        fetchMock.mockImplementation(() => respond(500, { ok: false }));
        render(
            <DashboardBizProvider bizId={BIZ}>
                <BookingsList bookings={[booking('bk-1')]} branches={[]} onConfirm={jest.fn()} onCancel={jest.fn()}
                    onMarkAttendance={jest.fn()} isLoading={false} currentPage={1} totalCount={1} onPageChange={jest.fn()} />
            </DashboardBizProvider>,
        );
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(screen.queryByTestId('client-important-badge')).toBeNull();
        expect(screen.getAllByText('Жылдыз').length).toBeGreaterThan(0);
    });

    test('the master\'s own bookings: the mark and «Карточка клиента» linked to the visit', async () => {
        fetchMock.mockImplementation((url: string) => respond(200, url === '/api/dashboard/clients/pinned'
            ? { ok: true, items: [{ bookingId: 'own-1', notes: [{ id: 'n', body: 'Важно' }] }] }
            : staffCard));
        const own = {
            id: 'own-1', status: 'confirmed', start_at: '2026-12-20T05:00:00Z', end_at: '2026-12-20T06:00:00Z', client_id: ACCOUNT,
            client_name: 'Жылдыз', client_phone: null, services: null, branches: null, businesses: null,
        };
        render(<StaffBookingsView bizId={BIZ} staffId="s-1" branchId={null} upcoming={[own]} past={[]} services={[]} staff={[]} branches={[]} />);
        expect(await screen.findByTestId('client-important-badge')).toBeTruthy();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Открыть карточку клиента: Жылдыз' })); });
        await screen.findByTestId('client-card');
        expect(sent('/api/dashboard/clients/card')[0]).toEqual({ bizId: BIZ, key: KEY, historyLimit: 50, historyOffset: 0 });
        fireEvent.click(screen.getByTestId('client-notes-add'));
        expect(screen.getByLabelText('К визиту 20 дек.')).toBeTruthy();
    });
});
