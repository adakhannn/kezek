import type Anthropic from '@anthropic-ai/sdk';
import { BOOKING_HORIZON_DAYS } from '@core-domain/booking';
import { BOOKING_MIN_LEAD_MIN } from '@core-domain/schedule';
import { z } from 'zod';

import {
    findFreeSlots, isoSeconds, localParts, MAX_DRAFTS_PER_QUESTION, MAX_SERVICES_PER_BOOKING,
    type DraftEvent, type DraftSummary, type EngineAdmin, type EngineContext, type EngineDb, type EngineResult,
} from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { normalizeClientName } from '@/lib/assistant/assistantDraftService';
import { toolErrorCode, withoutEmptyOptionals } from '@/lib/assistant/assistantTools';
import { CLIENT_ASSISTANT_LIMITS } from '@/lib/assistant/clientAssistantConfig';
import { logError, logWarn } from '@/lib/log';
import type { BranchWeekHours } from '@/lib/publicBranchHours';
import type { PublicBusinessPageData, PublicService } from '@/lib/publicBusinessPageData';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { ClosuresByBranch } from '@/lib/scheduling/branchClosuresPublic';

/**
 * The tools of the client booking chat (docs/assistant/ASSISTANT.md §v3). Everything is public or the client's own:
 *   - the salon (business, branches, services, masters) is the snapshot the salon page itself shows
 *     (readPublicBusinessPage with the anonymous client), resolved from the page slug on the server;
 *   - free time is the public slot RPC (get_free_slots_page_v1 for the master the client chose, get_free_slots_any_master_v1
 *     when they chose nobody) called with the client's session;
 *   - my_bookings reads the client's own bookings with the client's session (RLS) and client_id = the signed-in user;
 *   - propose_booking stores a draft whose client is always the signed-in user.
 * The business and the client never come from the model: every input schema is closed (strict, additionalProperties
 * false) and validated again with zod, and every id is checked against the salon snapshot.
 */

type RpcResult = { data: unknown; error: { message?: string; code?: string } | null };
type Rpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult> };
type ReadQuery = PromiseLike<RpcResult> & {
    eq(column: string, value: unknown): ReadQuery;
    in(column: string, values: unknown[]): ReadQuery;
    gte(column: string, value: unknown): ReadQuery;
    order(column: string, options?: { ascending?: boolean }): ReadQuery;
    limit(count: number): ReadQuery;
};
type Reader = Rpc & { from(table: string): { select(columns: string): ReadQuery } };

export type ClientToolContext = {
    salon: Pick<PublicBusinessPageData, 'biz' | 'branches' | 'services' | 'staff'>;
    branchHours: Record<string, BranchWeekHours>;
    /** The dates the branches are closed for from today on (holidays, repairs). */
    closures?: ClosuresByBranch;
    /** Anonymous client: the public catalogue reads (service_staff, services, staff and branch names). */
    anon: Reader;
    /** The client's own session (RLS): slots as the booking page reads them, and the client's own bookings. */
    db: Reader;
    /** Service client: only client_assistant_create_booking_draft (scoped by business and client in SQL). */
    admin: Rpc;
    /** The signed-in client; null for a visitor without an account (guestHash) and a messenger's sender. */
    userId: string | null;
    /** Hash of the guest token: the draft belongs to it until the visitor signs in. */
    guestHash?: string | null;
    locale: ReportsLocale;
    /** The salon's today, YYYY-MM-DD. */
    today: string;
    tz: string;
    /** Drafts proposed in this message (at most MAX_DRAFTS_PER_QUESTION), shared by parallel calls. */
    drafts: { count: number };
    onDraft: (draft: DraftEvent) => void;
    /** The start times a search found (the site and app chat shows them as buttons); the messengers have their own. */
    onSlots?: (starts: string[]) => void;
    /** The client's own bookings just read: the site and app chat shows a button that opens each. */
    onBookings?: (items: Array<{ id: string; start: string }>) => void;
    now?: () => number;
    /** service_staff of the salon, read once per message. */
    links?: Promise<Array<{ service_id: string; staff_id: string }> | null>;
    /**
     * The booking chats in messengers (src/lib/bookingChat): the client is a messenger's sender, not a session.
     * readBookings replaces the session read of my_bookings (the sender's own bookings, scoped by the caller);
     * bookingLink makes the booking page link absolute or drops it (a guest booking has no page for the client);
     * saveDraft replaces client_assistant_create_booking_draft (whatsapp_assistant_create_draft by the sender's hash).
     */
    messenger?: {
        readBookings: () => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
        bookingLink: (bookingId: string) => string | null;
        saveDraft: (payload: Record<string, unknown>, summary: DraftSummary) => Promise<{ id: string; expires_at: string } | null>;
    };
};

