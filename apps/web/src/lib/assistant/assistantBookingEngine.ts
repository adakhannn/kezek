import { createHash } from 'node:crypto';

import { closureOn, type ClosurePeriod } from '@shared-client/branchClosures';

import type { ClientCardRpc } from '@/lib/clientCard/clientCardService';
import { isDeletedClientName, type ClientLookupItem } from '@/lib/clientCard/clientCardTypes';
import { lookupBusinessClients, type ClientLookupAdmin } from '@/lib/clientCard/clientMergeService';
import { logError } from '@/lib/log';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * The booking engine of «Помощник» v2 (docs/assistant/ASSISTANT.md §v2): find a client, the services, free slots, and
 * store a booking DRAFT. Nothing here creates a booking: only the human's «Записать» does
 * (assistantDraftService.confirmAssistantDraft → the dashboard booking command).
 *
 * Kept free of owner-only assumptions so a client-facing booking chat (site, app, WhatsApp) can reuse it later: the
 * scope (business, actor) comes from the caller, slots come from get_free_slots_page_v1 (every free master, by the generator of
 * the public booking page), called with the caller's own session, the draft rows are per actor.
 *
 * What reaches the model: opaque client refs, first name + surname initial, visit counts and dates, service / master /
 * branch names, times. Never a phone, an e-mail, a note or a raw client key.
 */

export type RpcResult = { data: unknown; error: { message?: string; code?: string } | null };
/** The caller's own client (RLS / auth.uid()): the same reads the dashboard makes as this person. */
export type EngineDb = { rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult> };
type Query = PromiseLike<RpcResult> & {
    eq(column: string, value: unknown): Query;
    in(column: string, values: unknown[]): Query;
    order(column: string, options?: { ascending?: boolean }): Query;
    limit(count: number): Query;
};
/** The service client; every read below is scoped by bizId. */
export type EngineAdmin = EngineDb & { from(table: string): { select(columns: string): Query } };

/** A client found by find_clients in this question: the server-side identity behind an opaque ref. */
export type ClientRefEntry = { key: string; accountId: string | null; name: string | null; phone: string | null; display: string | null };

export type DraftSummary = {
    /** full_name: a new client only, the name the model took down; the card's editable starting value. */
    client: { name: string | null; new: boolean; full_name?: string };
    /** Client booking chats: the person the client books for, when it is not the client. */
    visitor_name?: string;
    services: Array<{ name: string; duration_min: number }>;
    staff_name: string | null;
    branch_name: string | null;
    /** The business has more than one active branch: the card shows branch_name. */
    multi_branch?: boolean;
    start_at: string;
    end_at: string;
    tz: string;
    price_from: number;
    price_to: number;
    currency: 'som';
};

export type DraftEvent = { draft_id: string; expires_at: string; summary: DraftSummary };

export type DraftClient =
    | { kind: 'account'; account_id: string }
    | { kind: 'guest'; name: string; phone: string }
    | { kind: 'new'; name: string };

/** What assistant_booking_drafts.payload holds: the resolved ids the confirm sends to the booking command. */
export type DraftPayload = {
    v: 1;
    branch_id: string;
    staff_id: string;
    start_at: string;
    end_at: string;
    services: Array<{ service_id: string; duration_min: number }>;
    client: DraftClient;
};

export type EngineContext = {
    db: EngineDb;
    admin: EngineAdmin;
    bizId: string;
    actorId: string;
    tz: string;
    locale: ReportsLocale;
    /** Refs handed out by find_clients in this question (refs are not stored: a new question searches again). */
    clientRefs: Map<string, ClientRefEntry>;
    /** Drafts proposed in this question (at most MAX_DRAFTS_PER_QUESTION), shared by parallel calls of the question. */
    drafts: { count: number };
    onDraft: (draft: DraftEvent) => void;
    now?: () => number;
    /** The dates a branch is closed for from `from` on: why a day has no free time. Absent or empty when unknown. */
    closures?: (branchId: string, from: string) => Promise<readonly ClosurePeriod[]>;
    /**
     * The client's chat, when no master was chosen: every start of a day once, with the master who would take the client. Absent (the
     * owner's assistant): every start with all the masters free then.
     */
    anyMasterDay?: (day: string) => Promise<Slot[] | null>;
};

