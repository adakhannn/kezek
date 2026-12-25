import { normalizePhoneE164 } from '@shared-client/validation';
import { formatVisitDate, formatVisitWhen } from '@shared-client/visitFormat';

import type { MobileI18nKey, Translate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';
import { localizedClientName } from '../../../utils/clientName';
import { parseMergedCards, parseMergeSuggestions, type MergedCard, type MergeSuggestion } from './clientMerge';
import { parseCardViewer, parseClientNotes, type CardViewer, type ClientNote } from './clientNotes';

/*
 * The client card, step 1 (read-only, owner / admin / manager): the «Клиенты» list
 * (POST /api/dashboard/clients) and one client's card (POST /api/dashboard/clients/card), as the
 * website's /dashboard/clients shows them. Both are POST with a JSON body because the client key of a
 * guest is a phone number: it never goes into a URL, a route param, a log line or analytics.
 */

export type ClientSort = 'lastVisit' | 'visits' | 'spent';
export const CLIENT_SORTS: readonly ClientSort[] = ['lastVisit', 'visits', 'spent'];
export const CLIENT_SORT_LABEL: Record<ClientSort, MobileI18nKey> = {
    lastVisit: 'clientCard.list.sort.lastVisit',
    visits: 'clientCard.list.sort.visits',
    spent: 'clientCard.list.sort.spent',
};

export const CLIENTS_PAGE_SIZE = 30;
export const CLIENT_HISTORY_PAGE_SIZE = 50;
export const CLIENT_SEARCH_MAX = 100;

export type ClientKind = 'account' | 'guest';

export type ClientListItem = {
    key: string;
    kind: ClientKind;
    name: string | null;
    phone: string | null;
    email: string | null;
    firstVisitAt: string | null;
    lastVisitAt: string | null;
    visits: number;
    noShows: number;
    cancellations: number;
    spent: number;
    activePackages: number;
};

export type ClientsPage = { total: number; items: ClientListItem[] };

export type CardBookingStatus = 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';

export type CardBooking = {
    bookingId: string;
    startAt: string;
    endAt: string | null;
    status: string;
    branchName: string | null;
    staffName: string | null;
    services: string[];
    /** The visit's shift line service_amount, already after the discount; null when the visit has no line (shown as «—»). */
    amount: number | null;
    paidByPackage: boolean;
    rating: number | null;
    shiftNote: string | null;
};

export type ClientPackage = { id: string; planName: string; remaining: number; total: number; validUntil: string | null };

/** ready: «Продать пакет»; account_needed: packages are on sale, but a package belongs to an account and this is a guest. */
export type ClientPackageSale = 'ready' | 'account_needed';

export type ClientCard = {
    timezone: string | null;
    client: {
        key: string;
        kind: ClientKind;
        name: string | null;
        phone: string | null;
        email: string | null;
        firstVisitAt: string | null;
        /** Step 3 (managers): «+996 *** 3456», to name this card in the merge confirm. */
        maskedPhone: string | null;
    };
    summary: {
        lastVisitAt: string | null;
        visits: number;
        noShows: number;
        cancellations: number;
        /** null for a master (step 2): the business's money is not theirs to see. */
        spent: number | null;
        favoriteStaffName: string | null;
        favoriteServiceName: string | null;
    };
    upcoming: CardBooking[];
    history: CardBooking[];
    historyTotal: number;
    packages: ClientPackage[];
    /** Whether a package can be sold from this card; null for a master, when nothing is on sale and from an older server. */
    packageSale: ClientPackageSale | null;
    /** Step 2: who reads the card (a step 1 server sends none: a manager). */
    viewer: CardViewer;
    /** Step 2: the salon's notes, pinned first; null from a server without notes. */
    notes: ClientNote[] | null;
    /** Step 3 (managers): guest cards merged into this one; empty for a master or an older server. */
    merged: MergedCard[];
    /** Step 3 (managers): «Возможно, тот же клиент». */
    suggestions: MergeSuggestion[];
};

// ---------------------------------------------------------------------------------------------
// Parsing: tolerant of a `{ ok, data }` envelope and of numbers sent as strings (numeric columns).
// ---------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

/** The payload of a success answer: the contract puts it at the top level; a `data` wrapper is accepted too. */
function payload(raw: unknown): Json {
    if (!isRecord(raw)) return {};
    return isRecord(raw.data) ? raw.data : raw;
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
function num(value: unknown): number {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
}
function numOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}
const kindOf = (value: unknown): ClientKind => (value === 'guest' ? 'guest' : 'account');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function parseClientsPage(raw: unknown): ClientsPage {
    const body = payload(raw);
    const items = list(body.items).filter(isRecord).flatMap((item): ClientListItem[] => {
        const key = str(item.key);
        if (!key) return [];
        return [{
            key,
            kind: kindOf(item.kind),
            name: str(item.name),
            phone: str(item.phone),
            email: str(item.email),
            firstVisitAt: str(item.firstVisitAt),
            lastVisitAt: str(item.lastVisitAt),
            visits: num(item.visits),
            noShows: num(item.noShows),
            cancellations: num(item.cancellations),
            spent: num(item.spent),
            activePackages: num(item.activePackages),
        }];
    });
    return { total: Math.max(num(body.total), items.length), items };
}

function parseCardBooking(item: Json): CardBooking | null {
    const bookingId = str(item.bookingId);
    const startAt = str(item.startAt);
    if (!bookingId || !startAt) return null;
    return {
        bookingId,
        startAt,
        endAt: str(item.endAt),
        status: typeof item.status === 'string' ? item.status : '',
        branchName: str(item.branchName),
        staffName: str(item.staffName),
        services: list(item.services).map(str).filter((name): name is string => !!name),
        amount: numOrNull(item.amount),
        paidByPackage: item.paidByPackage === true,
        rating: numOrNull(item.rating),
        shiftNote: str(item.shiftNote),
    };
}

const bookingsOf = (value: unknown) => list(value).filter(isRecord).map(parseCardBooking).filter((row): row is CardBooking => !!row);

export function parseClientCard(raw: unknown): ClientCard {
    const body = payload(raw);
    const client = isRecord(body.client) ? body.client : {};
    const summary = isRecord(body.summary) ? body.summary : {};
    const history = bookingsOf(body.history);
    const viewer = parseCardViewer(body.viewer);
    return {
        timezone: str(body.timezone),
        client: {
            key: str(client.key) ?? '',
            kind: kindOf(client.kind),
            name: str(client.name),
            phone: str(client.phone),
            email: str(client.email),
            firstVisitAt: str(client.firstVisitAt),
            maskedPhone: viewer.role === 'manager' ? str(client.maskedPhone) : null,
        },
        summary: {
            lastVisitAt: str(summary.lastVisitAt),
            visits: num(summary.visits),
            noShows: num(summary.noShows),
            cancellations: num(summary.cancellations),
            spent: viewer.canSeeMoney ? num(summary.spent) : null,
            favoriteStaffName: str(summary.favoriteStaffName),
            favoriteServiceName: str(summary.favoriteServiceName),
        },
        upcoming: bookingsOf(body.upcoming),
        history,
        historyTotal: Math.max(num(body.historyTotal), history.length),
        packages: list(body.packages).filter(isRecord).flatMap((item): ClientPackage[] => {
            const id = str(item.id);
            return id ? [{ id, planName: str(item.planName) ?? '', remaining: num(item.remaining), total: num(item.total), validUntil: str(item.validUntil) }] : [];
        }),
        packageSale: viewer.role === 'manager' && (body.packageSale === 'ready' || body.packageSale === 'account_needed') ? body.packageSale : null,
        viewer,
        notes: parseClientNotes(body.notes),
        merged: viewer.role === 'manager' ? parseMergedCards(body.merged) : [],
        suggestions: viewer.role === 'manager' ? parseMergeSuggestions(body.suggestions) : [],
    };
}

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

export type ClientsQuery = { bizId: string; search: string; sort: ClientSort; page: number };

export async function fetchClientsPage({ bizId, search, sort, page }: ClientsQuery): Promise<ClientsPage> {
    const body: Json = { bizId, sort, limit: CLIENTS_PAGE_SIZE, offset: (Math.max(1, page) - 1) * CLIENTS_PAGE_SIZE };
    const text = search.trim().slice(0, CLIENT_SEARCH_MAX);
    if (text) body.search = text;
    const raw = await apiRequest<unknown>('/api/dashboard/clients', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
    });
    return parseClientsPage(raw);
}

