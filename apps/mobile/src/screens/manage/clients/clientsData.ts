import { formatVisitDate, formatVisitWhen } from '@shared-client/visitFormat';

import type { MobileI18nKey, Translate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';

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
    /** The visit's shift line (service − discount); null when the visit has no line (shown as «—»). */
    amount: number | null;
    paidByPackage: boolean;
    rating: number | null;
    shiftNote: string | null;
};

export type ClientPackage = { id: string; planName: string; remaining: number; total: number; validUntil: string | null };

export type ClientCard = {
    timezone: string | null;
    client: { key: string; kind: ClientKind; name: string | null; phone: string | null; email: string | null; firstVisitAt: string | null };
    summary: {
        lastVisitAt: string | null;
        visits: number;
        noShows: number;
        cancellations: number;
        spent: number;
        favoriteStaffName: string | null;
        favoriteServiceName: string | null;
    };
    upcoming: CardBooking[];
    history: CardBooking[];
    historyTotal: number;
    packages: ClientPackage[];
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
    return {
        timezone: str(body.timezone),
        client: {
            key: str(client.key) ?? '',
            kind: kindOf(client.kind),
            name: str(client.name),
            phone: str(client.phone),
            email: str(client.email),
            firstVisitAt: str(client.firstVisitAt),
        },
        summary: {
            lastVisitAt: str(summary.lastVisitAt),
            visits: num(summary.visits),
            noShows: num(summary.noShows),
            cancellations: num(summary.cancellations),
            spent: num(summary.spent),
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
    if (status === 403) return 'forbidden';
    if (status === 404 || status === 400) return 'notFound';
    return 'failed';
}

// ---------------------------------------------------------------------------------------------
// Client key of a booking (contract «Client key»)
// ---------------------------------------------------------------------------------------------

/**
 * public.normalize_booking_phone in TypeScript (migration 20261201090000_guest_booking_limits):
 * E.164 of a booking phone, or null when implausible. Kyrgyz local forms get +996.
 */
export function normalizeBookingPhone(phone: string | null | undefined): string | null {
    const raw = (phone ?? '').trim();
    let digits = raw.replace(/[^0-9]/g, '');
    if (!digits || /[A-Za-z]/.test(raw)) return null;
    if (!raw.startsWith('+')) {
        if (digits.startsWith('00')) digits = digits.slice(2);
        else if (digits.length === 10 && digits.startsWith('0')) digits = `996${digits.slice(1)}`;
        else if (digits.length === 9) digits = `996${digits}`;
    }
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
    if (digits.startsWith('996') && digits.length !== 12) return null;
    return `+${digits}`;
}

/** The card key of a booking's client: `a:<user>` for an account, `p:<E.164>` for a guest; null: no card. */
export function clientKeyOf(booking: { client_id: string | null; client_phone: string | null }): string | null {
    if (booking.client_id) return `a:${booking.client_id}`;
    const phone = normalizeBookingPhone(booking.client_phone);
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
    return name?.trim() || t('clientCard.noName');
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