export type ToolResult = { content: string; isError: boolean };

export const CLIENT_TOOL_NAMES = ['get_salon_info', 'list_services', 'list_masters', 'find_free_slots', 'my_bookings', 'propose_booking'] as const;
export type ClientToolName = typeof CLIENT_TOOL_NAMES[number];

type BetaTool = Anthropic.Beta.Messages.BetaTool;

/** Frozen definitions: part of the cached prompt prefix, keep them byte-stable. */
export const CLIENT_ASSISTANT_TOOLS: BetaTool[] = [
    {
        name: 'get_salon_info',
        description: 'The business as its public page shows it: name, description, contacts, branches with addresses, phones and '
            + 'weekly opening hours (weekday 0 = Sunday, local time).',
        strict: true,
        eager_input_streaming: true,
        input_schema: { type: 'object', additionalProperties: false, properties: {}, required: [] },
    },
    {
        name: 'list_services',
        description: 'Services of the business: id, name, duration in minutes, price from / to in som, branch_id (a service belongs '
            + 'to one branch) and the names of the masters who perform it.',
        strict: true,
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: { branch_id: { type: 'string', description: 'Optional: one branch id from get_salon_info.' } },
            required: [],
        },
    },
    {
        name: 'list_masters',
        description: 'Masters of the business: id, name, branch_id, public rating, and the services they perform.',
        strict: true,
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: { branch_id: { type: 'string', description: 'Optional: one branch id from get_salon_info.' } },
            required: [],
        },
    },
    {
        name: 'find_free_slots',
        description: 'Free start times for one visit (the same computation as the booking page): up to 10. Without staff_id each '
            + 'has the master who would take the client; others may be free too, so for a certain master call again with staff_id. '
            + 'Several services are done one after another by one master. Days are local dates, at most 14 days per '
            + 'call and at most 60 days ahead. When the client named a time or a part of the day, pass time_from / time_to: if nothing '
            + 'is free then, the nearest other starts come back with nothing_at_asked_time. has_more: the list is not complete, so never '
            + 'call a time taken because it is not listed: ask for that time.',
        strict: true,
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                service_ids: { type: 'array', items: { type: 'string' }, description: '1 to 5 service ids from list_services, one branch.' },
                staff_id: { type: 'string', description: 'Optional: one master id from list_masters.' },
                branch_id: { type: 'string', description: 'Optional: the branch of the services.' },
                date_from: { type: 'string', description: 'First day, YYYY-MM-DD.' },
                date_to: { type: 'string', description: 'Last day, YYYY-MM-DD, at most 14 days in all.' },
                time_from: { type: 'string', description: 'Optional, HH:MM: the earliest start wanted ("in the evening" = 17:00). For an exact time give it in time_to too.' },
                time_to: { type: 'string', description: 'Optional, HH:MM: only starts before this time ("in the morning" = 12:00).' },
            },
            required: ['service_ids', 'date_from', 'date_to'],
        },
    },
    {
        name: 'my_bookings',
        description: 'The upcoming bookings of the client who is writing, at this business only: date, time, services, master, '
            + 'status (pending = awaiting confirmation, confirmed) and the link of the booking page (cancel or move it there).',
        strict: true,
        eager_input_streaming: true,
        input_schema: { type: 'object', additionalProperties: false, properties: {}, required: [] },
    },
    {
        name: 'propose_booking',
        description: 'Prepares a booking DRAFT for the client who is writing and shows a card. It does NOT book: only the client\'s '
            + 'Book button on the card creates the booking. start_at must come from find_free_slots. staff_id only when the client '
            + 'chose a master: without it the least busy master free at that time is assigned. At most 3 drafts per message.',
        strict: true,
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                service_ids: { type: 'array', items: { type: 'string' }, description: '1 to 5 service ids, one branch.' },
                staff_id: { type: 'string', description: 'Only when the client chose this master: the id from find_free_slots. Omit it otherwise.' },
                branch_id: { type: 'string', description: 'The branch of the services.' },
                start_at: { type: 'string', description: 'A start_at value from find_free_slots.' },
                visitor_name: { type: 'string', description: 'Only when the visit is for another person: that person\'s name as the client gave it (never the master\'s), letters only. Omit it when the client books for themselves.' },
            },
            required: ['service_ids', 'branch_id', 'start_at'],
        },
    },
];

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
/** Also «9:00», «15:00:00» and «24:00»: a refusal would cost the client one more round of the model. */
const hhmm = z.string().regex(/^([01]?\d|2[0-4]):[0-5]\d(:[0-5]\d)?$/);
const uuid = z.string().uuid();
const serviceIds = z.array(uuid).min(1).max(MAX_SERVICES_PER_BOOKING);

