import { normalizePhoneE164 } from '@shared-client/validation';

import { CLIENT_IMPORT_MAX_ROWS, CLIENT_IMPORT_NAME_MAX, type ClientImportRow } from '@/lib/clientCard/clientCardTypes';

/**
 * The owner's client list from a file (audit P14), read in the browser: only names and phones go to the server.
 * Excel in Kyrgyzstan saves CSV in windows-1251 with «;», Google Sheets in UTF-8 with «,»; tabs come from «Text».
 */
export const CLIENT_IMPORT_MAX_BYTES = 2 * 1024 * 1024;

export type ClientImportFileError = 'tooBig' | 'excel' | 'empty' | 'noPhones' | 'tooMany';
export type ClientImportFile =
    /** `skipped`: line numbers of rows that have text but no readable phone. */
    | { ok: true; rows: ClientImportRow[]; skipped: number[] }
    | { ok: false; error: ClientImportFileError };

/** Text of the file, or null for a workbook (.xlsx / .xls) saved without «Save as CSV». */
export function decodeClientFile(bytes: Uint8Array): string | null {
    const starts = (...head: number[]) => head.every((byte, index) => bytes[index] === byte);
    if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0xd0, 0xcf, 0x11, 0xe0)) return null;
    if (starts(0xff, 0xfe)) return new TextDecoder('utf-16le').decode(bytes);
    if (starts(0xfe, 0xff)) return new TextDecoder('utf-16be').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1251').decode(bytes);
    }
}

type Line = { line: number; cells: string[] };

function detectSeparator(text: string): string {
    const head = text.split(/\r\n|\r|\n/).find((row) => row.trim())?.replace(/"[^"]*"/g, '') ?? '';
    return [';', '\t', ','].reduce((best, mark) => (head.split(mark).length > head.split(best).length ? mark : best));
}

/** Rows of the file: quoted cells may hold separators, line breaks and doubled quotes. Empty rows are dropped. */
function readLines(text: string, separator: string): Line[] {
    const lines: Line[] = [];
    let cells: string[] = [];
    let cell = '';
    let quoted = false;
    let line = 1;
    let start = 1;
    const endRow = () => {
        cells.push(cell);
        cell = '';
        if (cells.some((value) => value.trim())) lines.push({ line: start, cells: cells.map((value) => value.trim()) });
        cells = [];
    };
    for (let i = 0; i < text.length; i += 1) {
        const char = text[i];
        const lineBreak = char === '\n' || (char === '\r' && text[i + 1] !== '\n');
        if (lineBreak) line += 1;
        if (quoted) {
            if (char !== '"') cell += char;
            else if (text[i + 1] === '"') { cell += '"'; i += 1; }
            else quoted = false;
        } else if (char === '"' && !cell.trim()) {
            cell = '';
            quoted = true;
        } else if (char === separator) {
            cells.push(cell);
            cell = '';
        } else if (lineBreak) {
            endRow();
            start = line;
        } else if (char !== '\r') {
            cell += char;
        }
    }
    endRow();
    return lines;
}

const PHONE_HEADER = /тел|моб|номер|phone|mobile|whats|ватсап|вотсап/i;
const SURNAME_HEADER = /^(фамилия|surname|last ?name)$/i;
const NAME_HEADER = /имя|фио|клиент|гость|аты|кардар|name|client|customer/i;

/** The first phone of a cell: «0555 12-34-56», or one of «0555123456, 0700123456». At least 9 digits: a date is no phone. */
export function phoneOfCell(value: string | undefined): string | null {
    const text = value ?? '';
    for (const part of [text, ...text.split(/[,;/\n]/)]) {
        const phone = part.replace(/\D/g, '').length >= 9 ? normalizePhoneE164(part) : null;
        if (phone) return phone;
    }
    return null;
}

/** A name cell; the apostrophe our own export puts before «=», «+», «-», «@» is taken off. */
const nameOf = (cells: string[], columns: number[]) => columns
    .map((column) => (cells[column] ?? '').replace(/^'(?=[=+\-@|%])/, ''))
    .join(' ').replace(/\s+/g, ' ').trim().slice(0, CLIENT_IMPORT_NAME_MAX);

export function parseClientFile(text: string): ClientImportFile {
    let body = text.replace(/^\uFEFF/, '');
    // «sep=;» is Excel's own first line
    const declared = /^sep=(.)(\r\n|\r|\n)/i.exec(body);
    if (declared) body = body.replace(/^.*/, '');
    const lines = readLines(body, declared?.[1] ?? detectSeparator(body));
    if (lines.length === 0) return { ok: false, error: 'empty' };

    const first = lines[0].cells;
    const isHeader = !first.some((cell) => phoneOfCell(cell)) && first.some((cell) => PHONE_HEADER.test(cell) || NAME_HEADER.test(cell));
    const data = isHeader ? lines.slice(1) : lines;
    if (data.length === 0) return { ok: false, error: 'empty' };

    // The phone column: the one with the most phones, a titled one first («Телефон» wins over «ИНН»).
    const width = lines.reduce((most, row) => Math.max(most, row.cells.length), 0);
    const scores = Array.from({ length: width }, (_, column) => {
        const phones = data.filter((row) => phoneOfCell(row.cells[column])).length;
        return phones && isHeader && PHONE_HEADER.test(first[column] ?? '') ? phones + data.length : phones;
    });
    const phoneColumn = scores.indexOf(Math.max(...scores));
    if (!scores[phoneColumn]) return { ok: false, error: 'noPhones' };

    const columns = Array.from({ length: width }, (_, column) => column).filter((column) => column !== phoneColumn);
    const titled = (pattern: RegExp) => (isHeader ? columns.filter((column) => pattern.test(first[column] ?? '')) : []);
    const surname = titled(SURNAME_HEADER)[0];
    const name = titled(NAME_HEADER).find((column) => column !== surname)
        ?? (isHeader ? undefined : columns.find((column) => data.some((row) => /\p{L}/u.test(row.cells[column] ?? ''))));
    const nameColumns = [name, surname].filter((column): column is number => column !== undefined);

    const rows: ClientImportRow[] = [];
    const skipped: number[] = [];
    for (const { line, cells } of data) {
        const phone = phoneOfCell(cells[phoneColumn]);
        if (phone) rows.push({ name: nameOf(cells, nameColumns), phone });
        else skipped.push(line);
    }
    if (rows.length > CLIENT_IMPORT_MAX_ROWS) return { ok: false, error: 'tooMany' };
    return { ok: true, rows, skipped };
}

export async function readClientFile(file: File): Promise<ClientImportFile> {
    if (file.size > CLIENT_IMPORT_MAX_BYTES) return { ok: false, error: 'tooBig' };
    const text = decodeClientFile(new Uint8Array(await file.arrayBuffer()));
    return text === null ? { ok: false, error: 'excel' } : parseClientFile(text);
}
