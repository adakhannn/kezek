import type Anthropic from '@anthropic-ai/sdk';
import type { FinanceOffPeriods } from '@shared-client/sections';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import {
    findClients, findFreeSlots, listServices, MAX_SERVICES_PER_BOOKING, proposeBooking,
    type EngineAdmin, type EngineContext, type EngineDb, type EngineResult,
} from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { FEATURE_MIN_PLAN, type PlanAccess } from '@/lib/billing/planAccess';
import { listDashboardBranches } from '@/lib/dashboardBranchesListService';
import { loadDashboardStaffList } from '@/lib/dashboardStaffReadService';
import { logError, logWarn } from '@/lib/log';
import { lockedReportSections, readBusinessReports } from '@/lib/reports/reportsService';
import type { ReportSection, ReportsLocale, ReportsResponse } from '@/lib/reports/reportsTypes';
import { readClosuresAhead } from '@/lib/scheduling/branchClosuresPublic';
import { readFinanceOffPeriods } from '@/lib/sections/businessSections';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The read-only tools of «Помощник» (docs/assistant/ASSISTANT.md §Tools). The business and the user always come from
 * the authenticated context (ToolContext), never from the model: every input schema is closed (additionalProperties
 * false, strict) and validated again here, so a `biz_id` the model makes up is an error, not a scope. Every tool reuses
 * an existing service or a service-role RPC that checks finance_can_manage_business again. Results carry no phones,
 * e-mails, notes or client surnames, and every list is cut to ASSISTANT_LIMITS.maxToolRows.
 */

export type ToolContext = {
    /** Service-role client; every call below is scoped by bizId and checked again in SQL. */
    admin: DbRpcClient & Pick<SupabaseClient, 'from'>;
    /** The caller's own client (RLS), for the services that read as the manager. */
    supabase: SupabaseClient;
    bizId: string;
    userId: string;
    locale: ReportsLocale;
    planAccess: PlanAccess | null;
    /** The business's today, YYYY-MM-DD. */
    today: string;
    /**
     * v2 booking tools (find_clients, list_services, find_free_slots, propose_booking): the per-question state. Without
     * it those tools answer an error (v1 callers, tests).
     */
    booking?: Pick<EngineContext, 'tz' | 'clientRefs' | 'drafts' | 'onDraft' | 'now'>;
};

export type ToolResult = { content: string; isError: boolean };

export const ASSISTANT_TOOL_NAMES = [
    'get_report', 'list_branches_and_staff', 'get_upcoming_load', 'get_lapsed_clients',
    'find_clients', 'list_services', 'find_free_slots', 'propose_booking',
] as const;
export type AssistantToolName = typeof ASSISTANT_TOOL_NAMES[number];

const REPORT_SECTIONS = ['bookings', 'money', 'clients', 'services', 'staff', 'load'] as const;
type RequestedSection = typeof REPORT_SECTIONS[number];

const MAX_REPORT_DAYS = 366;
const ROWS = ASSISTANT_LIMITS.maxToolRows;

type BetaTool = Anthropic.Beta.Messages.BetaTool;