const INPUTS = {
    get_salon_info: z.object({}).strict(),
    list_services: z.object({ branch_id: uuid.optional() }).strict(),
    list_masters: z.object({ branch_id: uuid.optional() }).strict(),
    find_free_slots: z.object({
        service_ids: serviceIds,
        staff_id: uuid.optional(),
        branch_id: uuid.optional(),
        date_from: ymd,
        date_to: ymd,
        time_from: hhmm.optional(),
        time_to: hhmm.optional(),
    }).strict(),
    my_bookings: z.object({}).strict(),
    propose_booking: z.object({
        service_ids: serviceIds,
        staff_id: uuid.optional(),
        branch_id: uuid,
        start_at: z.string().max(40),
        visitor_name: z.string().max(200).optional(),
    }).strict(),
} as const;

export function isClientToolName(name: string): name is ClientToolName {
    return (CLIENT_TOOL_NAMES as readonly string[]).includes(name);
}

/** JSON of a tool result, never longer than the owner assistant's per-result bound. */
function boundedJson(value: unknown): string {
    const json = JSON.stringify(value);
    if (json.length <= ASSISTANT_LIMITS.maxToolResultChars) return json;
    return JSON.stringify({ error: 'result_too_large', hint: 'Ask for one branch or fewer days.' });
}
const ok = (value: unknown): ToolResult => ({ content: boundedJson(value), isError: false });
const fail = (code: string, hint: string): ToolResult => ({ content: JSON.stringify({ error: code, hint }), isError: true });

export function localized(service: PublicService, locale: ReportsLocale): string {
    const name = locale === 'ky' ? service.name_ky : locale === 'en' ? service.name_en : null;
    return (name?.trim() || service.name_ru || '').slice(0, 120);
}

const text = (value: string | null | undefined, max = 200) => {
    const clean = (value ?? '').replace(/\s+/g, ' ').trim();
    return clean ? clean.slice(0, max) : null;
};

const ROWS = CLIENT_ASSISTANT_LIMITS.maxListRows;

/** Which master performs which service (the public service_staff rows the booking page reads), once per message. */
export function serviceLinks(ctx: ClientToolContext): Promise<Array<{ service_id: string; staff_id: string }> | null> {
    if (!ctx.links) {
        const staffIds = ctx.salon.staff.map((person) => person.id);
        ctx.links = staffIds.length === 0 ? Promise.resolve([]) : (async () => {
            const { data, error } = await ctx.anon.from('service_staff').select('service_id,staff_id').eq('is_active', true).in('staff_id', staffIds);
            if (error) {
                logError('ClientAssistant', 'service_staff read failed', { code: error.code ?? null });
                return null;
            }
            return Array.isArray(data) ? (data as Array<{ service_id: string; staff_id: string }>) : [];
        })();
    }
    return ctx.links;
}

