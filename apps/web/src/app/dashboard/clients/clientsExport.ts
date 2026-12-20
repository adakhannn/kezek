import { fetchClientsPage } from './clientCardApi';

import type { ClientListItem, ClientSort } from '@/lib/clientCard/clientCardTypes';
import type { CsvValue } from '@/lib/csv';

/** The API gives at most 100 rows a page; a bigger base is cut at this many rows (audit P14). */
export const CLIENTS_EXPORT_PAGE = 100;
export const CLIENTS_EXPORT_MAX = 3000;

/** «YYYY-MM-DD» of an instant in the business's time zone; empty for none. */
export function exportDay(value: string | null, timeZone: string): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Every client of the search and sort on the screen, page by page. Null when a page fails. */
export async function loadClientsForExport(args: { bizId: string; search: string; sort: ClientSort }): Promise<ClientListItem[] | null> {
    const all: ClientListItem[] = [];
    for (let offset = 0; offset < CLIENTS_EXPORT_MAX; offset += CLIENTS_EXPORT_PAGE) {
        const result = await fetchClientsPage({ ...args, limit: CLIENTS_EXPORT_PAGE, offset });
        if (!result.ok) return null;
        all.push(...result.data.items);
        if (result.data.items.length < CLIENTS_EXPORT_PAGE || all.length >= result.data.total) break;
    }
    return all.slice(0, CLIENTS_EXPORT_MAX);
}

/** The rows of «clients-<day>.csv»: a header row, then one row per client. */
export function clientsCsvRows(items: ClientListItem[], header: string[], timeZone: string): CsvValue[][] {
    return [header, ...items.map((item) => [
        item.name ?? '', item.phone ?? '', item.email ?? '',
        exportDay(item.firstVisitAt, timeZone), exportDay(item.lastVisitAt, timeZone),
        item.visits, item.noShows, item.cancellations, item.spent, item.activePackages,
    ])];
}