/** Frozen definitions: part of the cached prompt prefix, keep them byte-stable. */
export const ASSISTANT_TOOLS: BetaTool[] = [
    {
        name: 'get_report',
        description: 'Report of the business for a period of business-calendar days (the same numbers as the Reports page of the dashboard). '
            + 'Sections: bookings (counts by status and by day), money (Finance turnover in som, visits, average check), '
            + 'clients (served, new, returning, a few lapsed regulars), services (top by turnover), staff (per master), '
            + 'load (visits by weekday and hour). Sections closed by the tariff come back as {locked:true, required_plan}. '
            + 'Periods longer than 62 days give monthly instead of daily rows.',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                from: { type: 'string', description: 'First day, YYYY-MM-DD, inclusive.' },
                to: { type: 'string', description: 'Last day, YYYY-MM-DD, inclusive; at most 366 days after from.' },
                sections: {
                    type: 'array',
                    items: { type: 'string', enum: [...REPORT_SECTIONS] },
                    description: 'Sections to return; ask only for what the question needs.',
                },
                branch_id: { type: 'string', description: 'Optional: one branch id from list_branches_and_staff.' },
                staff_id: { type: 'string', description: 'Optional: one master id from list_branches_and_staff.' },
            },
            required: ['from', 'to', 'sections'],
        },
    },
    {
        name: 'list_branches_and_staff',
        description: 'Branches and masters of the business with their ids, to filter get_report and get_upcoming_load.',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: { type: 'object', additionalProperties: false, properties: {}, required: [] },
    },
    {
        name: 'get_upcoming_load',
        description: 'Bookings that hold time (pending = awaiting confirmation, confirmed, done) and booked minutes per day and '
            + 'master from today for the next days (1 = today only, at most 14); per day also pending / confirmed / done counts. '
            + 'Cancelled and no-show bookings are left out. Working hours and free windows are not included.',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                days: { type: 'integer', description: 'Number of days from today, 1 to 14.' },
                branch_id: { type: 'string', description: 'Optional: one branch id from list_branches_and_staff.' },
            },
            required: ['days'],
        },
    },
    {
        name: 'get_lapsed_clients',
        description: 'Clients whose last visit was at least min_days_since_last_visit days ago and who have nothing booked ahead, '
            + 'most loyal first: an opaque ref, first name only, visits, last visit date, money spent on visits. No contacts.',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                min_days_since_last_visit: { type: 'integer', description: '30 to 365.' },
                limit: { type: 'integer', description: 'How many clients, 1 to 20.' },
            },
            required: ['min_days_since_last_visit', 'limit'],
        },
    },
    {
        name: 'find_clients',
        description: 'Clients of the business whose name matches the query (name only, never a phone or e-mail), at most 5: '
            + 'an opaque ref, the first name with the surname initial, visits and the last visit date. A ref is valid only '
            + 'within the current question. Several matches: ask the user which one, using names, dates and visit counts.',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: { query: { type: 'string', description: 'Part of the client name, 2 to 60 letters.' } },
            required: ['query'],
        },
    },
    {
        name: 'list_services',
        description: 'Active services of the business: id, name, duration in minutes, price from / to in som, branch_id '
            + '(a service belongs to one branch).',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: { branch_id: { type: 'string', description: 'Optional: one branch id from list_branches_and_staff.' } },
            required: [],
        },
    },
    {
        name: 'find_free_slots',
        description: 'Free start times for one booking (the same computation as the dashboard and the booking page): up to 10, '
            + 'each with the masters free then. Several services are done one after another by one master. Days are business '
            + 'dates, at most 14 days; time_of_day: morning (before 12:00), afternoon (12:00-17:00), evening (from 17:00).',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                service_ids: { type: 'array', items: { type: 'string' }, description: '1 to 5 service ids from list_services, one branch.' },
                staff_id: { type: 'string', description: 'Optional: one master id from list_branches_and_staff.' },
                branch_id: { type: 'string', description: 'Optional: the branch of the services.' },
                date_from: { type: 'string', description: 'First day, YYYY-MM-DD.' },
                date_to: { type: 'string', description: 'Last day, YYYY-MM-DD, at most 14 days in all.' },
                time_of_day: { type: 'string', enum: ['morning', 'afternoon', 'evening'], description: 'Optional part of the day.' },
            },
            required: ['service_ids', 'date_from', 'date_to'],
        },
    },
    {
        name: 'propose_booking',
        description: 'Prepares a booking DRAFT and shows the user a card. It does NOT book: only the user\'s Book button on the '
            + 'card creates the booking. client_kind "existing" with client = the ref from find_clients of this question, or '
            + 'client_kind "new" with client = the name of a client not found (name only; the user types the phone on the card). start_at and staff_id must come from find_free_slots. At most 3 saved '
            + 'drafts per question; a refused call saves nothing and does not count: fix the field the error names and call again.',
        strict: true,
        // Inputs are validated again below (zod), so a truncated streamed input is a tool error, never a call.
        eager_input_streaming: true,
        input_schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                client_kind: { type: 'string', enum: ['existing', 'new'], description: 'existing: a client found by find_clients; new: a client not found.' },
                client: { type: 'string', description: 'existing: the ref (c_...) from find_clients. new: the name the user said (e.g. "Aigul Bekova"), no phone.' },
                service_ids: { type: 'array', items: { type: 'string' }, description: '1 to 5 service ids, one branch.' },
                staff_id: { type: 'string', description: 'The master, from find_free_slots.' },
                branch_id: { type: 'string', description: 'The branch of the services.' },
                start_at: { type: 'string', description: 'A start_at value from find_free_slots.' },
            },
            required: ['client_kind', 'client', 'service_ids', 'staff_id', 'branch_id', 'start_at'],
        },
    },
];