function getSalonInfo(ctx: ClientToolContext): ToolResult {
    const { biz, branches } = ctx.salon;
    return ok({
        name: text(biz.name, 120),
        description: text(biz.description, 600),
        address: text(biz.address),
        contacts: { phone: text(biz.contact_phone ?? biz.phones?.[0] ?? null, 40), whatsapp: text(biz.contact_whatsapp, 40), website: text(biz.website_url) },
        tz: ctx.tz,
        branches: branches.slice(0, 20).map((branch) => ({
            id: branch.id,
            name: text(branch.name, 120),
            address: text(branch.address),
            ...(branch.inherit_business_contacts === false ? { phone: text(branch.contact_phone, 40), whatsapp: text(branch.contact_whatsapp, 40) } : {}),
            opening_hours: ctx.branchHours[branch.id] ?? null,
            ...(ctx.closures?.[branch.id]?.length
                ? { closed_dates: ctx.closures[branch.id].slice(0, 10).map((item) => ({ from: item.from, to: item.to, reason: text(item.note, 240) })) }
                : {}),
        })),
    });
}

async function listServices(ctx: ClientToolContext, branchId: string | undefined): Promise<ToolResult> {
    if (branchId && !ctx.salon.branches.some((branch) => branch.id === branchId)) return fail('branch_invalid', 'Use a branch id from get_salon_info.');
    const links = await serviceLinks(ctx);
    const names = new Map(ctx.salon.staff.map((person) => [person.id, text(person.full_name, 80)]));
    const list = ctx.salon.services.filter((service) => !branchId || service.branch_id === branchId);
    return ok({
        currency: 'som',
        services: list.slice(0, ROWS).map((service) => ({
            id: service.id,
            name: localized(service, ctx.locale),
            duration_min: service.duration_min,
            price_from: Number(service.price_from ?? 0),
            price_to: Number(service.price_to ?? service.price_from ?? 0),
            branch_id: service.branch_id,
            masters: links === null ? null : links.filter((link) => link.service_id === service.id)
                .map((link) => names.get(link.staff_id)).filter(Boolean).slice(0, 10),
        })),
        ...(list.length > ROWS ? { truncated: list.length } : {}),
    });
}

async function listMasters(ctx: ClientToolContext, branchId: string | undefined): Promise<ToolResult> {
    if (branchId && !ctx.salon.branches.some((branch) => branch.id === branchId)) return fail('branch_invalid', 'Use a branch id from get_salon_info.');
    const links = await serviceLinks(ctx);
    const services = new Map(ctx.salon.services.map((service) => [service.id, localized(service, ctx.locale)]));
    const list = ctx.salon.staff.filter((person) => !branchId || person.branch_id === branchId);
    return ok({
        masters: list.slice(0, ROWS).map((person) => ({
            id: person.id,
            name: text(person.full_name, 80),
            branch_id: person.branch_id,
            rating: person.review_avg ?? null,
            reviews: person.review_count ?? 0,
            services: links === null ? null : links.filter((link) => link.staff_id === person.id)
                .map((link) => services.get(link.service_id)).filter(Boolean).slice(0, 20),
        })),
    });
}

function addDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** Services of this salon's public page (ids the model got from list_services), one branch. */
function publicServices(ctx: ClientToolContext, ids: string[], branchId: string | undefined): PublicService[] | ToolResult {
    if (new Set(ids).size !== ids.length) return fail('services_invalid', 'Each service once.');
    const byId = new Map(ctx.salon.services.map((service) => [service.id, service]));
    const list = ids.map((id) => byId.get(id));
    if (list.some((service) => !service)) return fail('services_invalid', 'Use service ids from list_services.');
    const resolved = list as PublicService[];
    if (new Set(resolved.map((service) => service.branch_id)).size !== 1) return fail('services_invalid', 'All services of one visit must belong to one branch.');
    if (branchId && branchId !== resolved[0].branch_id) return fail('branch_mismatch', 'These services belong to another branch: use their branch_id from list_services.');
    return resolved;
}

const ENGINE_HINTS: Record<string, string> = {
    staff_invalid: 'Use a master id from list_masters.',
    services_invalid: 'Use service ids from list_services, all of one branch.',
};

function engineContext(ctx: ClientToolContext): EngineContext {
    return {
        db: ctx.db as unknown as EngineDb,
        // Public reads only: the anonymous client sees what the salon page shows (RLS), scoped by the salon id below.
        admin: ctx.anon as unknown as EngineAdmin,
        bizId: ctx.salon.biz.id,
        // Only the owner assistant's own proposals use it.
        actorId: ctx.userId ?? '',
        tz: ctx.tz,
        locale: ctx.locale,
        clientRefs: new Map(),
        drafts: ctx.drafts,
        onDraft: ctx.onDraft,
        now: ctx.now,
        closures: async (branchId) => ctx.closures?.[branchId] ?? [],
    };
}

