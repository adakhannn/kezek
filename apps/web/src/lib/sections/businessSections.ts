import {
    SWITCHABLE_SECTIONS, parseFinanceObligations, parseFinanceOffPeriods, parseSectionObligations, resolveSections,
    type BusinessSection, type FinanceObligations, type FinanceOffPeriods, type SectionObligations, type SectionRow, type SectionStates, type SwitchableSection,
} from '@shared-client/sections';
import type { NextResponse } from 'next/server';
import { cache } from 'react';

import { SECTION_OFF_MESSAGES } from './sectionOff';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import { cabinetAssistantEnabled } from '@/lib/assistant/assistantConfig';
import { logError, logWarn } from '@/lib/log';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient, DbQueryClient, DbRpcClient, DbTableClient } from '@/lib/supabaseTypes';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';
import { dayBoundsInTz, getBusinessTimezone, toDateString } from '@/lib/time';

/**
 * Sections the owner switched off (docs/BUSINESS_SECTIONS.md): the read behind every menu and page, and the one refusal
 * of every command that creates something in a hidden section. The rules themselves are in @shared-client/sections.
 */

/** 42P01 / PGRST205: the database does not have business_sections yet (the code went out before the migration). */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

/** The saved switches, or null when they could not be read: then everything counts as on (logged; never throws). */
export async function readSectionRows(admin: DbTableClient, bizId: string): Promise<SectionRow[] | null> {
    try {
        const { data, error } = await admin.from('business_sections').select('section,is_on').eq('biz_id', bizId);
        if (!error) return (data ?? []) as SectionRow[];
        if (!MISSING_TABLE.has(error.code ?? '')) logWarn('BusinessSections', 'Sections could not be read; all shown', { bizId, code: error.code });
    } catch (error) {
        logWarn('BusinessSections', 'Sections could not be read; all shown', { bizId, error });
    }
    return null;
}

/** Whether the owner switched the section off; unread rows count as on. */
export const sectionOff = (rows: readonly SectionRow[] | null, section: BusinessSection): boolean =>
    rows?.some((row) => row.section === section && row.is_on === false) === true;

/** What this deployment has. A section without its own deployment switch is always there. */
export function deploymentSections() {
    return { supplies: suppliesEnabled(), assistant: cabinetAssistantEnabled() };
}

/** What clients hold now: the numbers of the dialog and the «closing» state. null = not read (logged; never throws). */
export async function readSectionObligations(admin: DbRpcClient, bizId: string): Promise<SectionObligations | null> {
    try {
        const { data, error } = await admin.rpc('business_section_obligations', { p_biz: bizId });
        const value = error ? null : parseSectionObligations(data);
        if (value) return value;
        logWarn('BusinessSections', 'What clients hold could not be read', { bizId, code: error?.code });
    } catch (error) {
        logWarn('BusinessSections', 'What clients hold could not be read', { bizId, error });
    }
    return null;
}

/** «Пакеты визитов» off with sold packages left is «closing»: still shown, to serve them. Unread counts as left. */
export function sectionObligations(obligations: SectionObligations | null) {
    return { visit_packages: obligations === null || obligations.packages > 0 };
}

/** The states of a business from its saved switches. What clients hold is asked only while packages are off. */
export async function sectionStates(admin: DbRpcClient, bizId: string, rows: SectionRow[] | null): Promise<SectionStates> {
    const packagesOff = sectionOff(rows, 'visit_packages');
    return resolveSections({
        deployment: deploymentSections(), rows,
        obligations: packagesOff ? sectionObligations(await readSectionObligations(admin, bizId)) : undefined,
    });
}

/** The states the menus and pages draw. Once per server render: the layout and the page ask together. */
export const loadSectionStates = cache(async (bizId: string): Promise<SectionStates> => {
    const admin: DbQueryClient = getServiceClient();
    return sectionStates(admin, bizId, await readSectionRows(admin, bizId));
});

/** PGRST202 / 42883: the database does not have the function yet (the code went out before the migration). */
const MISSING_FUNCTION = new Set(['PGRST202', '42883']);

/** What stops the owner from switching «Финансы» off, with names and sums. null = not read (logged; never throws). */
export async function readFinanceObligations(admin: DbRpcClient, bizId: string): Promise<FinanceObligations | null> {
    try {
        const { data, error } = await admin.rpc('business_finance_obligations', { p_biz: bizId });
        const value = error ? null : parseFinanceObligations(data);
        if (value) return value;
        logWarn('BusinessSections', 'What finance still owes could not be read', { bizId, code: error?.code });
    } catch (error) {
        logWarn('BusinessSections', 'What finance still owes could not be read', { bizId, error });
    }
    return null;
}

/**
 * The beginning (an instant) of the business day on which «Финансы» were switched off: a master marks his visits from it on,
 * earlier ones are for a manager (mark_booking_attendance_command asks the same). null = on, or not read (logged; never throws).
 */
export async function readFinanceOffSince(admin: DbTableClient, bizId: string): Promise<string | null> {
    try {
        const [period, business] = await Promise.all([
            admin.from('business_finance_off_periods').select('off_from').eq('biz_id', bizId).is('off_to', null).maybeSingle(),
            admin.from('businesses').select('tz').eq('id', bizId).maybeSingle(),
        ]);
        const error = period.error ?? business.error;
        if (!error) {
            const tz = getBusinessTimezone(business.data?.tz);
            return period.data ? dayBoundsInTz(toDateString(new Date(period.data.off_from), tz), tz).start.toISOString() : null;
        }
        logWarn('BusinessSections', 'The day finance was switched off could not be read', { bizId, code: error.code });
    } catch (error) {
        logWarn('BusinessSections', 'The day finance was switched off could not be read', { bizId, error });
    }
    return null;
}

