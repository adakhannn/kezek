import { pickStaffCard } from '@core-domain/staff';
import { isUuid } from '@shared-client/validation';
import { cookies, headers } from 'next/headers';

import { BizAccessError, StaffSelectionRequiredError, type StaffOption } from './authDiagnostics';
import { getUserAndReadAhead } from './callerAhead';
import { logWarn } from './log';
import { resolveRequestAuthContext } from './requestAuthContext';
import { STAFF_SELECTION_COOKIE, STAFF_SELECTION_HEADER } from './staffSelection';
import { createSupabaseServerClient } from './supabaseHelpers';

export { StaffSelectionRequiredError } from './authDiagnostics';
export type { StaffOption } from './authDiagnostics';
export { STAFF_SELECTION_COOKIE, STAFF_SELECTION_HEADER } from './staffSelection';

type StaffRecord = {
    id: string;
    biz_id: string;
    branch_id: string | null;
    full_name?: string | null;
    is_active?: boolean;
    created_at?: string | null;
};

export type StaffContext = {
    supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
    userId: string;
    staffId: string;
    bizId: string;
    branchId: string | null;
    /** Every active card of the caller (one per business), oldest first. */
    staffOptions: StaffOption[];
};

type StaffCardsRead = { data: unknown[] | null; error: { message: string } | null };

async function readActiveStaffCards(supabase: Pick<StaffContext['supabase'], 'from'>, userId: string): Promise<StaffCardsRead> {
    const { data, error } = await supabase
        .from('staff')
        .select('id, biz_id, branch_id, full_name, is_active, created_at')
        .eq('user_id', userId)
        .eq('is_active', true)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
    return { data, error };
}

/**
 * Active staff cards of a user. A person can be an active master in several businesses (one card
 * per business), so this is a list: a single-row lookup failed for them (ARCH-02).
 */
export async function listActiveStaffRecords(
    supabase: Pick<StaffContext['supabase'], 'from'>,
    userId: string,
): Promise<StaffRecord[]> {
    return staffRecords(await readActiveStaffCards(supabase, userId));
}

function staffRecords({ data, error }: StaffCardsRead): StaffRecord[] {
    if (error) {
        logWarn('AuthBiz', 'Failed to list active staff cards', { message: error.message });
        throw new Error('STAFF_LOOKUP_FAILED');
    }
    return (data ?? []) as StaffRecord[];
}

/**
 * Which card the request acts as: an explicit card (request header, or a route that names the card)
 * must be one of the caller's active cards and is never replaced; then the only card; then the
 * remembered card; otherwise the caller has to choose (StaffSelectionRequiredError).
 */
function chooseStaffRecord(
    records: StaffRecord[],
    rawExplicit: string | null | undefined,
    rawRemembered: string | null | undefined,
): { record: StaffRecord; options: StaffOption[] } {
    const explicit = rawExplicit?.trim() || null;
    if (explicit && !isUuid(explicit)) throw new BizAccessError('NO_STAFF_ACCESS');
    const remembered = rawRemembered?.trim() || null;

    const pick = pickStaffCard(records, {
        explicitStaffId: explicit,
        preferredStaffId: remembered && isUuid(remembered) ? remembered : null,
    });
    const options = pick.options.map((row) => ({
        staffId: row.id,
        bizId: String(row.biz_id),
        branchId: row.branch_id ?? null,
    }));

    if (pick.status === 'none') throw new BizAccessError('NO_STAFF_RECORD');
    if (pick.status === 'forbidden') throw new BizAccessError('NO_STAFF_ACCESS');
    if (pick.status === 'selection_required') throw new StaffSelectionRequiredError(options);
    return { record: pick.record, options };
}

async function readRequestStaffSelection(): Promise<{ header: string | null; cookie: string | null }> {
    try {
        const [headerStore, cookieStore] = await Promise.all([headers(), cookies()]);
        return {
            header: headerStore.get(STAFF_SELECTION_HEADER),
            cookie: cookieStore.get(STAFF_SELECTION_COOKIE)?.value ?? null,
        };
    } catch {
        // Outside a request scope (scripts, tests): nothing was chosen.
        return { header: null, cookie: null };
    }
}

/**
 * Builds the context from the caller's active cards. It only reads: the 'staff' role in user_roles
 * follows the card in the database (trigger staff_ensure_staff_role, ARCH-10), so a GET no longer
 * writes roles.
 */
async function buildStaffContext(params: {
    supabase: StaffContext['supabase'];
    userId: string;
    /** The cards of `userId` when they were read together with the check of who this is. */
    cards: StaffCardsRead | null;
    explicitStaffId: string | null | undefined;
    rememberedStaffId: string | null | undefined;
}): Promise<StaffContext> {
    const { supabase, userId } = params;
    const records = staffRecords(params.cards ?? await readActiveStaffCards(supabase, userId));
    const { record, options } = chooseStaffRecord(records, params.explicitStaffId, params.rememberedStaffId);
    const bizId = String(record.biz_id);

    return {
        supabase,
        userId,
        staffId: record.id,
        bizId,
        branchId: record.branch_id ?? null,
        staffOptions: options,
    };
}

/**
 * Staff context of a cabinet page (cookie session): the card from the request header, else the
 * remembered card (cookie), else the only card.
 */
export async function resolveStaffContext(): Promise<StaffContext> {
    const supabase = await createSupabaseServerClient();

    const {
        data: userData,
        error: userError,
        ahead,
    } = await getUserAndReadAhead(supabase, (userId) => readActiveStaffCards(supabase, userId));

    if (userError || !userData?.user) {
        throw new BizAccessError('NOT_AUTHENTICATED', 'UNAUTHORIZED');
    }

    const selection = await readRequestStaffSelection();
    return buildStaffContext({
        supabase,
        userId: userData.user.id,
        cards: ahead,
        explicitStaffId: selection.header,
        rememberedStaffId: selection.cookie,
    });
}

/**
 * Staff context of an API request (cookie or mobile Bearer). The card is `selection.staffId` (a
 * route that names the card itself) or the X-Kezek-Staff-Id header; when both are given they must
 * agree. Without them: the remembered card of a cookie session, else the only card.
 */
export async function resolveStaffContextForRequest(
    req: Request,
    scope = 'AuthBiz',
    selection: { staffId?: string | null } = {},
): Promise<StaffContext> {
    const authContext = await resolveRequestAuthContext(req, scope, readActiveStaffCards);

    if (!('user' in authContext)) {
        throw new BizAccessError('NOT_AUTHENTICATED', 'UNAUTHORIZED');
    }

    const header = req.headers.get(STAFF_SELECTION_HEADER)?.trim() || null;
    if (selection.staffId && header && selection.staffId !== header) {
        throw new BizAccessError('NO_STAFF_ACCESS');
    }
    const remembered = authContext.authSource === 'cookie' ? (await readRequestStaffSelection()).cookie : null;

    return buildStaffContext({
        supabase: authContext.supabase as StaffContext['supabase'],
        userId: authContext.user.id,
        cards: authContext.ahead ?? null,
        explicitStaffId: selection.staffId ?? header,
        rememberedStaffId: remembered,
    });
}