export type EngineResult = { ok: true; value: unknown } | { ok: false; error: string; hint: string };

export const MAX_DRAFTS_PER_QUESTION = 3;
export const MAX_CLIENT_CANDIDATES = 5;
export const MAX_SLOTS = 10;
export const MAX_SLOT_DAYS = 14;
export const MAX_SERVICES_PER_BOOKING = 5;
/** The dashboard's lead time (useQuickDeskSlots): a slot starts at least 30 minutes from now. */
export const SLOT_LEAD_MINUTES = 30;
const SLOT_PAGES_PER_DAY = 3;
const SLOT_STEP_MS = 30 * 60_000;
/** How many starts outside the asked time are offered when none is free then. */
const NEAREST_SLOTS = 4;

export type TimeOfDay = 'morning' | 'afternoon' | 'evening';

const fail = (error: string, hint: string): EngineResult => ({ ok: false, error, hint });

/** The same opaque ref as assistant_lapsed_clients ('c_' + 10 hex of md5(biz:key)). Exported for tests. */
export function clientRef(bizId: string, key: string): string {
    return `c_${createHash('md5').update(`${bizId}:${key}`, 'utf8').digest('hex').slice(0, 10)}`;
}

/**
 * «Айгуль Б.»: the first word and the initial of the second. A digit or '@' in a word means a phone or an e-mail was
 * typed as the name: such a name is never shown (null). Exported for tests.
 */
export function displayName(name: string | null | undefined): string | null {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.some((word) => /[0-9@]/.test(word))) return null;
    const [first, second] = words;
    return second ? `${first} ${second[0].toUpperCase()}.` : first;
}

/** Local date, time and weekday of an instant in the business time zone. Exported for tests. */
export function localParts(iso: string, tz: string): { date: string; time: string; weekday: string } {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, weekday: parts.weekday };
}

