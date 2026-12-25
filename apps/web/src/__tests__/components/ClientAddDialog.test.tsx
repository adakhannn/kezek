/** @jest-environment jsdom */
/** «Добавить клиента»: a name and a phone; a new and a known client open as a card on the owner's page, an administrator has no cards. */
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
const CLIENT = { name: 'Айпери', phone: '+996555123456' };
const fetchMock = jest.fn();
const answer = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
const row = { ok: true, total: 1, added: 0, existing: 0, duplicates: 0, invalid: 0, team: 0 };
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

const add = jest.fn();
const onAdded = jest.fn();
const onOpenCard = jest.fn();
const open = (cards = true) => render(
    <ClientAddDialog add={add} hint="Подсказка" known="Номер уже есть" onClose={jest.fn()} onAdded={onAdded} onOpenCard={cards ? onOpenCard : undefined} />,
);
const fill = (name: string, phone: string) => {
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: name } });
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: phone } });
    fireEvent.click(screen.getByTestId('client-add-submit'));
};

beforeEach(() => {
    jest.clearAllMocks();
    add.mockReset();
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
    expect(add).not.toHaveBeenCalled();
});

test('a new client is sent with a trimmed name and a whole number', async () => {
    add.mockResolvedValue({ ok: true, outcome: 'added' });
    open();
    expect(screen.getByText('Подсказка')).toBeTruthy();
    fill(' Айпери ', '555 123 456');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(CLIENT));
    expect(add.mock.calls).toEqual([[CLIENT]]);
});

test('a known number: the card to open; another number hides it', async () => {
    add.mockResolvedValue({ ok: true, outcome: 'existing' });
    open();
    fill('Айпери', '555 123 456');
    expect((await screen.findByRole('status')).textContent).toBe('Номер уже есть');
    expect(onAdded).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('client-add-open'));
    expect(onOpenCard).toHaveBeenCalledWith(CLIENT);
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '555 123 457' } });
    expect(screen.queryByTestId('client-add-open')).toBeNull();
});

test('without cards a known number is only said to be known', async () => {
    add.mockResolvedValue({ ok: true, outcome: 'existing' });
    open(false);
    fill('Айпери', '555 123 456');
    expect((await screen.findByRole('status')).textContent).toBe('Номер уже есть');
    expect(screen.queryByTestId('client-add-open')).toBeNull();
});

test('the team\'s number and a refusal are explained, and the text stays in the fields', async () => {
    open();
    for (const [reply, text] of [
        [{ ok: true, outcome: 'team' }, clientsRu['clients.add.error.team']],
        [{ ok: true, outcome: 'invalid' }, clientsRu['clients.add.error.phone']],
        [{ ok: false, text: 'Сегодня больше нельзя' }, 'Сегодня больше нельзя'],
    ] as const) {
        add.mockResolvedValueOnce(reply);
        fill('Айпери', '555 123 456');
        expect(await screen.findByText(text)).toBeTruthy();
        expect((screen.getByLabelText('Имя') as HTMLInputElement).value).toBe('Айпери');
    }
    expect(onAdded).not.toHaveBeenCalled();
});

describe('the owner\'s list', () => {
    const add1 = '/api/dashboard/clients/import';
    const show = async () => {
        render(<ClientsPageClient bizId={BIZ} />);
        await screen.findByText('Клиенты появятся после первых записей');
        fireEvent.click(screen.getByTestId('clients-add'));
    };

    test('a client goes as one row; the window closes, the list is read again and the new card opens', async () => {
        let lists = 0;
        fetchMock.mockImplementation((url: string) => {
            if (url === add1) return answer(200, { ...row, added: 1 });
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
        await show();
        expect(screen.getByText(clientsRu['clients.add.hint'])).toBeTruthy();
        fill('Айпери', '555 123 456');
        const card = await screen.findByTestId('client-card');
        expect(within(screen.getByRole('dialog')).getAllByText('Айпери').length).toBeGreaterThan(0);
        expect(card).toBeTruthy();
        expect(screen.queryByTestId('client-add-submit')).toBeNull();
        await waitFor(() => expect(lists).toBe(2));
        const sent = (url: string) => bodyOf(fetchMock.mock.calls.find((call) => call[0] === url) ?? []);
        expect(sent(add1)).toEqual({ bizId: BIZ, rows: [CLIENT], apply: true });
        expect(sent('/api/dashboard/clients/card')).toMatchObject({ bizId: BIZ, key: 'p:+996555123456' });
    });

    test('a known number, the limit, somebody who is not the owner any more and a lost connection', async () => {
        const replies = [
            [() => answer(200, { ...row, existing: 1 }), 'clients.add.known'],
            [() => answer(409, { ok: false, code: 'CLIENT_IMPORT_LIMIT' }), 'clients.import.error.limit'],
            [() => answer(403, { ok: false }), 'clients.import.error.forbidden'],
            [() => Promise.reject(new Error('offline')), 'clients.import.error.network'],
        ] as const;
        let reply: () => Promise<Response> = replies[0][0];
        fetchMock.mockImplementation((url: string) => (url === add1 ? reply() : answer(200, { ok: true, total: 0, items: [] })));
        await show();
        for (const [next, key] of replies) {
            reply = next;
            fill('Айпери', '555 123 456');
            expect(await screen.findByText(clientsRu[key])).toBeTruthy();
        }
    });
});

test('every text of the window exists in three languages', () => {
    const keys = Object.keys(clientsRu).filter((key) => key.startsWith('clients.add.'));
    expect(keys.length).toBe(11);
    for (const dictionary of [clientsKy, clientsEn] as Record<string, string>[]) for (const key of keys) expect(dictionary[key]).toBeTruthy();
});