/** The tools offered to a person: propose_booking only to someone who may create bookings in the dashboard. */
export function assistantToolsFor(canBook: boolean): BetaTool[] {
    return canBook ? ASSISTANT_TOOLS : ASSISTANT_TOOLS.filter((tool) => tool.name !== 'propose_booking');
}

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const uuid = z.string().uuid();

const INPUTS = {
    get_report: z.object({
        from: ymd,
        to: ymd,
        sections: z.array(z.enum(REPORT_SECTIONS)).min(1).max(REPORT_SECTIONS.length),
        branch_id: uuid.optional(),
        staff_id: uuid.optional(),
    }).strict(),
    list_branches_and_staff: z.object({}).strict(),
    get_upcoming_load: z.object({ days: z.number().int().min(1).max(14), branch_id: uuid.optional() }).strict(),
    get_lapsed_clients: z.object({
        min_days_since_last_visit: z.number().int().min(30).max(365),
        limit: z.number().int().min(1).max(ROWS),
    }).strict(),
    find_clients: z.object({ query: z.string().max(200) }).strict(),
    list_services: z.object({ branch_id: uuid.optional() }).strict(),
    find_free_slots: z.object({
        service_ids: z.array(uuid).min(1).max(MAX_SERVICES_PER_BOOKING),
        staff_id: uuid.optional(),
        branch_id: uuid.optional(),
        date_from: ymd,
        date_to: ymd,
        time_of_day: z.enum(['morning', 'afternoon', 'evening']).optional(),
    }).strict(),
    propose_booking: z.object({
        client_kind: z.enum(['existing', 'new']),
        // Not a ref pattern here: the engine resolves the value (proposeBooking -> chooseClient), a name in it is not refused.
        client: z.string().max(200),
        service_ids: z.array(uuid).min(1).max(MAX_SERVICES_PER_BOOKING),
        staff_id: uuid,
        branch_id: uuid,
        start_at: z.string().max(40),
    }).strict(),
} as const;

export function isAssistantToolName(name: string): name is AssistantToolName {
    return (ASSISTANT_TOOL_NAMES as readonly string[]).includes(name);
}

const ok = (value: unknown): ToolResult => ({ content: boundedJson(value), isError: false });
const fail = (code: string, hint: string): ToolResult => ({ content: JSON.stringify({ error: code, hint }), isError: true });

/** JSON of a tool result, never longer than ASSISTANT_LIMITS.maxToolResultChars. */
export function boundedJson(value: unknown): string {
    const json = JSON.stringify(value);
    if (json.length <= ASSISTANT_LIMITS.maxToolResultChars) return json;
    return JSON.stringify({ error: 'result_too_large', hint: 'Ask for fewer sections or a shorter period.' });
}

function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

/** Daily rows, or monthly sums when the period is longer than 62 days (keeps the input bounded). */
function byPeriod<T extends { date: string }>(rows: T[], sum: (keyof T)[]): Array<Record<string, unknown>> {
    if (rows.length <= 62) return rows;
    const months = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
        const month = row.date.slice(0, 7);
        const acc = months.get(month) ?? { month, ...Object.fromEntries(sum.map((key) => [key, 0])) };
        for (const key of sum) acc[key as string] = Number(acc[key as string]) + Number(row[key] ?? 0);
        months.set(month, acc);
    }
    return [...months.values()].map((row) => {
        for (const key of sum) row[key as string] = Math.round(Number(row[key as string]) * 100) / 100;
        return row;
    });
}

/**
 * The first word of a client name, or null. A digit or '@' means a phone or an e-mail was typed as the name: never sent.
 * Exported for tests.
 */