/** An instant as the booking command takes it: ISO 8601 UTC to the second (2026-12-17T08:00:00Z). */
export function isoSeconds(ms: number): string {
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function addDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

export function daysInclusive(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

/** Morning before 12:00, afternoon 12:00–17:00, evening from 17:00 (business time). */
export function inTimeOfDay(time: string, part: TimeOfDay | undefined): boolean {
    if (!part) return true;
    if (part === 'morning') return time < '12:00';
    if (part === 'afternoon') return time >= '12:00' && time < '17:00';
    return time >= '17:00';
}

function serviceName(row: ServiceRow, locale: ReportsLocale): string {
    const localized = locale === 'ky' ? row.name_ky : locale === 'en' ? row.name_en : null;
    return (localized?.trim() || row.name_ru || '').slice(0, 120);
}

type ServiceRow = {
    id: string; name_ru: string; name_ky: string | null; name_en: string | null;
    duration_min: number; price_from: number | null; price_to: number | null; branch_id: string;
};
const SERVICE_COLUMNS = 'id,name_ru,name_ky,name_en,duration_min,price_from,price_to,branch_id';

async function rows<T>(query: PromiseLike<RpcResult>, what: string): Promise<T[] | null> {
    const { data, error } = await query;
    if (error) {
        logError('AssistantBooking', `${what} read failed`, { code: error.code ?? null });
        return null;
    }
    return Array.isArray(data) ? (data as T[]) : [];
}

// ------------------------------------------------------------------------------------------------ find_clients

/**
 * Up to 5 clients of the business whose card matches a name, through the dashboard's «Из базы» lookup (client card
 * list, the caller's own access). Names only: a query with a digit or '@' (a phone, an e-mail) is refused, so the
 * model can never look a person up by contact.
 */
export async function findClients(ctx: EngineContext, query: string): Promise<EngineResult> {
    const q = query.trim();
    if (q.length < 2 || q.length > 60) return fail('query_invalid', 'Search by 2 to 60 letters of the name.');
    if (/[0-9@]/.test(q)) return fail('search_by_name_only', 'Search by name only; phones and e-mails are never used here.');
    const found = await lookupBusinessClients(ctx.db as unknown as ClientCardRpc, ctx.admin as unknown as ClientLookupAdmin, { bizId: ctx.bizId, q });
    if (!found.ok) return fail('clients_failed', 'Clients could not be read right now.');
    const candidates = found.data.filter((item): item is ClientLookupItem & { key: string } =>
        item.isClient && typeof item.key === 'string' && !isDeletedClientName(item.name)
        // The lookup also matches e-mails and phones: only a card whose name holds the query is a candidate.
        && (item.name ?? '').toLocaleLowerCase().includes(q.toLocaleLowerCase()));
    const clients = candidates.slice(0, MAX_CLIENT_CANDIDATES).map((item) => {
        const ref = clientRef(ctx.bizId, item.key);
        const display = displayName(item.name);
        ctx.clientRefs.set(ref, { key: item.key, accountId: item.accountId, name: item.name, phone: item.phone, display });
        return {
            ref,
            name: display,
            visits: item.visits,
            last_visit: item.lastVisitAt ? localParts(item.lastVisitAt, ctx.tz).date : null,
        };
    });
    return { ok: true, value: { query: q, found: candidates.length, more: candidates.length > clients.length, clients } };
}

// ------------------------------------------------------------------------------------------------ list_services

export async function listServices(ctx: EngineContext, branchId: string | undefined): Promise<EngineResult> {
    let query = ctx.admin.from('services').select(SERVICE_COLUMNS).eq('biz_id', ctx.bizId).eq('active', true);
    if (branchId) query = query.eq('branch_id', branchId);
    const list = await rows<ServiceRow>(query.order('name_ru').limit(100), 'services');
    if (!list) return fail('services_failed', 'Services could not be read right now.');
    return {
        ok: true,
        value: {
            currency: 'som',
            note: 'A service belongs to one branch; book it in its branch.',
            services: list.slice(0, 50).map((row) => ({
                id: row.id, name: serviceName(row, ctx.locale), duration_min: row.duration_min,
                price_from: Number(row.price_from ?? 0), price_to: Number(row.price_to ?? row.price_from ?? 0), branch_id: row.branch_id,
            })),
            ...(list.length > 50 ? { truncated: list.length } : {}),
        },
    };
}

// ------------------------------------------------------------------------------------------------ slots

type Slot = { staff_id: string; branch_id: string; start_at: string; end_at: string };

type ResolvedServices = { rows: ServiceRow[]; branchId: string; minutes: number };

/** The services of this business (active, one branch), in the order asked. */
async function resolveServices(ctx: EngineContext, ids: string[], branchId: string | undefined): Promise<ResolvedServices | EngineResult> {
    if (new Set(ids).size !== ids.length) return fail('services_invalid', 'Each service once.');
    const list = await rows<ServiceRow>(ctx.admin.from('services').select(SERVICE_COLUMNS).eq('biz_id', ctx.bizId).eq('active', true).in('id', ids), 'services');
    if (!list) return fail('services_failed', 'Services could not be read right now.');
    const byId = new Map(list.map((row) => [row.id, row]));
    const ordered = ids.map((id) => byId.get(id));
    if (ordered.some((row) => !row)) return fail('services_invalid', 'Use service ids from list_services.');
    const resolved = ordered as ServiceRow[];
    const branches = new Set(resolved.map((row) => row.branch_id));
    if (branches.size !== 1) return fail('services_invalid', 'All services of one booking must belong to one branch.');
    const serviceBranch = resolved[0].branch_id;
    if (branchId && branchId !== serviceBranch) return fail('branch_mismatch', 'These services belong to another branch: use their branch_id from list_services.');
    return { rows: resolved, branchId: serviceBranch, minutes: resolved.reduce((sum, row) => sum + row.duration_min, 0) };
}

/**
 * Free slots of one business day from get_free_slots_page_v1, by the generator of the public booking page (one service:
 * get_free_slots_service_day_v2 inside; several: get_free_slots_complex_day_v1 with the total duration, only masters who
 * perform every service), called as the caller. null: the read failed.
 */
async function daySlots(ctx: EngineContext, services: ResolvedServices, day: string, staffId: string | null): Promise<Slot[] | null> {
    const single = services.rows.length === 1;
    const out: Slot[] = [];
    let cursor: unknown = null;
    for (let page = 0; page < SLOT_PAGES_PER_DAY; page += 1) {
        const { data, error } = await ctx.db.rpc('get_free_slots_page_v1', {
            p_biz_id: ctx.bizId,
            p_branch_id: services.branchId,
            p_day: day,
            p_service_id: single ? services.rows[0].id : null,
            p_duration_min: single ? null : services.minutes,
            p_staff_id: staffId,
            p_cursor: cursor,
            p_limit: 100,
            p_service_ids: single ? null : services.rows.map((row) => row.id),
        });
        if (error) {
            logError('AssistantBooking', 'get_free_slots_page_v1 failed', { code: error.code ?? null });
            return null;
        }
        const pageData = data as { slots?: unknown; next_cursor?: unknown } | null;
        const slots = Array.isArray(pageData?.slots) ? (pageData.slots as Slot[]) : [];
        for (const slot of slots) {
            if (slot && typeof slot.staff_id === 'string' && slot.branch_id === services.branchId
                && Number.isFinite(Date.parse(slot.start_at)) && Number.isFinite(Date.parse(slot.end_at))) out.push(slot);
        }
        cursor = pageData?.next_cursor ?? null;
        if (!cursor) break;
    }
    return out;
}

async function namesOf(ctx: EngineContext, table: 'staff' | 'branches', ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const column = table === 'staff' ? 'id,full_name' : 'id,name';
    const list = await rows<{ id: string; full_name?: string | null; name?: string | null }>(
        ctx.admin.from(table).select(column).eq('biz_id', ctx.bizId).in('id', ids), table);
    return new Map((list ?? []).map((row) => [row.id, (row.full_name ?? row.name ?? '').trim()]));
}

export type FindSlotsInput = {
    service_ids: string[]; staff_id?: string; branch_id?: string; date_from: string; date_to: string; time_of_day?: TimeOfDay;
    /** Local HH:MM: starts from time_from on and before time_to; the same time in both is exactly that start. */
    time_from?: string; time_to?: string;
};

type Start = { start_at: string; end_at: string; staff: string[] };

const minutesOf = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
};

/** How far a local time is from the asked one, in minutes; 0 when it fits. */
function minutesOutside(time: string, input: FindSlotsInput): number {
    const at = minutesOf(time);
    const from = input.time_from ? minutesOf(input.time_from) : 0;
    const to = input.time_to ? minutesOf(input.time_to) : Infinity;
    if (at < from) return from - at;
    // «At three» comes as the same time twice, or with an end that makes no sense.
    if (input.time_from && to <= from) return at - from;
    return at < to ? 0 : at - to + 1;
}

/** The first starts of the list, no two closer than half an hour. */
function spreadOut(starts: Start[], limit: number): Start[] {
    const picked: Start[] = [];
    for (const start of starts) {
        if (picked.length >= limit) break;
        const at = Date.parse(start.start_at);
        if (picked.every((other) => Math.abs(Date.parse(other.start_at) - at) >= SLOT_STEP_MS)) picked.push(start);
    }
    return picked;
}

/**
 * Up to 10 start times (each with the masters free then), 30 minutes apart within a day, from date_from on. When nothing is free at
 * the asked time (time_from, time_to): the nearest starts of the first day that has any, with nothing_at_asked_time.
 */
export async function findFreeSlots(ctx: EngineContext, input: FindSlotsInput, today: string): Promise<EngineResult> {
    if (input.date_from > input.date_to || daysInclusive(input.date_from, input.date_to) > MAX_SLOT_DAYS) {
        return fail('range_invalid', 'date_from must not be after date_to; at most 14 days.');
    }
    if (input.date_to < today) return fail('range_invalid', `The days are in the past; today is ${today}.`);
    const services = await resolveServices(ctx, input.service_ids, input.branch_id);
    if ('ok' in services) return services;
    if (input.staff_id) {
        const staff = await staffOf(ctx, input.staff_id);
        if (staff === undefined) return fail('staff_failed', 'Masters could not be read right now.');
        if (!staff) return fail('staff_invalid', 'Use a master id from list_branches_and_staff.');
    }
    const now = (ctx.now ?? Date.now)();
    const minStart = now + SLOT_LEAD_MINUTES * 60_000;
    const from = input.date_from < today ? today : input.date_from;
    const days = daysInclusive(from, input.date_to);
    const perDay = days > 1 ? 4 : MAX_SLOTS;
    let picked: Start[] = [];
    let nearest: Start[] = [];
    let more = false;
    let failed = false;
    for (let i = 0; i < days && picked.length < MAX_SLOTS; i += 1) {
        const day = addDays(from, i);
        const list = input.staff_id || !ctx.anyMasterDay ? await daySlots(ctx, services, day, input.staff_id ?? null) : await ctx.anyMasterDay(day);
        if (!list) { failed = true; break; }
        const byStart = new Map<string, Start>();
        const outside = new Map<string, number>();
        for (const slot of list.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))) {
            const start = Date.parse(slot.start_at);
            if (start < minStart) continue;
            const local = localParts(slot.start_at, ctx.tz);
            if (local.date !== day || !inTimeOfDay(local.time, input.time_of_day)) continue;
            const key = isoSeconds(start);
            const entry = byStart.get(key) ?? { start_at: key, end_at: isoSeconds(Date.parse(slot.end_at)), staff: [] };
            if (!entry.staff.includes(slot.staff_id)) entry.staff.push(slot.staff_id);
            byStart.set(key, entry);
            outside.set(key, minutesOutside(local.time, input));
        }
        const farther = (start: Start) => outside.get(start.start_at) ?? 0;
        const fitting = [...byStart.values()].filter((start) => farther(start) === 0);
        const room = Math.min(perDay, MAX_SLOTS - picked.length);
        const found = spreadOut(fitting, room + 1);
        if (found.length > room) more = true;
        picked.push(...found.slice(0, room));
        if (picked.length === 0 && nearest.length === 0) {
            nearest = spreadOut([...byStart.values()].sort((a, b) => farther(a) - farther(b)), NEAREST_SLOTS)
                .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
        }
        if (picked.length >= MAX_SLOTS && i < days - 1) more = true;
    }
    const missed = picked.length === 0 && nearest.length > 0;
    if (missed) picked = nearest;
    if (failed && picked.length === 0) return fail('slots_failed', 'Free time could not be read right now.');
    const staffNames = await namesOf(ctx, 'staff', [...new Set(picked.flatMap((slot) => slot.staff))]);
    const closures = await ctx.closures?.(services.branchId, from) ?? [];
    const closedDays = Array.from({ length: days }, (_, i) => addDays(from, i)).flatMap((day) => {
        const closed = closureOn(closures, day);
        return closed ? [{ date: day, closed_until: closed.until, reason: closed.note }] : [];
    });
    return {
        ok: true,
        value: {
            tz: ctx.tz,
            branch_id: services.branchId,
            duration_min: services.minutes,
            note: 'Business local time. Propose only one of these start_at values with one of its staff ids.',
            slots: picked.map((slot) => {
                const start = localParts(slot.start_at, ctx.tz);
                return {
                    start_at: slot.start_at,
                    date: start.date,
                    weekday: start.weekday,
                    time: `${start.time}–${localParts(slot.end_at, ctx.tz).time}`,
                    staff: slot.staff.slice(0, 5).map((id) => ({ id, name: staffNames.get(id) ?? null })),
                };
            }),
            ...(missed ? { nothing_at_asked_time: true } : more ? { has_more: true } : {}),
            ...(closedDays.length ? { branch_closed_days: closedDays } : {}),
            ...(failed ? { partial: true } : {}),
        },
    };
}

