import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { maskClientPhone } from '@/lib/administrator/phoneMask';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { checkResourceBelongsToBiz } from '@/lib/dbHelpers';
import { logWarn } from '@/lib/log';
import { getRouteParamUuid } from '@/lib/routeParams';
import { checkStaffRemoval } from '@/lib/staffRemovalPolicy';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * The Kelchi account a master's card is linked to. The owner sees enough of it to notice that another person took the card by the link: the name and
 * a masked address. The id stays on the server.
 */
export type StaffAccount = { name: string | null; contact: string | null; administrator: boolean };

/** The number, else the address. An account made through Telegram or by a confirmed number has an address that Kelchi made up for it. */
function contactOf({ email, phone }: { email?: string | null; phone?: string | null }): string | null {
    const number = maskClientPhone(phone);
    if (number) return number;
    const [box = '', domain = ''] = (email ?? '').split('@');
    if (domain === 'telegram.local') return 'Telegram';
    return !domain || domain === 'auth.kezek.invalid' ? null : `${box.slice(0, box.length > 3 ? 2 : 1)}•••@${domain}`;
}

/** Service client; the caller's right to the business is checked. What could not be read is left out: the account can be detached without it. */
export async function readStaffAccount(admin: SupabaseClient, bizId: string, userId: string): Promise<StaffAccount> {
    const [profile, user, branches] = await Promise.all([
        admin.from('profiles').select('full_name').eq('id', userId).maybeSingle<{ full_name: string | null }>(),
        admin.auth.admin.getUserById(userId),
        admin.from('branch_admins').select('branch_id, branches!inner(biz_id)').eq('user_id', userId).eq('branches.biz_id', bizId).limit(1),
    ]);
    const error = profile.error ?? user.error ?? branches.error;
    if (error) logWarn('StaffAccount', 'Could not read the account of a card', { bizId, error });
    return {
        name: profile.data?.full_name?.trim() || null,
        contact: user.data.user ? contactOf(user.data.user) : null,
        administrator: (branches.data ?? []).length > 0,
    };
}

/**
 * POST /api/staff/[id]/account/detach: the account lets go of the card, the card with its bookings, schedule and money stays and can be offered to
 * another person. What the card gave the account goes with it in the same transaction: the role, the administrator, the tablet of the reception
 * (triggers staff_rights_follow_card and staff_rights_follow_desk). A card without an account answers that there was nothing to detach.
 */
export async function runStaffAccountDetachHttp(context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const { bizId, userId, supabase } = await getBizContextForManagers();
    const admin = getServiceClient();
    const card = await checkResourceBelongsToBiz<{ id: string; biz_id: string; user_id: string | null }>(admin, 'staff', staffId, bizId, 'id, biz_id, user_id');
    if (card.error || !card.data) return createErrorResponse('not_found', serverStaffRu['server.staff.staffNotFound'], undefined, 404);

    const account = card.data.user_id;
    if (!account) return createSuccessResponse({ detached: false });
    const removal = await checkStaffRemoval({ admin, bizId, actor: { userId, supabase }, targetUserId: account });
    if (!removal.ok) return createErrorResponse(removal.error, removal.message, undefined, removal.status);

    // Only the account that was just checked: another person may have taken the card in between.
    const { data, error } = await admin.from('staff').update({ user_id: null }).eq('id', staffId).eq('biz_id', bizId).eq('user_id', account).select('id');
    if (error) throw error;
    if (data.length === 0) return createErrorResponse('conflict', serverStaffRu['server.staff.cardChanged'], undefined, 409);
    return createSuccessResponse({ detached: true });
}
