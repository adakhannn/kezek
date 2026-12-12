/** @jest-environment jsdom */
/**
 * Client card step 3 on the website: «Склеенные карточки» (unmerge), «Возможно, тот же клиент» (merge direction: a guest
 * into an account, of two guests the suggestion into the open card; after the merge the root card is opened), the
 * guest's data deletion (last 4 digits, the counts), the blocks hidden without viewer.canMerge / canDeleteGuestData,
 * and the deleted-client label.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientCardDialog } from '@/app/dashboard/clients/ClientCardDialog';
import { isDeletedClientName, type ClientCard } from '@/lib/clientCard/clientCardTypes';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const ACCOUNT = '123e4567-e89b-42d3-a456-426614174001';
const GUEST = 'p:+996555123456';
const fetchMock = jest.fn();
const respond = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);

function card(overrides: Partial<ClientCard> = {}, client: Partial<ClientCard['client']> = {}): ClientCard {
    return {
        timezone: 'Asia/Bishkek',
        viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true, canMerge: true, canDeleteGuestData: true },
        client: { key: GUEST, kind: 'guest', name: 'Айгуль', phone: '+996555123456', email: null, firstVisitAt: null, maskedPhone: '+996 *** 3456', ...client },
        summary: { lastVisitAt: null, visits: 1, noShows: 0, cancellations: 0, spent: 0, favoriteStaffName: null, favoriteServiceName: null },
        upcoming: [], history: [], historyTotal: 0, packages: [], notes: [],
        merged: [], suggestions: [],
        ...overrides,
    };
}

const bodies = (url: string) => fetchMock.mock.calls.filter(([u]) => u === url).map(([, init]) => JSON.parse(init.body));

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

test('two guests: the suggestion goes into the open card; the root is opened after the merge', async () => {
    const other = { key: 'p:+996700000002', kind: 'guest' as const, name: 'Айгуль', maskedPhone: '+996 *** 0002', visits: 2, lastVisitAt: null };
    fetchMock.mockImplementation((url: string) => {
        if (url === '/api/dashboard/clients/card') return respond(200, { ok: true, ...card({ suggestions: [other] }) });
        if (url === '/api/dashboard/clients/merge') return respond(200, { ok: true, rootKey: GUEST });
        return respond(404, { ok: false });
    });
    render(<ClientCardDialog bizId={BIZ} clientKey={GUEST} onClose={jest.fn()} />);
    expect(await screen.findByText('Возможно, тот же клиент')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Склеить' }));
    expect(screen.getByText(/Карточка «Айгуль, \+996 \*\*\* 0002» войдёт в карточку «Айгуль, \+996 \*\*\* 3456»/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Склеить' }).at(-1)!);
    await waitFor(() => expect(bodies('/api/dashboard/clients/merge')).toEqual([{ bizId: BIZ, sourceKey: other.key, targetKey: GUEST }]));
    await waitFor(() => expect(bodies('/api/dashboard/clients/card')).toHaveLength(2));
});

test('a guest card and an account suggestion: the open guest card goes into the account and the account opens', async () => {
    const account = { key: `a:${ACCOUNT}`, kind: 'account' as const, name: 'Айгуль', maskedPhone: null, visits: 3, lastVisitAt: null };
    fetchMock.mockImplementation((url: string) => {
        if (url === '/api/dashboard/clients/card') return respond(200, { ok: true, ...card({ suggestions: [account] }) });
        if (url === '/api/dashboard/clients/merge') return respond(200, { ok: true, rootKey: account.key });
        return respond(404, { ok: false });
    });
    render(<ClientCardDialog bizId={BIZ} clientKey={GUEST} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Склеить' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Склеить' }).at(-1)!);
    await waitFor(() => expect(bodies('/api/dashboard/clients/merge')).toEqual([{ bizId: BIZ, sourceKey: GUEST, targetKey: account.key }]));
    await waitFor(() => expect(bodies('/api/dashboard/clients/card').at(-1)).toMatchObject({ key: account.key }));
});

test('merged cards can be unmerged after a confirmation', async () => {
    const merged = [{ key: 'p:+996700000009', kind: 'guest' as const, maskedPhone: '+996 *** 0009', mergedAt: '2026-12-01T10:00:00Z', mergedByName: 'Мира' }];
    fetchMock.mockImplementation((url: string) => {
        if (url === '/api/dashboard/clients/card') return respond(200, { ok: true, ...card({ merged }) });
        if (url === '/api/dashboard/clients/unmerge') return respond(200, { ok: true, rootKey: GUEST });
        return respond(404, { ok: false });
    });
    render(<ClientCardDialog bizId={BIZ} clientKey={GUEST} onClose={jest.fn()} />);
    expect(await screen.findByText(/Гость \+996 \*\*\* 0009/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Разъединить' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Разъединить' }).at(-1)!);
    await waitFor(() => expect(bodies('/api/dashboard/clients/unmerge')).toEqual([{ bizId: BIZ, key: 'p:+996700000009' }]));
});

test('the guest\'s data deletion asks for the last 4 digits and shows the counts', async () => {
    const onClose = jest.fn();
    fetchMock.mockImplementation((url: string, init: RequestInit) => {
        if (url === '/api/dashboard/clients/card') return respond(200, { ok: true, ...card() });
        if (url === '/api/dashboard/clients/delete-guest-data') {
            const body = JSON.parse(String(init.body));
            return body.confirmLast4 === '3456'
                ? respond(200, { ok: true, bookings: 4, reviews: 1, queue: 0, notes: 2 })
                : respond(400, { ok: false, code: 'CLIENT_DELETE_CONFIRM_MISMATCH', details: { code: 'CLIENT_DELETE_CONFIRM_MISMATCH' } });
        }
        return respond(404, { ok: false });
    });
    render(<ClientCardDialog bizId={BIZ} clientKey={GUEST} onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить данные клиента' }));
    fireEvent.change(screen.getByTestId('client-delete-last4'), { target: { value: '1111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Удалить навсегда' }));
    expect(await screen.findByText('Последние 4 цифры не совпадают.')).toBeTruthy();
    fireEvent.change(screen.getByTestId('client-delete-last4'), { target: { value: '3456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Удалить навсегда' }));
    expect(await screen.findByText(/Изменено записей: 4, отзывов: 1, билетов очереди: 0\. Удалено заметок: 2\./)).toBeTruthy();
});

test('a master sees no merge or deletion blocks; a deleted client is labelled', async () => {
    fetchMock.mockImplementation(() => respond(200, { ok: true, ...card(
        { viewer: { role: 'staff', canSeeMoney: false, canManageAllNotes: false, canMerge: false, canDeleteGuestData: false } },
        { name: 'Удалённый пользователь', maskedPhone: undefined },
    ) }));
    render(<ClientCardDialog bizId={BIZ} clientKey={GUEST} onClose={jest.fn()} />);
    expect(await screen.findAllByText('Удалённый клиент')).not.toHaveLength(0);
    expect(screen.queryByTestId('client-card-delete')).toBeNull();
    expect(screen.queryByTestId('client-card-suggestions')).toBeNull();
});

test.each(['Удалённый пользователь', 'удаленный  клиент', 'Anonymized', 'Anonymised', 'Deleted user'])('%s is a deleted client', (name) => {
    expect(isDeletedClientName(name)).toBe(true);
});

test('a real name is not a deleted client', () => {
    expect(isDeletedClientName('Удалова Айгуль')).toBe(false);
    expect(isDeletedClientName(null)).toBe(false);
});