async function findSlots(ctx: ClientToolContext, input: z.infer<typeof INPUTS.find_free_slots>): Promise<ToolResult> {
    const services = publicServices(ctx, input.service_ids, input.branch_id);
    if (!Array.isArray(services)) return services;
    if (input.staff_id && !ctx.salon.staff.some((person) => person.id === input.staff_id)) return fail('staff_invalid', ENGINE_HINTS.staff_invalid);
    const last = addDays(ctx.today, BOOKING_HORIZON_DAYS);
    if (input.date_from > last) return fail('range_invalid', `Bookings are possible up to ${last}.`);
    const engine = { ...engineContext(ctx), anyMasterDay: (day: string) => daySlots(ctx, services, day, null) };
    const result: EngineResult = await findFreeSlots(engine, { ...input, date_to: input.date_to > last ? last : input.date_to }, ctx.today);
    if (!result.ok) return fail(result.error, ENGINE_HINTS[result.error] ?? result.hint);
    // Only masters the salon page shows (masters hidden from online booking are not offered here either).
    const shown = new Set(ctx.salon.staff.map((person) => person.id));
    const value = result.value as { slots?: Array<{ start_at: string; staff: Array<{ id: string }> }>; nothing_at_asked_time?: boolean };
    const slots = (value.slots ?? [])
        .map((slot) => ({ ...slot, staff: slot.staff.filter((person) => shown.has(person.id)) }))
        .filter((slot) => slot.staff.length > 0);
    ctx.onSlots?.([...new Set(slots.map((slot) => slot.start_at))]);
    const missed = value.nothing_at_asked_time ? 'Nothing is free at the asked time: say so and offer these, the nearest ones. ' : '';
    return ok({ ...value, note: `${missed}Business local time. Propose only one of these start_at values; staff_id only when the client chose a master.`, slots });
}

type BookingRow = {
    id: string; start_at: string; end_at: string; status: string;
    service?: { name_ru: string; name_ky: string | null; name_en: string | null } | Array<{ name_ru: string; name_ky: string | null; name_en: string | null }> | null;
    booking_services?: Array<{ order_index: number | null; service?: { name_ru: string; name_ky: string | null; name_en: string | null } | null }> | null;
    staff?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
    branch?: { name: string | null } | Array<{ name: string | null }> | null;
    /** Booked for someone else: client_name is that person. */
    client_name?: string | null;
    for_other?: boolean | null;
};
const single = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null);
const STATUS: Record<string, string> = { hold: 'pending', confirmed: 'confirmed' };
/** The columns my_bookings reads (also by the booking chats in messengers, which scope the rows by the sender's owner). */
export const MY_BOOKINGS_COLUMNS = 'id,start_at,end_at,status,client_name,for_other,service:services(name_ru,name_ky,name_en),booking_services(order_index,service:services(name_ru,name_ky,name_en)),staff:staff(full_name),branch:branches(name)';