export function firstName(name: string | null | undefined): string | null {
    const first = name?.trim().split(/\s+/)[0];
    if (!first || /[0-9@]/.test(first)) return null;
    return first;
}

const SECTION_FEATURE_PLAN: Record<Exclude<RequestedSection, 'bookings'>, string> = {
    money: FEATURE_MIN_PLAN.analytics_full,
    clients: FEATURE_MIN_PLAN.analytics_full,
    services: FEATURE_MIN_PLAN.analytics_full,
    staff: FEATURE_MIN_PLAN.branch_analytics,
    load: FEATURE_MIN_PLAN.branch_analytics,
};

/** The report in a compact, privacy-safe shape for the model. Exported for tests. */
export function compactReport(report: ReportsResponse, requested: RequestedSection[], planLocked: ReportSection[]) {
    const out: Record<string, unknown> = { period: { from: report.period.from, to: report.period.to, today: report.period.today } };
    if (report.filters.branchId || report.filters.staffId) out.filters = report.filters;
    for (const section of requested) {
        if (section !== 'bookings' && planLocked.includes(section)) {
            out[section] = { locked: true, required_plan: SECTION_FEATURE_PLAN[section] };
            continue;
        }
        if (section === 'bookings') {
            const { byDay, ...totals } = report.bookings;
            out.bookings = { ...totals, byPeriod: byPeriod(byDay, ['total', 'done', 'cancelled', 'noShow']) };
        } else if (section === 'money' && report.money) {
            const { byDay, ...totals } = report.money;
            out.money = { ...totals, currency: 'som', byPeriod: byPeriod(byDay, ['turnover', 'visits']) };
        } else if (section === 'clients' && report.clients) {
            const { lapsed, ...totals } = report.clients;
            // The report's keys can hold a guest phone ('p:+996...'): never sent; only the first name.
            out.clients = {
                ...totals,
                lapsedRegulars: lapsed.slice(0, ROWS).map((client) => ({ firstName: firstName(client.name), lastVisit: client.lastVisit, visits: client.visits })),
            };
        } else if (section === 'services' && report.services) {
            out.services = report.services.slice(0, ROWS).map(({ name, visits, turnover }) => ({ name, visits, turnover }));
        } else if (section === 'staff' && report.staff) {
            out.staff = report.staff.slice(0, ROWS);
        } else if (section === 'load' && report.load) {
            out.load = {
                note: 'weekday 1 = Monday; only cells with visits',
                cells: report.load.cells.filter((cell) => cell.visits > 0),
            };
        } else {
            out[section] = null;
        }
    }
    return out;
}

async function getReport(ctx: ToolContext, input: z.infer<typeof INPUTS.get_report>): Promise<ToolResult> {
    if (input.from > input.to || daysBetween(input.from, input.to) > MAX_REPORT_DAYS) {
        return fail('range_invalid', 'from must not be after to; at most 366 days.');
    }
    const planLocked = lockedReportSections(ctx.planAccess);
    if ((input.branch_id || input.staff_id) && planLocked.includes('filters')) {
        return ok({ filters: { locked: true, required_plan: FEATURE_MIN_PLAN.branch_analytics }, hint: 'Ask again without branch_id and staff_id.' });
    }
    const requested = [...new Set(input.sections)];
    // Sections not asked for are not computed: the service treats them like locked ones.
    const skip = (['money', 'clients', 'services', 'staff', 'load'] as const).filter((section) => !requested.includes(section));
    const result = await readBusinessReports(ctx.admin, {
        bizId: ctx.bizId,
        actorId: ctx.userId,
        from: input.from,
        to: input.to,
        branchId: input.branch_id ?? null,
        staffId: input.staff_id ?? null,
        locale: ctx.locale,
        locked: [...new Set<ReportSection>([...planLocked, ...skip])],
    });
    if (!result.ok) {
        if (result.status === 400) return fail('scope_invalid', 'Check the dates and use ids from list_branches_and_staff.');
        if (result.status === 403) return fail('forbidden', 'The user may not read reports.');
        return fail('report_failed', 'The report could not be built right now.');
    }
    const report = compactReport(result.data, requested, planLocked);
    const counted = FINANCE_SECTIONS.filter((section) => requested.includes(section) && !planLocked.includes(section));
    if (counted.length > 0) {
        Object.assign(report, withoutFinance(await readFinanceOffPeriods(ctx.admin, {
            bizId: ctx.bizId, actorId: ctx.userId, from: input.from, to: input.to, branchId: input.branch_id, staffId: input.staff_id,
        }), result.data.money, counted));
    }
    return { content: fitReport(report, requested), isError: false };
}

