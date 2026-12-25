/** @jest-environment jsdom */
/** «Добавить клиента»: a name and a phone, sent as a load of one row; a new and a known client open as a card. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { clientsEn } from '@/app/_components/i18n/dictionaries/clients.en';
import { clientsKy } from '@/app/_components/i18n/dictionaries/clients.ky';
import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientAddDialog } from '@/app/dashboard/clients/ClientAddDialog';
import ClientsPageClient from '@/app/dashboard/clients/ClientsPageClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/components/BusinessTimeZoneContext', () => ({ useBusinessTimeZone: () => 'Asia/Bishkek' }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ trackEvent: jest.fn(async () => undefined) }));

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const fetchMock = jest.fn();
const answer = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
const row = { ok: true, total: 1, added: 0, existing: 0, duplicates: 0, invalid: 0, team: 0 };
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

const onAdded = jest.fn();
const onOpenCard = jest.fn();
const open = () => render(<ClientAddDialog bizId={BIZ} onClose={jest.fn()} onAdded={onAdded} onOpenCard={onOpenCard} />);
const fill = (name: string, phone: string) => {
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: name } });
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: phone } });
    fireEvent.click(screen.getByTestId('client-add-submit'));
};

beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useLanguage).mockReturnValue({
        locale: 'ru', t: (key: string, fallback?: string) => (clientsRu as Record<string, string>)[key] ?? fallback ?? key,
    } as unknown as ReturnType<typeof useLanguage>);
});

test('a missing name and an unfinished number are said at the field; nothing is sent', () => {
    open();
    fill('  ', '555 123 456');
    expect(screen.getByText('Укажите имя клиента.')).toBeTruthy();
    fill('Айпери', '555 12');
    expect(screen.getByText('Укажите номер полностью, например 555 123 456.')).toBeTruthy();
    expect(screen.queryByText('Укажите имя клиента.')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
});

test('a new client goes as one row and opens by the phone', async () => {
    fetchMock.mockImplementation(() => answer(200, { ...row, added: 1 }));
    open();
    fill(' Айпери ', '555 123 456');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('p:+996555123456'));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/dashboard/clients/import');
    expect(bodyOf(fetchMock.mock.calls[0])).toEqual({ bizId: BIZ, rows: [{ name: 'Айпери', phone: '+996555123456' }], apply: true });
});

test('a known number: the card to open; another number hides it', async () => {
    fetchMock.mockImplementation(() => answer(200, { ...row, existing: 1 }));
    open();
    fill('Айпери', '555 123 456');
    expect((await screen.findByRole('status')).textContent).toBe(clientsRu['clients.add.known']);
    expect(onAdded).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('client-add-open'));
    expect(onOpenCard).toHaveBeenCalledWith('p:+996555123456');
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '555 123 457' } });
    expect(screen.queryByTestId('client-add-open')).toBeNull();
});

test('the team\'s number, the limit, a stranger and a lost connection are explained', async () => {
    open();
    for (const [reply, text] of [
        [() => answer(200, { ...row, team: 1 }), clientsRu['clients.add.error.team']],
        [() => answer(409, { ok: false, code: 'CLIENT_IMPORT_LIMIT' }), clientsRu['clients.import.error.limit']],
        [() => answer(403, { ok: false }), clientsRu['clients.import.error.forbidden']],
        [() => Promise.reject(new Error('offline')), clientsRu['clients.import.error.network']],
    ] as [() => Promise<Response>, string][]) {
        fetchMock.mockImplementationOnce(reply);
        fill('Айпери', '555 123 456');
        expect(await screen.findByText(text)).toBeTruthy();
    }
    expect(onAdded).not.toHaveBeenCalled();
});

test('from the list: the window closes, the list is read again and the new card opens', async () => {
    let lists = 0;
    fetchMock.mockImplementation((url: string) => {
        if (url === '/api/dashboard/clients/import') return answer(200, { ...row, added: 1 });
        if (url === '/api/dashboard/clients/card') {
            return answer(200, {
                ok: true, timezone: 'Asia/Bishkek',
                client: { key: 'p:+996555123456', kind: 'guest', name: 'Айпери', phone: '+996555123456', email: null, firstVisitAt: null },
                viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true },
                summary: { lastVisitAt: null, visits: 0, noShows: 0, cancellations: 0, spent: 0 },
                upcoming: [], history: [], historyTotal: 0, packages: [], notes: [],
            });
        }
        lists += 1;
        return answer(200, { ok: true, total: 0, items: [] });
    });
    render(<ClientsPageClient bizId={BIZ} />);
    await screen.findByText('Клиенты появятся после первых записей');
    fireEvent.click(screen.getByTestId('clients-add'));
    fill('Айпери', '555 123 456');
    const card = await screen.findByTestId('client-card');
    expect(within(screen.getByRole('dialog')).getAllByText('Айпери').length).toBeGreaterThan(0);
    expect(card).toBeTruthy();
    expect(screen.queryByTestId('client-add-submit')).toBeNull();
    await waitFor(() => expect(lists).toBe(2));
});

test('every text of the window exists in three languages', () => {
    const keys = Object.keys(clientsRu).filter((key) => key.startsWith('clients.add.'));
    expect(keys.length).toBe(11);
    for (const dictionary of [clientsKy, clientsEn] as Record<string, string>[]) for (const key of keys) expect(dictionary[key]).toBeTruthy();
});