export async function fetchClientCard(bizId: string, key: string, historyOffset = 0): Promise<ClientCard> {
    const raw = await apiRequest<unknown>('/api/dashboard/clients/card', {
        method: 'POST',
        body: JSON.stringify({ bizId, key, historyLimit: CLIENT_HISTORY_PAGE_SIZE, historyOffset }),
        headers: { 'Content-Type': 'application/json' },
    });
    return parseClientCard(raw);
}

/** What a failed read means for the screen: no access, no such client, or a failure to retry. */
export type ClientsFailure = 'forbidden' | 'notFound' | 'failed';
export function clientsFailure(error: unknown): ClientsFailure {
    const status = getApiErrorStatus(error);
    // ApiError carries the JSON body as `details`: { ok: false, error: 'forbidden' | 'not_found' | 'validation', message }.
    const details = isRecord(error) && isRecord(error.details) ? error.details : {};
    const code = typeof details.error === 'string' ? details.error : null;
    if (status === 403 || code === 'forbidden') return 'forbidden';
    if (status === 404 || status === 400 || code === 'not_found' || code === 'validation') return 'notFound';
    return 'failed';
}

// ---------------------------------------------------------------------------------------------
// Client key of a booking (contract «Client key»)
// ---------------------------------------------------------------------------------------------

