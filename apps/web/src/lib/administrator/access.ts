import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { NextResponse } from 'next/server';

import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { resolveRequestAuthContext, type RequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient, DbTableClient } from '@/lib/supabaseTypes';

/**
 * The administrator of a salon (docs/ADMINISTRATOR.md): the right is a row of branch_admins and nothing else. Every route and page
 * of the administrator starts here and names its branch; nothing of it goes through getBizContextForManagers, which opens money.
 * The rows are read on every request, so a removal works on the next one.
 */
export type AdministratorBranch = { id: string; name: string; bizId: string; bizName: string; timeZone: string;
    /** Clients may call a person in the booking chat (docs/assistant/ASSISTANT.md §v7): the «Сообщения» section. */
    messages?: boolean };
export type Administrator = { userId: string; session: RequestAuthContext['supabase']; admin: DbClient; branches: AdministratorBranch[] };

type BranchRow = { branches: { id: string; name: string | null; biz_id: string; businesses: { name: string | null; tz: string | null; client_chat_staff_enabled?: boolean | null } } };

/** The open branches this account is an administrator of, by business and name. Throws when they could not be read. */
export async function loadAdministratorBranches(admin: DbTableClient, userId: string): Promise<AdministratorBranch[]> {
    const { data, error } = await admin.from('branch_admins')
        // Named: business_hourly_load joins the two tables as well, and PostgREST refuses to guess.
        .select('branches!inner(id, name, biz_id, businesses!branches_biz_id_fkey!inner(name, tz, client_chat_staff_enabled))').eq('user_id', userId).eq('branches.is_active', true);
    if (error) throw error;
    return ((data ?? []) as unknown as BranchRow[]).map(({ branches: branch }) => ({
        id: branch.id, name: branch.name ?? '', bizId: branch.biz_id,
        bizName: branch.businesses.name ?? '', timeZone: resolveBusinessTimeZone(branch.businesses.tz),
        ...(branch.businesses.client_chat_staff_enabled === true ? { messages: true } : {}),
    })).sort((a, b) => a.bizName.localeCompare(b.bizName) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export const administratorForbidden = () => createErrorResponse('forbidden', serverAdministratorsRu['server.administrators.deskForbidden'], undefined, 403);
export const administratorBookingNotFound = () => createErrorResponse('not_found', serverBookingRu['server.booking.bookingNotFound'], undefined, 404);

/** The signed-in administrator, or the refusal: 401 without an account, 403 without a branch. */
export async function requireAdministrator(req: Request, scope: string): Promise<Administrator | NextResponse> {
    const admin = getServiceClient();
    // The branches are read while the session is being checked, and used only for the account that it names (callerAhead.ts).
    const auth = await resolveRequestAuthContext(req, scope, (_session, userId) => loadAdministratorBranches(admin, userId));
    if (auth instanceof Response) return auth as NextResponse;
    const branches = auth.ahead ?? await loadAdministratorBranches(admin, auth.user.id);
    if (branches.length === 0) return administratorForbidden();
    return { userId: auth.user.id, session: auth.supabase, admin, branches };
}

/** The administrator of exactly this branch: another branch of the same business is refused like a foreign one. */
export async function requireAdministratorOfBranch(req: Request, scope: string, branchId: string): Promise<(Administrator & { branch: AdministratorBranch }) | NextResponse> {
    const actor = await requireAdministrator(req, scope);
    if (actor instanceof Response) return actor;
    const branch = actor.branches.find(({ id }) => id === branchId);
    return branch ? { ...actor, branch } : administratorForbidden();
}

/** The administrator of the booking's branch. A booking of another branch answers as one that does not exist. */
export async function requireAdministratorOfBooking(req: Request, scope: string, context: unknown):
Promise<(Administrator & { branch: AdministratorBranch; booking: { id: string; status: string } }) | NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const actor = await requireAdministrator(req, scope);
    if (actor instanceof Response) return actor;
    const { data, error } = await actor.admin.from('bookings').select('id, branch_id, status').eq('id', bookingId).maybeSingle();
    if (error) throw error;
    const branch = data ? actor.branches.find(({ id }) => id === data.branch_id) : undefined;
    if (!data || !branch) return administratorBookingNotFound();
    return { ...actor, branch, booking: { id: data.id, status: String(data.status) } };
}
