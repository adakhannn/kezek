import {
    SWITCHABLE_SECTIONS, resolveSections, type FeatureBlock, type FeatureSwitchState, type SectionRow, type SectionsSettings,
} from '@shared-client/sections';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import {
    canEditSections, deploymentSections, readFinanceObligations, readFinanceOffPeriods, readFinanceOffSince, readSectionObligations, readSectionRows, sectionObligations, sectionStates,
} from './businessSections';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { serverSectionsRu as M } from '@/app/_components/i18n/dictionaries/serverSections.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { clientAssistantEnabled } from '@/lib/assistant/clientAssistantConfig';
import { readClientAssistantSettings } from '@/lib/assistant/clientAssistantQuotaService';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import type { ChatSettings } from '@/lib/bookingChat/settings';
import { readWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { readDayOffSettingsRow, type DayOffDb } from '@/lib/dayOff/dayOffService';
import { logError } from '@/lib/log';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { returnRemindersEnabled } from '@/lib/returnReminders/returnRemindersConfig';
import { getServiceClient } from '@/lib/supabaseService';
import { readTelegramSettings } from '@/lib/telegramAssistant/settings';
import { readWhatsAppSettings } from '@/lib/whatsappAssistant/settings';

/**
 * HTTP layer of «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md, docs/api/BUSINESS_WORKFLOWS.md):
 *   GET /api/dashboard/sections               the screen: sections, and the features that have their own switch;
 *   PUT /api/dashboard/sections {section,on}  switches a section; both for the owner or a platform admin;
 *   GET /api/me/business-sections             the states for anybody on the team (the app's menus);
 *   GET /api/me/finance-off-periods           the days without amounts inside a report's period.
 * The features are only read here; the screen changes them through their own routes (featureSwitchRequest).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isResponse = (value: unknown): value is NextResponse => value instanceof Response;
const unavailable = () => createErrorResponse('service_unavailable', M['server.sections.unavailable'], undefined, 503);
const ownerOnly = () => createErrorResponse('forbidden', M['server.sections.ownerOnly'], undefined, 403);

type Admin = ReturnType<typeof getServiceClient>;
type Scope = { bizId: string; userId: string; admin: Admin };

async function resolveOwner(req: Request): Promise<Scope | NextResponse> {
    let manager: Awaited<ReturnType<typeof getBizContextForManagers>>;
    try {
        manager = await getBizContextForManagers();
    } catch (error) {
        if (error instanceof BizAccessError) {
            if (error.code === 'NOT_AUTHENTICATED') return createErrorResponse('auth', serverCommonRu['server.common.authRequired'], undefined, 401);
            if (error.code === 'SERVICE_UNAVAILABLE') return accessCheckUnavailableResponse();
            return ownerOnly();
        }
        throw error;
    }
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
    const admin = getServiceClient();
    try {
        if (!await canEditSections(manager)) return ownerOnly();
    } catch {
        return accessCheckUnavailableResponse();
    }
    return { bizId: manager.bizId, userId: manager.userId, admin };
}

const messengerBlock = (settings: ChatSettings): FeatureBlock | undefined =>
    !settings.connected ? 'not_connected' : !settings.in_plan ? 'not_in_plan' : undefined;

/** The features with their own switch, as their own settings show them; one that is unavailable or unreadable is left out. */
async function readFeatures({ admin, bizId, userId }: Scope): Promise<FeatureSwitchState[]> {
    const [business, queue, dayOff, chat, whatsapp, telegram] = await Promise.all([
        admin.from('businesses').select('review_requests_enabled,return_reminders_enabled,weekly_digest_email,weekly_digest_push,ranking_opt_out')
            .eq('id', bizId).maybeSingle(),
        readWalkInQueueSettings(admin, bizId),
        dayOffPicksEnabled() ? readDayOffSettingsRow(admin as unknown as DayOffDb, bizId) : Promise.resolve('error' as const),
        clientAssistantEnabled() ? readClientAssistantSettings(admin, bizId, userId) : Promise.resolve(null),
        readWhatsAppSettings(admin, bizId, userId, '', 'ru'),
        readTelegramSettings(admin, bizId, userId, '', 'ru'),
    ]);
    const features: FeatureSwitchState[] = [];
    if (queue) features.push({ key: 'walk_in_queue', mode: queue.mode });
    else logError('BusinessSections', 'The queue mode could not be read', { bizId });
    if (dayOff !== 'error') features.push({ key: 'days_off', on: dayOff?.enabled === true });
    if (chat?.ok) features.push({ key: 'client_chat', on: chat.data.enabled, ...(chat.data.exhausted_reason === 'not_in_plan' ? { block: 'not_in_plan' as const } : {}) });
    // Not connected by Kelchi yet and off: nothing to switch, so no line (the settings card explains it).
    for (const [key, result] of [['whatsapp_chat', whatsapp], ['telegram_chat', telegram]] as const) {
        if (!result.ok || (!result.data.connected && !result.data.enabled)) continue;
        const block = messengerBlock(result.data);
        features.push({ key, on: result.data.enabled, ...(block ? { block } : {}) });
    }
    if (business.error || !business.data) {
        logError('BusinessSections', 'Feature switches could not be read', { bizId, code: business.error?.code });
        return features;
    }
    const row = business.data;
    features.push({ key: 'review_requests', on: row.review_requests_enabled !== false });
    if (returnRemindersEnabled()) features.push({ key: 'return_reminders', on: row.return_reminders_enabled !== false });
    features.push(
        { key: 'digest_email', on: row.weekly_digest_email !== false },
        { key: 'digest_push', on: row.weekly_digest_push !== false },
        { key: 'rankings', on: row.ranking_opt_out !== true },
    );
    return features;
}

/** Items waiting on the supplies lists: the dialog says they stay. null = unread. */
async function pendingSupplies(admin: Admin, bizId: string): Promise<number | null> {
    const { count, error } = await admin.from('supply_items').select('id', { count: 'exact', head: true }).eq('biz_id', bizId).eq('status', 'pending');
    return error ? null : count ?? 0;
}

async function readSettings(scope: Scope): Promise<NextResponse> {
    const deployment = deploymentSections();
    const [rows, features, pending, obligations, finance] = await Promise.all([
        readSectionRows(scope.admin, scope.bizId),
        readFeatures(scope),
        deployment.supplies ? pendingSupplies(scope.admin, scope.bizId) : Promise.resolve(null),
        readSectionObligations(scope.admin, scope.bizId),
        readFinanceObligations(scope.admin, scope.bizId),
    ]);
    // Menus show everything after a failed read; a settings screen must not show a switch it does not know.
    if (!rows) return unavailable();
    const states = resolveSections({ deployment, rows, obligations: sectionObligations(obligations) });
    const body: SectionsSettings = {
        // A section this deployment does not have is not offered.
        sections: SWITCHABLE_SECTIONS.filter((key) => states[key] !== 'unavailable')
            .map((key) => ({ key, state: states[key] })),
        features,
        supplies_pending: pending,
        obligations,
        finance,
    };
    return createSuccessResponse(undefined, body);
}

/** GET /api/dashboard/sections */
export async function runSectionsReadHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveOwner(req);
    return isResponse(scope) ? scope : readSettings(scope);
}