/** The client's own upcoming bookings in this salon: the client's session (RLS) and client_id = the signed-in user. */
async function myBookings(ctx: ClientToolContext): Promise<ToolResult> {
    if (!ctx.messenger && !ctx.userId) {
        return fail('not_signed_in', 'The client is not signed in, so their bookings are not known. Say that they are in the My bookings section after signing in.');
    }
    const now = new Date((ctx.now ?? Date.now)()).toISOString();
    const { data, error } = ctx.messenger ? await ctx.messenger.readBookings() : await ctx.db.from('bookings')
        .select(MY_BOOKINGS_COLUMNS)
        .eq('biz_id', ctx.salon.biz.id)
        .eq('client_id', ctx.userId as string)
        .in('status', ['hold', 'confirmed'])
        .gte('start_at', now)
        .order('start_at', { ascending: true })
        .limit(CLIENT_ASSISTANT_LIMITS.maxMyBookings);
    if (error) {
        logError('ClientAssistant', 'my bookings read failed', { code: error.code ?? null });
        return fail('bookings_failed', 'The bookings could not be read right now.');
    }
    const name = (row: { name_ru: string; name_ky: string | null; name_en: string | null }) =>
        ((ctx.locale === 'ky' ? row.name_ky : ctx.locale === 'en' ? row.name_en : null)?.trim() || row.name_ru || '').slice(0, 120);
    const bookings = (Array.isArray(data) ? (data as BookingRow[]) : []).map((row) => {
        const parts = (row.booking_services ?? []).slice().sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
            .map((item) => (item.service ? name(item.service) : null)).filter(Boolean);
        const main = single(row.service);
        const start = localParts(row.start_at, ctx.tz);
        return {
            date: start.date,
            weekday: start.weekday,
            time: `${start.time}–${localParts(row.end_at, ctx.tz).time}`,
            services: parts.length > 0 ? parts : main ? [name(main)] : [],
            master: text(single(row.staff)?.full_name, 80),
            branch: text(single(row.branch)?.name, 120),
            status: STATUS[row.status] ?? row.status,
            ...(row.for_other ? { for_person: text(row.client_name, 60) } : {}),
            link: ctx.messenger ? ctx.messenger.bookingLink(row.id) : `/booking/${row.id}`,
        };
    });
    if (ctx.messenger && bookings.some((booking) => booking.link === null)) {
        return ok({ tz: ctx.tz, bookings, note: 'Only this client\'s bookings at this business. A booking without a link is changed or cancelled by calling the business (phone in get_salon_info).' });
    }
    if (ctx.onBookings && bookings.length > 0) {
        ctx.onBookings((data as BookingRow[]).map((row) => ({ id: row.id, start: row.start_at })));
        return ok({ tz: ctx.tz, bookings, note: 'Only this client\'s bookings at this business. Under your answer the chat shows a button for each that opens its page, where the client can cancel or move it: say to press it, do not write the link.' });
    }
    return ok({ tz: ctx.tz, bookings, note: 'Only this client\'s bookings at this business. Cancel or move a booking on its page (link).' });
}

type Slot = { staff_id: string; branch_id: string; start_at: string; end_at: string };

/**
 * The free slots of one salon day for these services, by the RPCs the booking page uses (client's session): a master's, or
 * without a master every start once, with the master who gets the client.
 */
export async function daySlots(ctx: ClientToolContext, services: PublicService[], day: string, staffId: string | null): Promise<Slot[] | null> {
    const single = services.length === 1;
    const ids = services.map((service) => service.id);
    const where = { p_biz_id: ctx.salon.biz.id, p_branch_id: services[0].branch_id, p_day: day };
    const { data, error } = staffId
        ? await ctx.db.rpc('get_free_slots_page_v1', {
            ...where,
            p_service_id: single ? ids[0] : null,
            p_duration_min: single ? null : services.reduce((sum, service) => sum + service.duration_min, 0),
            p_staff_id: staffId,
            p_cursor: null,
            // A day of one master has at most 96 quarter-hour starts: one page.
            p_limit: 100,
            p_service_ids: single ? null : ids,
        })
        : await ctx.db.rpc('get_free_slots_any_master_v1', { ...where, p_service_ids: ids });
    if (error) {
        logError('ClientAssistant', 'free slots read failed', { code: error.code ?? null, any: !staffId });
        return null;
    }
    const rows = staffId ? (data as { slots?: unknown } | null)?.slots : data;
    return (Array.isArray(rows) ? (rows as Slot[]) : []).filter((slot) => slot && typeof slot.staff_id === 'string'
        && slot.branch_id === services[0].branch_id && Number.isFinite(Date.parse(slot.start_at)));
}

/**
 * Checks everything again (the salon's public services, master and branch, the slot still free by the same slot
 * computation, the lead time and the 60-day horizon of the public flow) and stores a draft for the signed-in client.
 * Never books: only the client's «Записаться» on the card does (clientAssistantDraftService).
 */
export async function proposeClientBooking(ctx: ClientToolContext, input: z.infer<typeof INPUTS.propose_booking>): Promise<ToolResult> {
    if (ctx.drafts.count >= MAX_DRAFTS_PER_QUESTION) {
        return fail('too_many_drafts', `At most ${MAX_DRAFTS_PER_QUESTION} drafts per message: let the client book or change these first.`);
    }
    // Taken before any await, so parallel calls of one round cannot pass the bound together; given back on failure.
    ctx.drafts.count += 1;
    const result = await proposeChecked(ctx, input);
    if (result.isError) ctx.drafts.count -= 1;
    return result;
}

