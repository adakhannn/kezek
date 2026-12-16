import { SUPPLY_SETTABLE_STATUSES, SUPPLY_URGENCIES, type SupplyItem } from '@shared-client/supplies';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { suppliesEnabled } from './suppliesConfig';
import {
    mapBoardResponse,
    mapFinishResult,
    mapHistory,
    mapItemResult,
    mapRoundDetail,
    mapRoundResult,
    mapSetStatusResult,
    mapSettingsResult,
    mapSuggest,
} from './suppliesMappers';
import { callSupply, type SupplyDb } from './suppliesService';

import { serverSuppliesRu } from '@/app/_components/i18n/dictionaries/serverSupplies.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { scheduleSupplyNotifications } from '@/lib/notifications/supplyNotificationOutbox';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { getRouteParam } from '@/lib/routeParams';
import { sectionDenial } from '@/lib/sections/businessSections';
import { localizeApiResponse } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP boundary of supplies («Закупки», supplies CONTRACT §3). Gate: SUPPLIES_ENABLED (503 service_unavailable
 * before auth). Managers: getBizContextForManagers (current business; p_staff null). Masters:
 * getStaffContextForRequest (cookie or Bearer, card from X-Kezek-Staff-Id; p_staff = the card). SQL checks the
 * actor, the branch and the business again. Every answer is { ok, data | error } with Cache-Control: private,
 * no-store; writes use the normal rate limit.
 * While the owner keeps «Закупки» switched off (docs/BUSINESS_SECTIONS.md) adding, editing, planning and starting answer
 * 409 section_off. Reads answer, and marks, stop and finish still work: an app that is offline in the shop must not lose
 * its marks, and a purchase under way can be closed.
 */