const changeSchema = z.object({ section: z.enum(SWITCHABLE_SECTIONS), on: z.boolean() }).strict();

/** Switches one section as `actor`; SQL checks the owner or the platform admin again. null = done. */
export async function changeSection(admin: Admin, bizId: string, actor: string, body: unknown): Promise<NextResponse | null> {
    const parsed = changeSchema.safeParse(body);
    if (!parsed.success) return createErrorResponse('validation', M['server.sections.invalid'], undefined, 400);
    const { error } = await admin.rpc('set_business_section', { p_biz: bizId, p_section: parsed.data.section, p_on: parsed.data.on, p_actor: actor });
    if (!error) return null;
    if (String(error.message ?? '').includes('SECTION_FORBIDDEN')) return ownerOnly();
    // «Финансы» stay on while a shift is open or money is owed: the body names what is left to settle.
    if (String(error.message ?? '').includes('SECTION_FINANCE_OPEN')) {
        return createErrorResponse('section_finance_open', M['server.sections.financeOpen'], { section: 'finance', finance: await readFinanceObligations(admin, bizId) }, 409);
    }
    logError('BusinessSections', 'set_business_section failed', { bizId, code: error.code });
    return unavailable();
}

/** PUT /api/dashboard/sections {section, on} → the same body as GET. */
export async function runSectionsWriteHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveOwner(req);
    if (isResponse(scope)) return scope;
    const refused = await changeSection(scope.admin, scope.bizId, scope.userId, await req.json().catch(() => undefined));
    return refused ?? readSettings(scope);
}