const NEVER_OFF: FinanceOffPeriods = { off_now: false, whole: false, periods: [] };

/**
 * The days of [from, to] on which «Финансы» were off, with the visits that have no amount. The database lets a manager ask
 * about the business and a master about himself. 'forbidden' for others, null = not read (logged; never throws).
 */
export async function readFinanceOffPeriods(admin: DbRpcClient, scope: {
    bizId: string; actorId: string; from: string; to: string; branchId?: string | null; staffId?: string | null;
}): Promise<FinanceOffPeriods | 'forbidden' | null> {
    try {
        const { data, error } = await admin.rpc('read_finance_off_periods', {
            p_biz: scope.bizId, p_actor: scope.actorId, p_from: scope.from, p_to: scope.to,
            ...(scope.branchId ? { p_branch: scope.branchId } : {}), ...(scope.staffId ? { p_staff: scope.staffId } : {}),
        });
        if (!error) return parseFinanceOffPeriods(data);
        if (MISSING_FUNCTION.has(error.code ?? '')) return NEVER_OFF;
        if (error.code === '42501') return 'forbidden';
        logWarn('BusinessSections', 'The periods without finance could not be read', { bizId: scope.bizId, code: error.code });
    } catch (error) {
        logWarn('BusinessSections', 'The periods without finance could not be read', { bizId: scope.bizId, error });
    }
    return null;
}

/**
 * A business just created starts without «Закупки» and «Пакеты визитов» (docs/BUSINESS_SECTIONS.md). Called by both
 * commands that create one. Never stops them: the worst result is two sections the owner can switch off himself.
 */
export async function initBusinessSections(admin: DbRpcClient, bizId: string): Promise<void> {
    try {
        const { error } = await admin.rpc('init_business_sections', { p_biz: bizId });
        if (!error) return;
        if (MISSING_FUNCTION.has(error.code ?? '')) {
            logWarn('BusinessSections', 'A new business starts with every section: init_business_sections is missing', { bizId });
            return;
        }
        logError('BusinessSections', 'A new business starts with every section: init_business_sections failed', { bizId, error });
    } catch (error) {
        logError('BusinessSections', 'A new business starts with every section: init_business_sections failed', { bizId, error });
    }
}

/** For the business card of the admin panel: each switch with who changed it last and when; null = not read. */
export async function readSectionsForAdmin(admin: Pick<DbClient, 'from' | 'auth'>, bizId: string) {
    const [{ data, error }, { data: business }] = await Promise.all([
        admin.from('business_sections').select('section,is_on,changed_by,changed_at').eq('biz_id', bizId),
        admin.from('businesses').select('created_at').eq('id', bizId).maybeSingle(),
    ]);
    if (error) return null;
    const createdAt = business?.created_at ? Date.parse(business.created_at) : NaN;
    const nearCreation = (changedAt: string) => Math.abs(Date.parse(changedAt) - createdAt) < 60_000;
    const ids = [...new Set((data ?? []).map((row) => row.changed_by).filter((id): id is string => Boolean(id)))];
    const names = new Map(await Promise.all(ids.map(async (id) => {
        const { data: found } = await admin.auth.admin.getUserById(id);
        const name = (found?.user?.user_metadata as { full_name?: string } | undefined)?.full_name?.trim();
        return [id, name || found?.user?.email || found?.user?.phone || null] as const;
    })));
    return SWITCHABLE_SECTIONS.map((section) => {
        const row = data?.find((item) => item.section === section);
        return {
            section,
            isOn: row?.is_on !== false,
            // init_business_sections names nobody; by: null otherwise is a deleted person.
            changed: row ? { by: row.changed_by ? names.get(row.changed_by) ?? null : null, at: row.changed_at, atCreation: !row.changed_by && !row.is_on && nearCreation(row.changed_at) } : null,
        };
    });
}

/** Only the owner switches sections, and a platform admin for support; set_business_section checks it again. */
export async function canEditSections(manager: { supabase: DbRpcClient; userId: string; bizId: string }): Promise<boolean> {
    const [{ data: isSuper }, owner] = await Promise.all([
        manager.supabase.rpc('is_super_admin'),
        isBusinessOwner({ admin: getServiceClient(), userId: manager.userId, bizId: manager.bizId }),
    ]);
    return isSuper === true || owner;
}

/**
 * The 409 `section_off` of a command that creates something while the owner keeps the section off, else null. Not the 403
 * `plan_feature_required`: that one opens the tariff. Reads never ask. If the switch cannot be read the command goes on
 * (logged): a database hiccup must not stop a salon. Body: { ok:false, error:'section_off', message, details:{ section } }.
 */
export async function sectionDenial(admin: DbTableClient, bizId: string, section: SwitchableSection): Promise<NextResponse | null> {
    const rows = await readSectionRows(admin, bizId);
    if (!sectionOff(rows, section)) return null;
    return createErrorResponse('section_off', SECTION_OFF_MESSAGES[section], { section }, 409);
}