/** The sections whose numbers come from shifts. */
const FINANCE_SECTIONS = ['money', 'services', 'staff'] as const;

/**
 * What the model is told about the days «Финансы» were off (docs/BUSINESS_SECTIONS.md): such a day has visits without
 * amounts, so its zeros are no result; a period wholly without finance has no such sections at all. Exported for tests.
 */
export function withoutFinance(off: FinanceOffPeriods | 'forbidden' | null, money: ReportsResponse['money'] | undefined, sections: readonly string[]): Record<string, unknown> {
    if (off === null || off === 'forbidden') return { finance_off: { unknown: true, note: 'It could not be checked whether finance was switched off on some days: say that the sums may be incomplete.' } };
    if (off.periods.length === 0) return {};
    const absent = off.whole && (!money || (money.turnover === 0 && money.visits === 0));
    return {
        finance_off: {
            note: 'The owner kept the finance section off on these days: visits took place but no amounts were counted. Name the days; never call their zeros a result or compare them with other days.',
            periods: off.periods.map((period) => ({ from: period.from, to: period.to ?? 'now', visitsWithoutAmounts: period.visits, prepaidPackageVisits: period.package_visits, prepaidPackageSom: period.package_amount })),
        },
        ...(absent ? Object.fromEntries(sections.map((section) => [section, { not_counted: true }])) : {}),
    };
}

/**
 * A report within ASSISTANT_LIMITS.maxToolResultChars: the sections that fit, in the order asked, and {truncated: true}
 * for the rest (the model can ask for them separately or for a shorter period). Exported for tests.
 */
export function fitReport(report: Record<string, unknown>, requested: readonly string[]): string {
    const json = JSON.stringify(report);
    if (json.length <= ASSISTANT_LIMITS.maxToolResultChars) return json;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(report)) if (!requested.includes(key)) out[key] = value;
    const truncated = { truncated: true, hint: 'Too large together: ask for this section alone or for a shorter period.' };
    for (const section of requested) {
        if (!(section in report)) continue;
        out[section] = report[section];
        if (JSON.stringify(out).length > ASSISTANT_LIMITS.maxToolResultChars) out[section] = truncated;
    }
    return boundedJson(out);
}

async function listBranchesAndStaff(ctx: ToolContext): Promise<ToolResult> {
    const [branches, staff] = await Promise.all([
        listDashboardBranches({ supabase: ctx.admin as unknown as SupabaseClient, bizId: ctx.bizId }),
        loadDashboardStaffList({ supabase: ctx.supabase, bizId: ctx.bizId, userId: ctx.userId }),
    ]);
    if (!branches.ok || !staff.ok) return fail('list_failed', 'Branches and masters could not be read right now.');
    // Only ids, names, branch and the active flag: the staff list also holds contacts, which never leave the server.
    const masters = staff.data.rows.map((row) => ({ id: row.id, name: row.full_name, branchId: row.branch_id, active: row.is_active !== false }));
    return ok({
        branches: branches.data.slice(0, 50),
        staff: masters.slice(0, 50),
        ...(masters.length > 50 ? { staffTruncated: masters.length } : {}),
    });
}

type LoadDay = { date: string; bookings: number; bookedMinutes: number; staff: Array<Record<string, unknown>> };

