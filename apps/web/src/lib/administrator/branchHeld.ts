import type { DbTableClient } from '@/lib/supabaseTypes';

/**
 * Whether this account works at the booking only as an administrator: it holds the booking's branch and does not manage the
 * business. Such a person never gets the client's whole number from the shared answers (move options, team messages).
 */
export async function isDeskOnly(admin: DbTableClient, userId: string, branchId: string | null, manages: () => Promise<boolean>): Promise<boolean> {
    if (!branchId) return false;
    const { data, error } = await admin.from('branch_admins').select('branch_id').eq('branch_id', branchId).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data !== null && !(await manages());
}

/** Whether the account is an administrator of the booking's branch. An unknown id is simply «no». */
export async function holdsBookingBranch(admin: DbTableClient, userId: string, bookingId: string): Promise<boolean> {
    const { data, error } = await admin.from('bookings').select('branch_id').eq('id', bookingId).maybeSingle();
    if (error) throw error;
    if (!data?.branch_id) return false;
    return isDeskOnly(admin, userId, data.branch_id, async () => false);
}