/** Twenty years, as in read_finance_off_periods: «за всё время» of a master asks from 2020. */
const MAX_OFF_PERIOD_DAYS = 7305;
const periodSchema = z.object({
    bizId: z.string().regex(UUID).optional(), staffId: z.string().regex(UUID).optional(), branchId: z.string().regex(UUID).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine((value) => (value.bizId || value.staffId) && value.from <= value.to
    && Date.parse(value.to) - Date.parse(value.from) <= MAX_OFF_PERIOD_DAYS * 86_400_000);

/**
 * GET /api/me/finance-off-periods?bizId=|staffId=&from=&to=&branchId= → {off_now, whole, periods}: what every screen with sums
 * asks about its own period, so it can name the days without amounts. The manager or the master himself; 403 for others.
 */
export async function runFinanceOffPeriodsHttp(req: Request): Promise<NextResponse> {
    const query = periodSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!query.success) return createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);
    const supabase = await createRequestSupabaseClient(req);
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return createErrorResponse('auth', serverCommonRu['server.common.authRequired'], undefined, 401);
    const admin = getServiceClient();
    const { staffId, branchId, from, to } = query.data;
    let bizId = query.data.bizId;
    if (!bizId) {
        const { data: staff, error } = await admin.from('staff').select('biz_id').eq('id', staffId!).maybeSingle();
        if (error) return unavailable();
        if (!staff) return createErrorResponse('forbidden', M['server.sections.forbidden'], undefined, 403);
        bizId = staff.biz_id;
    }
    const periods = await readFinanceOffPeriods(admin, { bizId, actorId: auth.user.id, from, to, branchId, staffId });
    if (periods === 'forbidden') return createErrorResponse('forbidden', M['server.sections.forbidden'], undefined, 403);
    return periods ? createSuccessResponse(undefined, periods) : unavailable();
}

/**
 * GET /api/me/business-sections?bizId= | ?staffId= → {biz_id, can_edit, sections, finance_off_since}. Names the business itself and
 * changes nothing, so a menu can ask before the business is made current. Anybody on the team; 403 for others.
 */
export async function runMemberSectionsHttp(req: Request): Promise<NextResponse> {
    const params = new URL(req.url).searchParams;
    const bizId = params.get('bizId');
    const staffId = params.get('staffId');
    if ((!bizId && !staffId) || [bizId, staffId].some((value) => value !== null && !UUID.test(value))) {
        return createErrorResponse('validation', M['server.sections.invalid'], undefined, 400);
    }
    const supabase = await createRequestSupabaseClient(req);
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return createErrorResponse('auth', serverCommonRu['server.common.authRequired'], undefined, 401);
    const admin = getServiceClient();
    const { data, error } = await admin.rpc('business_sections_for_member', {
        p_actor: auth.user.id, ...(bizId ? { p_biz: bizId } : {}), ...(staffId ? { p_staff: staffId } : {}),
    });
    if (error) {
        if (String(error.message ?? '').includes('SECTION_FORBIDDEN')) return createErrorResponse('forbidden', M['server.sections.forbidden'], undefined, 403);
        logError('BusinessSections', 'business_sections_for_member failed', { code: error.code });
        return unavailable();
    }
    const value = data as unknown as { biz_id: string; can_edit: boolean; rows: SectionRow[] };
    const sections = await sectionStates(admin, value.biz_id, value.rows ?? []);
    return createSuccessResponse(undefined, {
        biz_id: value.biz_id, can_edit: value.can_edit === true, sections,
        finance_off_since: sections.finance === 'off' ? await readFinanceOffSince(admin, value.biz_id) : null,
    });
}
