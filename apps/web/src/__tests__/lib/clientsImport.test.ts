import { TextDecoder } from 'node:util';

import { clientAddOutcome, decodeClientFile, parseClientBytes, parseClientFile, phoneOfCell } from '@shared-client/clientImport';

import { toCsv } from '@/lib/csv';

const bytes = (...values: number[]) => new Uint8Array(values);

describe('decodeClientFile', () => {
    test('reads UTF-8, the windows-1251 of Excel and UTF-16', () => {
        expect(decodeClientFile(new Uint8Array(Buffer.from('Имя;Телефон', 'utf8')))).toBe('Имя;Телефон');
        expect(decodeClientFile(bytes(0xc8, 0xec, 0xff, 0x3b, 0x31))).toBe('Имя;1');
        expect(decodeClientFile(new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Имя', 'utf16le')])))).toBe('Имя');
    });

    test('decodes as the platform does: every windows-1251 byte, long and 4-byte UTF-8, a cut character is not UTF-8', () => {
        const all = new Uint8Array(Array.from({ length: 256 }, (_, byte) => byte));
        expect(decodeClientFile(all)).toBe(new TextDecoder('windows-1251').decode(all));
        const long = 'Өмүрбек Ңүжа 😀 '.repeat(2000);
        expect(decodeClientFile(new Uint8Array(Buffer.from(long, 'utf8')))).toBe(long);
        expect(decodeClientFile(bytes(0xd0, 0x98, 0xd0))).toBe('Р˜Р'.replace('˜', '\u0098'));
        expect(decodeClientFile(bytes(0xfe, 0xff, 0x04, 0x18))).toBe('И');
        expect(parseClientBytes(new Uint8Array(2 * 1024 * 1024 + 1))).toEqual({ ok: false, error: 'tooBig' });
    });

    test('a workbook is not a CSV', () => {
        expect(decodeClientFile(bytes(0x50, 0x4b, 0x03, 0x04, 0))).toBeNull();
        expect(decodeClientFile(bytes(0xd0, 0xcf, 0x11, 0xe0, 0))).toBeNull();
    });
});

describe('clientAddOutcome: what the only row of «Добавить клиента» came to', () => {
    const row = { total: 1, added: 0, existing: 0, duplicates: 0, invalid: 0, team: 0 };
    test.each([
        ['added', { ...row, added: 1 }], ['existing', { ...row, existing: 1 }], ['team', { ...row, team: 1 }],
        ['invalid', { ...row, invalid: 1 }], ['invalid', row],
    ])('%s', (outcome, result) => expect(clientAddOutcome(result)).toBe(outcome));
});

describe('phoneOfCell', () => {
    test.each([
        ['0555 12-34-56', '+996555123456'], ['555123456', '+996555123456'], ['996555123456', '+996555123456'],
        ['нет, 0700123456', '+996700123456'], ['0555123456 / 0700123456', '+996555123456'],
        ['12.05.1990', null], ['9,96555E+11', null], ['', null], [undefined, null],
    ])('%s → %s', (cell, phone) => expect(phoneOfCell(cell)).toBe(phone));
});

describe('parseClientFile', () => {
    test('finds the titled columns, joins the surname and reports rows without a phone', () => {
        const text = 'ИНН;Фамилия;Имя;Моб. телефон\r\n21205199000123;Асанова;Айпери;0555 123 456\r\n\r\n;;Без номера;\r\n;;"Салон ""Лена""; окно";+7 701 123 4567\r\n';
        expect(parseClientFile(text)).toEqual({
            ok: true,
            rows: [{ name: 'Айпери Асанова', phone: '+996555123456' }, { name: 'Салон "Лена"; окно', phone: '+77011234567' }],
            skipped: [4],
        });
    });

    test('works without a header and with tabs', () => {
        expect(parseClientFile('0555123456\tАйпери\n0700123456\t\n')).toEqual({
            ok: true, rows: [{ name: 'Айпери', phone: '+996555123456' }, { name: '', phone: '+996700123456' }], skipped: [],
        });
        expect(parseClientFile('0555123456')).toMatchObject({ ok: true, rows: [{ name: '', phone: '+996555123456' }] });
    });

    test('reads back the file of «Скачать CSV», the BOM and «sep=» included', () => {
        const csv = toCsv([['Имя', 'Телефон', 'E-mail', 'Первый визит'], ['=Лена', '+996555123456', 'l@example.test', '2026-12-01']], ';');
        expect(parseClientFile(`\uFEFFsep=;\r\n${csv}`)).toEqual({ ok: true, rows: [{ name: '=Лена', phone: '+996555123456' }], skipped: [] });
    });

    test('explains a file it cannot use', () => {
        expect(parseClientFile('\n;;\n')).toEqual({ ok: false, error: 'empty' });
        expect(parseClientFile('Имя;Телефон\n')).toEqual({ ok: false, error: 'empty' });
        expect(parseClientFile('Имя;Телефон\nЛена;9,96555E+11\n')).toEqual({ ok: false, error: 'noPhones' });
        expect(parseClientFile(Array.from({ length: 3001 }, (_, n) => `К;+99677${String(n).padStart(7, '0')}`).join('\n'))).toEqual({ ok: false, error: 'tooMany' });
    });
});
