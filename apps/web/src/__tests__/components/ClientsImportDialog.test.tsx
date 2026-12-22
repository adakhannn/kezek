/** @jest-environment jsdom */
/** «Загрузить из файла»: nothing is written before the owner confirms the counts. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TextDecoder as NodeTextDecoder } from 'node:util';

import { clientsEn } from '@/app/_components/i18n/dictionaries/clients.en';
import { clientsKy } from '@/app/_components/i18n/dictionaries/clients.ky';
import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientsImportDialog } from '@/app/dashboard/clients/ClientsImportDialog';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const fetchMock = jest.fn();
const answer = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

function choose(text: string | Uint8Array) {
    const data = typeof text === 'string' ? new Uint8Array(Buffer.from(text, 'utf8')) : text;
    const file = new File([data as BlobPart], 'клиенты.csv');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => data });
    fireEvent.change(screen.getByTestId('clients-import-file'), { target: { files: [file] } });
}

beforeEach(() => {
    global.TextDecoder = NodeTextDecoder as unknown as typeof TextDecoder;
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useLanguage).mockReturnValue({
        locale: 'ru', t: (key: string, fallback?: string) => (clientsRu as Record<string, string>)[key] ?? fallback ?? key,
    } as unknown as ReturnType<typeof useLanguage>);
});

test('shows the counts first, writes after the confirmation and refreshes the list', async () => {
    const counts = { ok: true, total: 2, added: 1, existing: 1, duplicates: 0, invalid: 0, team: 0 };
    fetchMock.mockImplementation(() => answer(200, counts));
    const onImported = jest.fn();
    render(<ClientsImportDialog bizId={BIZ} onClose={jest.fn()} onImported={onImported} />);
    choose('Имя;Телефон\nАйпери;0555123456\nЛена;0700123456\nКто-то;нет\n');

    const preview = await screen.findByTestId('clients-import-preview');
    expect(preview.textContent).toContain('Новых клиентов1');
    expect(preview.textContent).toContain('Строки без понятного телефона1');
    expect(preview.textContent).toContain('в строках: 4.');
    expect(preview.textContent).not.toContain('Повторы в файле');
    expect(sent(0)).toEqual({ bizId: BIZ, apply: false, rows: [{ name: 'Айпери', phone: '+996555123456' }, { name: 'Лена', phone: '+996700123456' }] });
    expect(onImported).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('clients-import-apply'));
    expect(await screen.findByText(/Добавлено клиентов: 1/)).toBeTruthy();
    expect(sent(1).apply).toBe(true);
    expect(onImported).toHaveBeenCalledTimes(1);
});

test('nothing new: no button to add', async () => {
    fetchMock.mockImplementation(() => answer(200, { ok: true, total: 1, added: 0, existing: 1, duplicates: 0, invalid: 0, team: 0 }));
    render(<ClientsImportDialog bizId={BIZ} onClose={jest.fn()} onImported={jest.fn()} />);
    choose('0555123456');
    await screen.findByTestId('clients-import-preview');
    expect(screen.queryByTestId('clients-import-apply')).toBeNull();
});

test('a workbook and a server refusal are explained', async () => {
    fetchMock.mockImplementation(() => answer(409, { ok: false, code: 'CLIENT_IMPORT_LIMIT' }));
    render(<ClientsImportDialog bizId={BIZ} onClose={jest.fn()} onImported={jest.fn()} />);
    choose(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01]));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(clientsRu['clients.import.error.excel']));
    expect(fetchMock).not.toHaveBeenCalled();
    choose('0555123456');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(clientsRu['clients.import.error.limit']));
});

test('every text the dialog builds a key for exists in three languages', () => {
    for (const dictionary of [clientsRu, clientsKy, clientsEn] as Record<string, string>[]) {
        for (const kind of ['tooBig', 'excel', 'empty', 'noPhones', 'tooMany', 'read', 'limit', 'forbidden', 'network']) {
            expect(dictionary[`clients.import.error.${kind}`]).toBeTruthy();
        }
    }
});