async function getUpcomingLoad(ctx: ToolContext, input: z.infer<typeof INPUTS.get_upcoming_load>): Promise<ToolResult> {
    const { data, error } = await ctx.admin.rpc('assistant_upcoming_load', {
        p_biz: ctx.bizId,
        p_actor: ctx.userId,
        p_days: input.days,
        p_branch_id: nullableArg(input.branch_id ?? null),
    });
    if (error) {
        if ((error.message ?? '').includes('ASSISTANT_ARGUMENT_INVALID')) return fail('scope_invalid', 'Use a branch id from list_branches_and_staff.');
        logError('AssistantTools', 'assistant_upcoming_load failed', error);
        return fail('load_failed', 'The schedule could not be read right now.');
    }
    const load = data as { from: string; to: string; days: LoadDay[] } | null;
    const days = Array.isArray(load?.days) ? load.days : [];
    return ok({
        from: load?.from, to: load?.to,
        note: 'pending, confirmed and done bookings; cancelled and no-show left out; working hours are not included',
        days: days.map((day) => ({ ...day, staff: Array.isArray(day.staff) ? day.staff.slice(0, ROWS) : [] })),
    });
}

async function getLapsedClients(ctx: ToolContext, input: z.infer<typeof INPUTS.get_lapsed_clients>): Promise<ToolResult> {
    const { data, error } = await ctx.admin.rpc('assistant_lapsed_clients', {
        p_biz: ctx.bizId,
        p_actor: ctx.userId,
        p_min_days: input.min_days_since_last_visit,
        p_limit: input.limit,
    });
    if (error) {
        logError('AssistantTools', 'assistant_lapsed_clients failed', error);
        return fail('clients_failed', 'Clients could not be read right now.');
    }
    const result = data as { today?: string; minDays?: number; total?: number; clients?: Array<Record<string, unknown>> } | null;
    // Allow-list the fields again: whatever the SQL returns, only these reach the model.
    const clients = (Array.isArray(result?.clients) ? result.clients : []).slice(0, ROWS).map((client) => ({
        ref: client.ref, firstName: typeof client.firstName === 'string' ? firstName(client.firstName) : null, visits: client.visits, lastVisit: client.lastVisit,
        daysSinceLastVisit: client.daysSinceLastVisit, spent: client.spent,
    }));
    return ok({ today: result?.today, minDays: result?.minDays, total: result?.total ?? clients.length, currency: 'som', clients });
}

/**
 * The v2 booking tools on the engine (assistantBookingEngine). The engine context is built from this request's scope
 * only; the per-question state (client refs, draft count) lives on ctx.booking and is shared by the calls of a question.
 */
async function runBookingTool(ctx: ToolContext, name: 'find_clients' | 'list_services' | 'find_free_slots' | 'propose_booking', input: unknown): Promise<ToolResult> {
    const state = ctx.booking;
    if (!state) return fail('unavailable', 'Booking tools are not available here.');
    const engine: EngineContext = {
        db: ctx.supabase as unknown as EngineDb,
        admin: ctx.admin as unknown as EngineAdmin,
        bizId: ctx.bizId,
        actorId: ctx.userId,
        tz: state.tz,
        locale: ctx.locale,
        clientRefs: state.clientRefs,
        drafts: state.drafts,
        onDraft: state.onDraft,
        now: state.now,
        closures: async (branchId, from) => (await readClosuresAhead(ctx.admin as unknown as DbRpcClient, [branchId], from))[branchId] ?? [],
    };
    let result: EngineResult;
    if (name === 'find_clients') result = await findClients(engine, (input as z.infer<typeof INPUTS.find_clients>).query);
    else if (name === 'list_services') result = await listServices(engine, (input as z.infer<typeof INPUTS.list_services>).branch_id);
    else if (name === 'find_free_slots') result = await findFreeSlots(engine, input as z.infer<typeof INPUTS.find_free_slots>, ctx.today);
    else {
        result = await proposeBooking(engine, input as z.infer<typeof INPUTS.propose_booking>);
    }
    return result.ok ? ok(result.value) : fail(result.error, result.hint);
}

/**
 * With strict tools the model often sends an optional field it means to leave out as "", null (branch_id: "")
 * or the word "null" (visitor_name: "null" made a booking card «Для: null»).
 * Such a field of an optional key is dropped before validation, for every tool; a required key is left for zod to report.
 */
export function withoutEmptyOptionals(schema: z.ZodObject, input: unknown): unknown {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
    const shape = schema.shape as Record<string, z.ZodType>;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const empty = value === null || (typeof value === 'string' && /^\s*(null|undefined)?\s*$/i.test(value));
        if (empty && shape[key] && shape[key].safeParse(undefined).success) continue;
        out[key] = value;
    }
    return out;
}

