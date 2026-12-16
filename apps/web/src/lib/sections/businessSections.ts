import { SWITCHABLE_SECTIONS, resolveSections, type SectionRow, type SectionStates, type SwitchableSection } from '@shared-client/sections';
import type { NextResponse } from 'next/server';
import { cache } from 'react';

import { serverSectionsRu as M } from '@/app/_components/i18n/dictionaries/serverSections.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { assistantEnabled } from '@/lib/assistant/assistantConfig';
import { logWarn } from '@/lib/log';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient, DbRpcClient, DbTableClient } from '@/lib/supabaseTypes';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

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

/** What this deployment has. A section without its own deployment switch is always there. */
export function deploymentSections() {
    return { supplies: suppliesEnabled(), assistant: assistantEnabled() };
}

/** The states the menus and pages draw. Once per server render: the layout and the page ask together. */
export const loadSectionStates = cache(async (bizId: string): Promise<SectionStates> =>
    resolveSections({ deployment: deploymentSections(), rows: await readSectionRows(getServiceClient(), bizId) }));

/** For the business card of the admin panel: each switch with who changed it last and when; null = not read. */
export async function readSectionsForAdmin(admin: Pick<DbClient, 'from' | 'auth'>, bizId: string) {
    const { data, error } = await admin.from('business_sections').select('section,is_on,changed_by,changed_at').eq('biz_id', bizId);
    if (error) return null;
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
            changed: row ? { by: row.changed_by ? names.get(row.changed_by) ?? null : null, at: row.changed_at } : null,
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

const OFF_MESSAGES: Record<SwitchableSection, string> = {
    supplies: M['server.sections.offSupplies'],
    assistant: M['server.sections.offAssistant'],
    reports: M['server.sections.offReports'],
};

/**
 * The 409 `section_off` of a command that creates something while the owner keeps the section off, else null. Not the 403
 * `plan_feature_required`: that one opens the tariff. Reads never ask. If the switch cannot be read the command goes on
 * (logged): a database hiccup must not stop a salon. Body: { ok:false, error:'section_off', message, details:{ section } }.
 */
export async function sectionDenial(admin: DbTableClient, bizId: string, section: SwitchableSection): Promise<NextResponse | null> {
    const rows = await readSectionRows(admin, bizId);
    if (!rows?.some((row) => row.section === section && row.is_on === false)) return null;
    return createErrorResponse('section_off', OFF_MESSAGES[section], { section }, 409);
}