const m = serverSuppliesRu;
export const SUPPLIES_CACHE_CONTROL = 'private, no-store';
export const SUPPLIES_RETRY_AFTER_SECONDS = '5';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A real calendar day as YYYY-MM-DD. */
const daySchema = z.string().regex(DATE).refine((value) => {
    const date = new Date(`${value}T12:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const uuid = z.string().regex(UUID).transform((value) => value.toLowerCase());
const urgency = z.enum(SUPPLY_URGENCIES);
// Lengths are checked again in SQL after trimming (name 1..80, qty 1..30, note 1..200); these bound the body.
const name = z.string().min(1).max(200);
const qty = z.string().max(100).nullable();
const note = z.string().max(400).nullable();

const addSchema = z.object({ branchId: uuid, name, qty: qty.optional(), note: note.optional(), urgency: urgency.optional() }).strict();
const editSchema = z.object({ name: name.optional(), qty: qty.optional(), note: note.optional(), urgency: urgency.optional() })
    .strict().refine((body) => Object.keys(body).length > 0);
const statusSchema = z.object({ status: z.enum(SUPPLY_SETTABLE_STATUSES), clientOpId: uuid }).strict();
const alsoSchema = z.object({ urgency: urgency.optional() }).strict();
const roundSchema = z.object({ branchId: uuid, roundId: uuid.optional(), plannedDate: daySchema.nullable().optional(), note: note.optional() })
    .strict().refine((body) => 'plannedDate' in body || 'note' in body);
const roundActionSchema = z.object({ branchId: uuid, roundId: uuid }).strict();
const finishSchema = z.object({
    branchId: uuid,
    roundId: uuid,
    totalAmount: z.number().finite().min(0).max(10_000_000).nullable().optional(),
    nextDate: daySchema.nullable().optional(),
}).strict();
const settingsSchema = z.object({
    staffCanAdd: z.boolean().optional(),
    notifyOut: z.boolean().optional(),
    notifyReminders: z.boolean().optional(),
}).strict().refine((body) => Object.keys(body).length > 0);
const boardQuerySchema = z.object({ branchId: uuid.optional() }).strict();
const historyQuerySchema = z.object({
    branchId: uuid,
    before: z.string().max(40).refine((value) => !Number.isNaN(new Date(value).getTime())).optional(),
}).strict();
const suggestQuerySchema = z.object({ branchId: uuid, q: z.string().max(80).optional() }).strict();

const unavailable = () => featureDisabledResponse(m['server.supplies.unavailable']);
const invalid = () => createErrorResponse('validation', m['server.supplies.invalid'], undefined, 400);
const notFound = () => createErrorResponse('not_found', m['server.supplies.notFound'], undefined, 404);

type RouteContext = unknown;
type Handler = (req: Request, context: RouteContext) => Promise<NextResponse>;

function db(): SupplyDb {
    return getServiceClient() as unknown as SupplyDb;
}

/**
 * A route handler: error handling and localized messages, the normal budget for writes, and
 * Cache-Control: private, no-store on every answer (the rate-limit refusal included).
 */
export function suppliesRoute(scope: string, routeId: string, handler: Handler, options: { write: boolean }) {
    return async (req: Request, context?: RouteContext): Promise<Response> => {
        const run = () => withErrorHandler(scope, () => handler(req, context));
        const response = options.write
            ? await withRateLimit(req, RateLimitConfigs.normal, run, routeId)
            : await localizeApiResponse(await run());
        response.headers.set('Cache-Control', SUPPLIES_CACHE_CONTROL);
        // 503 (supply_busy, or the gate) is worth a retry a little later; 429 already carries its own value.
        if (response.status === 503 && !response.headers.has('Retry-After')) response.headers.set('Retry-After', SUPPLIES_RETRY_AFTER_SECONDS);
        return response;
    };
}

/** A JSON body parsed by `schema`; an empty body counts as {}. */
async function readBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T> | null> {
    let value: unknown = {};
    try {
        const text = await req.text();
        if (text.trim()) value = JSON.parse(text);
    } catch {
        return null;
    }
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : null;
}

function readQuery<T extends z.ZodTypeAny>(req: Request, schema: T): z.infer<T> | null {
    const params: Record<string, string> = {};
    let repeated = false;
    new URL(req.url).searchParams.forEach((value, key) => {
        if (key in params) repeated = true;
        params[key] = value;
    });
    if (repeated) return null;
    const parsed = schema.safeParse(params);
    return parsed.success ? parsed.data : null;
}

async function uuidParam(context: RouteContext, key: string): Promise<string | null> {
    const value = await getRouteParam(context, key);
    return value && UUID.test(value) ? value.toLowerCase() : null;
}

/** Who acts: a manager of the current business (staff null) or a master on their own card. */
type Actor = { userId: string; bizId: string; staffId: string | null };

async function actorOf(req: Request, scope: string, master: boolean): Promise<Actor> {
    if (master) {
        const staff = await getStaffContextForRequest(req, scope);
        return { userId: staff.userId, bizId: staff.bizId, staffId: staff.staffId };
    }
    const manager = await getBizContextForManagers();
    return { userId: manager.userId, bizId: manager.bizId, staffId: null };
}

/** The 409 of a command that adds to the supplies of a business whose owner switched the section off, or null. */
const sectionOff = (bizId: string) => sectionDenial(getServiceClient(), bizId, 'supplies');

/** An item that may have joined or refreshed the items_out batch: send what is due after the response. */
function afterItemWrite(item: SupplyItem): void {
    if (item.urgency === 'out') scheduleSupplyNotifications();
}

// ---------------------------------------------------------------- shared by both roles

/** GET /api/dashboard/supplies?branchId= and GET /api/staff/me/supplies?branchId= */
async function boardHttp(req: Request, scope: string, master: boolean): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const query = readQuery(req, boardQuerySchema);
    if (!query) return invalid();
    const actor = await actorOf(req, scope, master);
    const result = await callSupply(db(), 'supply_board', {
        p_actor: actor.userId, p_biz: actor.bizId, p_branch: query.branchId ?? null, p_staff: actor.staffId,
    }, scope, (value) => mapBoardResponse(value, { masterView: master }));
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST …/items { branchId, name, qty?, note?, urgency? } */
async function addItemHttp(req: Request, scope: string, master: boolean): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const body = await readBody(req, addSchema);
    if (!body) return invalid();
    const actor = await actorOf(req, scope, master);
    const off = await sectionOff(actor.bizId);
    if (off) return off;
    const result = await callSupply(db(), 'supply_add_item', {
        p_actor: actor.userId, p_biz: actor.bizId, p_branch: body.branchId, p_name: body.name,
        p_qty: body.qty ?? null, p_note: body.note ?? null, p_urgency: body.urgency ?? null, p_staff: actor.staffId,
    }, scope, mapItemResult);
    if (!result.ok) return result.response;
    afterItemWrite(result.data);
    return NextResponse.json({ ok: true, data: { item: result.data } }, { status: 201 });
}

/** PATCH …/items/[id] { name?, qty?, note?, urgency? } (a missing key = unchanged, null clears qty/note) */
async function editItemHttp(req: Request, context: RouteContext, scope: string, master: boolean): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const itemId = await uuidParam(context, 'id');
    if (!itemId) return notFound();
    const body = await readBody(req, editSchema);
    if (!body) return invalid();
    const actor = await actorOf(req, scope, master);
    const off = await sectionOff(actor.bizId);
    if (off) return off;
    const result = await callSupply(db(), 'supply_edit_item', {
        p_actor: actor.userId, p_biz: actor.bizId, p_item: itemId, p_name: body.name ?? null,
        p_qty: body.qty ?? null, p_note: body.note ?? null, p_urgency: body.urgency ?? null, p_staff: actor.staffId,
        p_set_qty: 'qty' in body, p_set_note: 'note' in body,
    }, scope, mapItemResult);
    if (!result.ok) return result.response;
    afterItemWrite(result.data);
    return createSuccessResponse({ item: result.data });
}

/** POST …/items/[id]/status { status, clientOpId } (masters: removed / pending on own items) */
async function setStatusHttp(req: Request, context: RouteContext, scope: string, master: boolean): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const itemId = await uuidParam(context, 'id');
    if (!itemId) return notFound();
    const body = await readBody(req, statusSchema);
    if (!body) return invalid();
    const actor = await actorOf(req, scope, master);
    const result = await callSupply(db(), 'supply_set_status', {
        p_actor: actor.userId, p_biz: actor.bizId, p_item: itemId, p_status: body.status,
        p_client_op: body.clientOpId, p_staff: actor.staffId,
    }, scope, mapSetStatusResult);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST …/items/[id]/also { urgency? } («Тоже нужно») */
async function alsoNeedHttp(req: Request, context: RouteContext, scope: string, master: boolean): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const itemId = await uuidParam(context, 'id');
    if (!itemId) return notFound();
    const body = await readBody(req, alsoSchema);
    if (!body) return invalid();
    const actor = await actorOf(req, scope, master);
    const off = await sectionOff(actor.bizId);
    if (off) return off;
    const result = await callSupply(db(), 'supply_also_need', {
        p_actor: actor.userId, p_biz: actor.bizId, p_item: itemId, p_urgency: body.urgency ?? null, p_staff: actor.staffId,
    }, scope, mapItemResult);
    if (!result.ok) return result.response;
    afterItemWrite(result.data);
    return createSuccessResponse({ item: result.data });
}

/** GET …/suggest?branchId=&q= */
async function suggestHttp(req: Request, scope: string, master: boolean): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const query = readQuery(req, suggestQuerySchema);
    if (!query) return invalid();
    const actor = await actorOf(req, scope, master);
    if (!query.q?.trim()) return createSuccessResponse({ names: [] });
    const result = await callSupply(db(), 'supply_suggest', {
        p_actor: actor.userId, p_biz: actor.bizId, p_branch: query.branchId, p_query: query.q, p_staff: actor.staffId,
    }, scope, mapSuggest);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

// ---------------------------------------------------------------- master

export const runStaffSuppliesBoardHttp = (req: Request) => boardHttp(req, 'StaffSupplies', true);
export const runStaffSupplyAddHttp = (req: Request) => addItemHttp(req, 'StaffSupplyAdd', true);
export const runStaffSupplyEditHttp = (req: Request, context: RouteContext) => editItemHttp(req, context, 'StaffSupplyEdit', true);
export const runStaffSupplyStatusHttp = (req: Request, context: RouteContext) => setStatusHttp(req, context, 'StaffSupplyStatus', true);
export const runStaffSupplyAlsoHttp = (req: Request, context: RouteContext) => alsoNeedHttp(req, context, 'StaffSupplyAlso', true);
export const runStaffSupplySuggestHttp = (req: Request) => suggestHttp(req, 'StaffSupplySuggest', true);

// ---------------------------------------------------------------- manager

export const runDashboardSuppliesBoardHttp = (req: Request) => boardHttp(req, 'DashboardSupplies', false);
export const runDashboardSupplyAddHttp = (req: Request) => addItemHttp(req, 'DashboardSupplyAdd', false);
export const runDashboardSupplyEditHttp = (req: Request, context: RouteContext) => editItemHttp(req, context, 'DashboardSupplyEdit', false);
export const runDashboardSupplyStatusHttp = (req: Request, context: RouteContext) => setStatusHttp(req, context, 'DashboardSupplyStatus', false);
export const runDashboardSupplyAlsoHttp = (req: Request, context: RouteContext) => alsoNeedHttp(req, context, 'DashboardSupplyAlso', false);
export const runDashboardSupplySuggestHttp = (req: Request) => suggestHttp(req, 'DashboardSupplySuggest', false);

/** PUT /api/dashboard/supplies/settings { staffCanAdd?, notifyOut?, notifyReminders? } */
export async function runSupplySettingsHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardSupplySettings';
    if (!suppliesEnabled()) return unavailable();
    const body = await readBody(req, settingsSchema);
    if (!body) return invalid();
    const manager = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
    const off = await sectionOff(manager.bizId);
    if (off) return off;
    const result = await callSupply(db(), 'update_supply_settings', {
        p_actor: manager.userId, p_biz: manager.bizId, p_staff_can_add: body.staffCanAdd ?? null,
        p_notify_out: body.notifyOut ?? null, p_notify_reminders: body.notifyReminders ?? null,
    }, scope, mapSettingsResult);
    if (!result.ok) return result.response;
    return createSuccessResponse({ settings: result.data });
}

/**
 * PATCH /api/dashboard/supplies/round { branchId, roundId?, plannedDate?, note? } (a missing key = unchanged, null
 * clears). roundId, the round the user saw: a finished one is 409 supply_round_done.
 */
export async function runSupplyRoundUpdateHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardSupplyRound';
    if (!suppliesEnabled()) return unavailable();
    const body = await readBody(req, roundSchema);
    if (!body) return invalid();
    const manager = await getBizContextForManagers();
    const off = await sectionOff(manager.bizId);
    if (off) return off;
    const result = await callSupply(db(), 'supply_update_round', {
        p_actor: manager.userId, p_biz: manager.bizId, p_branch: body.branchId,
        p_planned_date: body.plannedDate ?? null, p_set_date: 'plannedDate' in body,
        p_note: body.note ?? null, p_set_note: 'note' in body, p_round: body.roundId ?? null,
    }, scope, mapRoundResult);
    if (!result.ok) return result.response;
    return createSuccessResponse({ round: result.data });
}

async function roundCommand(req: Request, scope: string, rpc: 'supply_start' | 'supply_stop'): Promise<NextResponse> {
    if (!suppliesEnabled()) return unavailable();
    const body = await readBody(req, roundActionSchema);
    if (!body) return invalid();
    const manager = await getBizContextForManagers();
    const off = rpc === 'supply_start' ? await sectionOff(manager.bizId) : null;
    if (off) return off;
    const result = await callSupply(db(), rpc, {
        p_actor: manager.userId, p_biz: manager.bizId, p_branch: body.branchId, p_round: body.roundId,
    }, scope, mapRoundResult);
    if (!result.ok) return result.response;
    return createSuccessResponse({ round: result.data });
}

/** POST /api/dashboard/supplies/round/start { branchId, roundId } */
export const runSupplyStartHttp = (req: Request) => roundCommand(req, 'DashboardSupplyStart', 'supply_start');

/** POST /api/dashboard/supplies/round/stop { branchId, roundId } */
export const runSupplyStopHttp = (req: Request) => roundCommand(req, 'DashboardSupplyStop', 'supply_stop');

/** POST /api/dashboard/supplies/round/finish { branchId, roundId, totalAmount?, nextDate? } */
export async function runSupplyFinishHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardSupplyFinish';
    if (!suppliesEnabled()) return unavailable();
    const body = await readBody(req, finishSchema);
    if (!body) return invalid();
    const manager = await getBizContextForManagers();
    const result = await callSupply(db(), 'supply_finish', {
        p_actor: manager.userId, p_biz: manager.bizId, p_branch: body.branchId, p_round: body.roundId,
        p_total_amount: body.totalAmount ?? null, p_next_date: body.nextDate ?? null,
    }, scope, mapFinishResult);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** GET /api/dashboard/supplies/history?branchId=&before= (before = finishedAt of the oldest round shown) */
export async function runSupplyHistoryHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardSupplyHistory';
    if (!suppliesEnabled()) return unavailable();
    const query = readQuery(req, historyQuerySchema);
    if (!query) return invalid();
    const manager = await getBizContextForManagers();
    const result = await callSupply(db(), 'supply_history', {
        p_actor: manager.userId, p_biz: manager.bizId, p_branch: query.branchId,
        p_before: query.before ? new Date(query.before).toISOString() : null, p_limit: 20,
    }, scope, mapHistory);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** GET /api/dashboard/supplies/history/[roundId] */
export async function runSupplyRoundDetailHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    const scope = 'DashboardSupplyRoundDetail';
    if (!suppliesEnabled()) return unavailable();
    const roundId = await uuidParam(context, 'roundId');
    if (!roundId) return notFound();
    const manager = await getBizContextForManagers();
    const result = await callSupply(db(), 'supply_round_detail', {
        p_actor: manager.userId, p_biz: manager.bizId, p_round: roundId,
    }, scope, mapRoundDetail);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}