/** One zod issue as short English for the model: the field and why, never the value it sent. */
function describeIssue(issue: z.core.$ZodIssue): string {
    const field = issue.path.length > 0 ? issue.path.join('.') : 'input';
    switch (issue.code) {
        case 'invalid_type':
            return `${field}: expected ${issue.expected}`;
        case 'too_small':
            return `${field}: too short or too small (minimum ${String(issue.minimum)})`;
        case 'too_big':
            return `${field}: too long or too big (maximum ${String(issue.maximum)})`;
        case 'invalid_format':
            return `${field}: invalid format (${issue.format === 'regex' ? 'not the expected pattern' : issue.format})`;
        case 'unrecognized_keys':
            return `unknown field(s): ${issue.keys.slice(0, 5).join(', ').slice(0, 120)}`;
        case 'invalid_value':
            return `${field}: must be one of ${issue.values.slice(0, 6).map(String).join(', ')}`;
        default:
            return `${field}: invalid value`;
    }
}

/** invalid_input that names the failing fields (at most 3) so the model can correct the call. */
function invalidInput(error: z.ZodError): ToolResult {
    const issues = error.issues.slice(0, 3).map(describeIssue);
    const more = error.issues.length > 3 ? ` (+${error.issues.length - 3} more)` : '';
    return fail('invalid_input', `Fix and call again: ${issues.join('; ')}${more}.`);
}

/** The error code of a refused tool result ("tool_failed" when it cannot be read); null for a successful one. */
export function toolErrorCode(result: ToolResult): string | null {
    if (!result.isError) return null;
    try {
        const code = (JSON.parse(result.content) as { error?: unknown }).error;
        return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : 'tool_failed';
    } catch {
        return 'tool_failed';
    }
}

/** Names of the keys the model filled (not null, not blank): the diagnostics never carry values. */
function presentKeys(input: unknown): string {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return '-';
    const keys = Object.entries(input as Record<string, unknown>)
        .filter(([, value]) => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === ''))
        .map(([key]) => (/^[a-z_]{1,40}$/.test(key) ? key : '?'));
    return keys.length > 0 ? keys.slice(0, 10).join(',') : '-';
}

/**
 * Runs one tool call of the model. Unknown names and inputs that fail the schema are tool errors the model can read;
 * nothing here throws (a thrown error is logged and becomes a tool error). Every refusal leaves one server log line
 * with the tool, the error code and the names of the filled keys (never values): docs/api/BUSINESS_WORKFLOWS.md.
 */
export async function executeAssistantTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolResult> {
    const result = await runAssistantTool(ctx, name, input);
    const code = toolErrorCode(result);
    if (code) {
        const tool = isAssistantToolName(name) ? name : 'unknown';
        logWarn('AssistantTools', `refused ${tool} ${code} fields=${presentKeys(input)}`);
    }
    return result;
}

async function runAssistantTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolResult> {
    if (!isAssistantToolName(name)) return fail('unknown_tool', 'Use one of the listed tools.');
    const schema = INPUTS[name];
    const parsed = schema.safeParse(withoutEmptyOptionals(schema, input ?? {}));
    if (!parsed.success) return invalidInput(parsed.error);
    try {
        switch (name) {
            case 'get_report': return await getReport(ctx, parsed.data as z.infer<typeof INPUTS.get_report>);
            case 'list_branches_and_staff': return await listBranchesAndStaff(ctx);
            case 'get_upcoming_load': return await getUpcomingLoad(ctx, parsed.data as z.infer<typeof INPUTS.get_upcoming_load>);
            case 'get_lapsed_clients': return await getLapsedClients(ctx, parsed.data as z.infer<typeof INPUTS.get_lapsed_clients>);
            case 'find_clients':
            case 'list_services':
            case 'find_free_slots':
            case 'propose_booking':
                return await runBookingTool(ctx, name, parsed.data);
        }
    } catch (error) {
        logError('AssistantTools', `Tool ${name} threw`, error);
        return fail('tool_failed', 'This data could not be read right now.');
    }
}