const nameWords = (name: string | null | undefined) => (name ?? '').toLowerCase().replaceAll('\u0451', '\u0435').split(/[\s-]+/).filter(Boolean);

/** The visitor named exactly like the master: the model took one for the other, and the card would read «Для: Нурай» (B-110). */
function isMastersName(visitor: string, master: string | null | undefined): boolean {
    const words = nameWords(master);
    return nameWords(visitor).every((word) => words.includes(word));
}

async function proposeChecked(ctx: ClientToolContext, input: z.infer<typeof INPUTS.propose_booking>): Promise<ToolResult> {
    const services = publicServices(ctx, input.service_ids, input.branch_id);
    if (!Array.isArray(services)) return services;
    const branch = ctx.salon.branches.find((item) => item.id === input.branch_id);
    if (!branch) return fail('branch_invalid', 'Use a branch id from get_salon_info.');
    if (input.staff_id && !ctx.salon.staff.some((person) => person.id === input.staff_id)) return fail('staff_invalid', ENGINE_HINTS.staff_invalid);
    const visitor = input.visitor_name?.trim() ? normalizeClientName(input.visitor_name) : undefined;
    if (visitor === null) return fail('visitor_name_invalid', 'The name of the person may have letters, spaces, a hyphen or an apostrophe only, at most 60: ask the client for the name.');
    const startMs = Date.parse(input.start_at);
    if (!Number.isFinite(startMs)) return fail('start_invalid', 'Use a start_at value returned by find_free_slots.');
    const now = (ctx.now ?? Date.now)();
    const day = localParts(isoSeconds(startMs), ctx.tz).date;
    if (startMs < now + BOOKING_MIN_LEAD_MIN * 60_000 || day > addDays(ctx.today, BOOKING_HORIZON_DAYS)) {
        return fail('slot_unavailable', 'This time cannot be booked: call find_free_slots again and offer another time.');
    }
    const slots = await daySlots(ctx, services, day, input.staff_id ?? null);
    if (!slots) return fail('slots_failed', 'Free time could not be checked right now.');
    const slot = slots.find((s) => Date.parse(s.start_at) === startMs && (!input.staff_id || s.staff_id === input.staff_id));
    const staff = slot ? ctx.salon.staff.find((person) => person.id === slot.staff_id) : undefined;
    if (!slot || !staff) {
        return fail('slot_unavailable', 'This time is not free any more: call find_free_slots again and offer another time.');
    }
    if (visitor && isMastersName(visitor, staff.full_name)) {
        return fail('visitor_is_master', 'That is the name of the master. Omit visitor_name when the client books for themselves; '
            + 'if the person who comes really has the same name, ask for their surname and pass both.');
    }

    const minutes = services.reduce((sum, service) => sum + service.duration_min, 0);
    const startAt = isoSeconds(startMs);
    const endAt = isoSeconds(startMs + minutes * 60_000);
    const payload = {
        v: 1,
        kind: 'client',
        branch_id: branch.id,
        staff_id: staff.id,
        // Nobody was chosen: the booking command may give the client to another free master (20261231730000).
        ...(input.staff_id ? {} : { any_staff: true }),
        start_at: startAt,
        end_at: endAt,
        services: services.map((service) => ({ service_id: service.id, duration_min: service.duration_min })),
        ...(visitor ? { visitor_name: visitor } : {}),
    };
    const summary: DraftSummary = {
        client: { name: null, new: false },
        ...(visitor ? { visitor_name: visitor } : {}),
        services: services.map((service) => ({ name: localized(service, ctx.locale), duration_min: service.duration_min })),
        staff_name: text(staff.full_name, 80),
        branch_name: text(branch.name, 120),
        multi_branch: ctx.salon.branches.length > 1,
        start_at: startAt,
        end_at: endAt,
        tz: ctx.tz,
        price_from: services.reduce((sum, service) => sum + Number(service.price_from ?? 0), 0),
        price_to: services.reduce((sum, service) => sum + Number(service.price_to ?? service.price_from ?? 0), 0),
        currency: 'som',
    };
    let created: { id?: unknown; expires_at?: unknown } | null;
    if (ctx.messenger) {
        created = await ctx.messenger.saveDraft(payload, summary);
    } else {
        const { data, error } = ctx.userId
            ? await ctx.admin.rpc('client_assistant_create_booking_draft', { p_biz: ctx.salon.biz.id, p_client: ctx.userId, p_payload: payload, p_summary: summary })
            : await ctx.admin.rpc('client_assistant_create_guest_draft', { p_biz: ctx.salon.biz.id, p_guest_hash: ctx.guestHash, p_payload: payload, p_summary: summary });
        if (error) logError('ClientAssistant', 'The booking draft could not be saved', { code: error.code ?? null });
        created = error ? null : data as { id?: unknown; expires_at?: unknown } | null;
    }
    if (typeof created?.id !== 'string' || typeof created.expires_at !== 'string') {
        return fail('draft_failed', 'The draft could not be saved right now.');
    }
    ctx.onDraft({ draft_id: created.id, expires_at: created.expires_at, summary });
    const local = localParts(startAt, ctx.tz);
    return ok({
        draft_id: created.id,
        status: 'proposed',
        summary: { ...summary, date: local.date, weekday: local.weekday, time: `${local.time}–${localParts(endAt, ctx.tz).time}` },
        note: 'NOT booked. The client sees a card and must press the Book button to book. Tell the client to check the card '
            + 'and press the Book button. Never say the booking is made.',
    });
}