/**
 * The card key of a booking's client: `a:<user>` for an account, `p:<E.164>` for a guest; null: no card.
 * The guest phone goes through normalizePhoneE164, the website's copy of the SQL normalize_booking_phone
 * (same rules: +996 local forms, 8..15 digits, exactly 9 national digits after 996). The server may answer
 * with another, canonical key (a guest phone that is an account's confirmed phone becomes `a:<user>`).
 */
export function clientKeyOf(booking: { client_id: string | null; client_phone: string | null }): string | null {
    if (booking.client_id) return `a:${booking.client_id}`;
    const phone = normalizePhoneE164(booking.client_phone);
    return phone ? `p:${phone}` : null;
}

/*
 * The key stays in memory: the card route carries only an opaque reference, so a guest's phone never
 * lands in navigation state (and from there in a deep link, a crash report or analytics).
 */
const keyRefs = new Map<string, string>();
let refCounter = 0;

export function clientCardRef(key: string): string {
    for (const [ref, stored] of keyRefs) if (stored === key) return ref;
    refCounter += 1;
    const ref = `c${refCounter}`;
    keyRefs.set(ref, key);
    return ref;
}

export function clientKeyForRef(ref: string | undefined): string | null {
    return ref ? keyRefs.get(ref) ?? null : null;
}

// ---------------------------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------------------------

export function clientDisplayName(name: string | null, t: Translate): string {
    return localizedClientName(name, t) ?? t('clientCard.noName');
}

/** «27 нояб.» in the business zone (the year only when it is not this year). */
export function clientDate(iso: string | null, t: Translate, timeZone: string | null | undefined, now?: Date): string {
    if (!iso) return '—';
    return formatVisitDate(iso, t.locale, timeZone, now) || '—';
}

/** «27 нояб. • 19:00» in the business zone. */
export function visitWhen(iso: string, t: Translate, timeZone: string | null | undefined, now?: Date): string {
    return formatVisitWhen(iso, null, t.locale, timeZone, now);
}

/** A package's last day: a `YYYY-MM-DD` business date (no shift) or an instant in the business zone. */
export function packageUntil(value: string, t: Translate, timeZone: string | null | undefined, now?: Date): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? formatVisitDate(`${value}T12:00:00Z`, t.locale, 'UTC', now)
        : formatVisitDate(value, t.locale, timeZone, now);
}

/** «★★★★☆» for a 1..5 rating; empty when there is none. */
export function ratingStars(rating: number | null): string {
    if (rating === null) return '';
    const full = Math.max(0, Math.min(5, Math.round(rating)));
    return `${'★'.repeat(full)}${'☆'.repeat(5 - full)}`;
}