/** The active master of this business, null when not (another business, dismissed), undefined when the read failed. */
async function staffOf(ctx: EngineContext, staffId: string): Promise<{ id: string; full_name: string | null } | null | undefined> {
    const list = await rows<{ id: string; full_name: string | null }>(
        ctx.admin.from('staff').select('id,full_name').eq('biz_id', ctx.bizId).eq('is_active', true).eq('id', staffId), 'staff');
    if (!list) return undefined;
    return list[0] ?? null;
}

// ------------------------------------------------------------------------------------------------ propose_booking

export type ProposeInput = {
    client_kind: 'existing' | 'new'; client: string; service_ids: string[]; staff_id: string; branch_id: string; start_at: string;
};

const CLIENT_REF = /^c_[0-9a-f]{10}$/;
/** Letters (any script), spaces, hyphens and apostrophes: a client value that is a name. */
const LOOKS_LIKE_NAME = /^[\p{L}\p{M}][\p{L}\p{M}\s'’.-]*$/u;

type ClientChoice = { ref: string } | { name: string } | EngineResult;

/**
 * Which client the model meant. A ref found in this question wins whatever client_kind says; a ref-shaped value that
 * this question did not find is unknown_client_ref; any other value that looks like a name (letters and spaces) is the
 * new client's name, also under client_kind "existing" (the model's usual slip). Exported for tests.
 */
export function chooseClient(ctx: Pick<EngineContext, 'clientRefs'>, input: Pick<ProposeInput, 'client_kind' | 'client'>): ClientChoice {
    const value = (input.client ?? '').trim();
    if (!value) {
        return fail('client_invalid', "Fill client: the ref from find_clients (client_kind existing) or the client's name, e.g. 'Aigul Bekova' (client_kind new).");
    }
    if (CLIENT_REF.test(value)) {
        if (ctx.clientRefs.has(value)) return { ref: value };
        return fail('unknown_client_ref', 'Refs are valid only within the question that found them: call find_clients again now.');
    }
    if (LOOKS_LIKE_NAME.test(value)) return { name: value };
    if (input.client_kind === 'existing') {
        return fail('client_invalid', 'For client_kind existing, client is a ref from find_clients; for a client not found use client_kind new with the name.');
    }
    // A new client's name with digits or @ is refused below with its own hint.
    return { name: value };
}

/**
 * Checks everything again (the client ref of this question, services / master / branch of this business, the slot still
 * free by the same slot computation) and stores a draft. Never books: the result tells the model that only the human's
 * «Записать» on the card creates the booking.
 */
export async function proposeBooking(ctx: EngineContext, input: ProposeInput): Promise<EngineResult> {
    if (ctx.drafts.count >= MAX_DRAFTS_PER_QUESTION) {
        return fail('too_many_drafts', `At most ${MAX_DRAFTS_PER_QUESTION} saved drafts per question (refused calls do not count): let the user confirm or cancel these first.`);
    }
    // Taken before any await, so parallel calls of one round cannot pass the bound together; given back on failure.
    ctx.drafts.count += 1;
    const result = await proposeChecked(ctx, input);
    if (!result.ok) ctx.drafts.count -= 1;
    return result;
}

async function proposeChecked(ctx: EngineContext, input: ProposeInput): Promise<EngineResult> {
    const choice = chooseClient(ctx, input);
    if ('ok' in choice) return choice;
    let client: DraftClient;
    let clientDisplay: string | null;
    if ('ref' in choice) {
        const entry = ctx.clientRefs.get(choice.ref);
        if (!entry) return fail('unknown_client_ref', 'Refs are valid only within the question that found them: call find_clients again now.');
        if (entry.accountId) client = { kind: 'account', account_id: entry.accountId };
        else if (entry.phone) client = { kind: 'guest', name: (entry.name?.trim() ?? '').slice(0, 100), phone: entry.phone };
        else return fail('client_invalid', 'This client cannot be booked from here; ask the user to book in the dashboard.');
        clientDisplay = entry.display;
    } else {
        const name = choice.name.replace(/\s+/g, ' ');
        if (name.length < 2 || name.length > 60) return fail('client_invalid', 'client (the name): 2 to 60 letters.');
        if (/[0-9@]/.test(name)) return fail('client_invalid', 'Only the name: the phone is typed by the user on the card, never by you.');
        client = { kind: 'new', name };
        clientDisplay = displayName(name);
    }

    const startMs = Date.parse(input.start_at);
    if (!Number.isFinite(startMs)) return fail('start_invalid', 'Use a start_at value returned by find_free_slots.');
    const services = await resolveServices(ctx, input.service_ids, input.branch_id);
    if ('ok' in services) return services;
    const [staff, branches] = await Promise.all([
        staffOf(ctx, input.staff_id),
        // Every active branch: the card names the branch only when the business has more than one.
        rows<{ id: string; name: string | null }>(
            ctx.admin.from('branches').select('id,name').eq('biz_id', ctx.bizId).eq('is_active', true), 'branches'),
    ]);
    if (staff === undefined || !branches) return fail('read_failed', 'The booking could not be checked right now.');
    if (!staff) return fail('staff_invalid', 'Use a master id from list_branches_and_staff.');
    const branch = branches.find((row) => row.id === input.branch_id);
    if (!branch) return fail('branch_invalid', 'Use a branch id from list_branches_and_staff.');

    // Still free, by the same slot computation as find_free_slots (the booking command checks once more on confirm).
    const day = localParts(isoSeconds(startMs), ctx.tz).date;
    const slots = await daySlots(ctx, services, day, input.staff_id);
    if (!slots) return fail('slots_failed', 'Free time could not be checked right now.');
    const minStart = (ctx.now ?? Date.now)() + SLOT_LEAD_MINUTES * 60_000;
    const slot = slots.find((s) => s.staff_id === input.staff_id && Date.parse(s.start_at) === startMs);
    if (!slot || startMs < minStart) {
        return fail('slot_unavailable', 'This time is not free for this master any more: call find_free_slots again and offer another time.');
    }

    const startAt = isoSeconds(startMs);
    const endAt = isoSeconds(startMs + services.minutes * 60_000);
    const payload: DraftPayload = {
        v: 1,
        branch_id: services.branchId,
        staff_id: input.staff_id,
        start_at: startAt,
        end_at: endAt,
        services: services.rows.map((row) => ({ service_id: row.id, duration_min: row.duration_min })),
        client,
    };
    const summary: DraftSummary = {
        client: { name: clientDisplay, new: client.kind === 'new', ...(client.kind === 'new' ? { full_name: client.name } : {}) },
        services: services.rows.map((row) => ({ name: serviceName(row, ctx.locale), duration_min: row.duration_min })),
        staff_name: staff.full_name?.trim() || null,
        branch_name: branch.name?.trim() || null,
        multi_branch: branches.length > 1,
        start_at: startAt,
        end_at: endAt,
        tz: ctx.tz,
        price_from: services.rows.reduce((sum, row) => sum + Number(row.price_from ?? 0), 0),
        price_to: services.rows.reduce((sum, row) => sum + Number(row.price_to ?? row.price_from ?? 0), 0),
        currency: 'som',
    };
    const { data, error } = await ctx.admin.rpc('assistant_create_booking_draft', {
        p_biz: ctx.bizId, p_actor: ctx.actorId, p_payload: payload, p_summary: summary,
    });
    const created = data as { id?: unknown; expires_at?: unknown } | null;
    if (error || typeof created?.id !== 'string' || typeof created.expires_at !== 'string') {
        if (error) logError('AssistantBooking', 'assistant_create_booking_draft failed', { code: error.code ?? null });
        return fail('draft_failed', 'The draft could not be saved right now.');
    }
    ctx.onDraft({ draft_id: created.id, expires_at: created.expires_at, summary });
    const local = localParts(startAt, ctx.tz);
    return {
        ok: true,
        value: {
            draft_id: created.id,
            status: 'proposed',
            summary: { ...summary, date: local.date, weekday: local.weekday, time: `${local.time}–${localParts(endAt, ctx.tz).time}` },
            note: 'NOT booked. The user sees a card and must press the Book button to book; a new client types the phone on the card. '
                + 'Tell the user to check the card and press the Book button. Never say the booking is made.',
        },
    };
}