/** Names of the keys the model filled (not null, not blank): the diagnostics never carry values. */
function filledKeys(input: unknown): string {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return '-';
    const keys = Object.entries(input as Record<string, unknown>)
        .filter(([, value]) => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === ''))
        .map(([key]) => (/^[a-z_]{1,40}$/.test(key) ? key : '?'));
    return keys.length > 0 ? keys.slice(0, 10).join(',') : '-';
}

/**
 * Runs one tool call of the model. Unknown names and invalid inputs are tool errors; nothing here throws. Every refusal
 * leaves one server log line with the tool, the error code and the names of the filled keys (never values), as the
 * owner assistant's tools do.
 */
export async function executeClientTool(ctx: ClientToolContext, name: string, input: unknown): Promise<ToolResult> {
    const result = await runClientTool(ctx, name, input);
    const code = toolErrorCode(result);
    if (code) logWarn('ClientAssistantTools', `refused ${isClientToolName(name) ? name : 'unknown'} ${code} fields=${filledKeys(input)}`);
    return result;
}

async function runClientTool(ctx: ClientToolContext, name: string, input: unknown): Promise<ToolResult> {
    if (!isClientToolName(name)) return fail('unknown_tool', 'Use one of the listed tools.');
    // An optional field sent as "" / null means left out (strict tools); a refusal names the fields, never their values.
    const parsed = INPUTS[name].safeParse(withoutEmptyOptionals(INPUTS[name], input ?? {}));
    if (!parsed.success) {
        const fields = [...new Set(parsed.error.issues.map((issue) => (issue.path.length > 0 ? issue.path.join('.') : issue.code === 'unrecognized_keys' ? 'unknown fields' : 'input')))];
        return fail('invalid_input', `Fix and call again: ${fields.slice(0, 3).join(', ').slice(0, 160)}.`);
    }
    try {
        switch (name) {
            case 'get_salon_info': return getSalonInfo(ctx);
            case 'list_services': return await listServices(ctx, (parsed.data as z.infer<typeof INPUTS.list_services>).branch_id);
            case 'list_masters': return await listMasters(ctx, (parsed.data as z.infer<typeof INPUTS.list_masters>).branch_id);
            case 'find_free_slots': return await findSlots(ctx, parsed.data as z.infer<typeof INPUTS.find_free_slots>);
            case 'my_bookings': return await myBookings(ctx);
            case 'propose_booking': return await proposeClientBooking(ctx, parsed.data as z.infer<typeof INPUTS.propose_booking>);
        }
    } catch (error) {
        logError('ClientAssistant', `Tool ${name} threw`, { name: error instanceof Error ? error.name : typeof error });
        return fail('tool_failed', 'This data could not be read right now.');
    }
}
