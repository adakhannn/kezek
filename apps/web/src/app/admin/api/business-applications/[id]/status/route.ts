export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { rejectApplicationWithPolicy } from '@/lib/applicationPolicy';
import { approveBusinessApplicationAndCreateBusiness } from '@/lib/businessApplicationService';
import { notifyBusinessApplicationApproved, notifyBusinessApplicationRejected } from '@/lib/businessRoleApplicationNotificationService';
import { logError } from '@/lib/log';
import { getRouteParamRequired } from '@/lib/routeParams';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

const statuses = new Set(['new', 'contacted', 'approved', 'rejected']);

export async function POST(request: Request, context: unknown) {
    const id = await getRouteParamRequired(context, 'id');
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return Response.json({ ok: false, error: 'auth' }, { status: 401 });
    const { data: isSuper } = await supabase.rpc('is_super_admin');
    if (!isSuper) return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
    const body = (await request.json().catch(() => ({}))) as {
        status?: unknown;
        note?: unknown;
        block_days?: unknown;
    };
    if (typeof body.status !== 'string' || !statuses.has(body.status)) return Response.json({ ok: false, error: 'invalid status' }, { status: 400 });

    const admin = createSupabaseAdminClient();
    if (body.status === 'approved') {
        const result = await approveBusinessApplicationAndCreateBusiness({
            admin,
            applicationId: id,
            reviewerUserId: user.id,
        });

        if (!result.ok) {
            return Response.json({ ok: false, error: result.message }, { status: result.status });
        }
        try {
            await notifyBusinessApplicationApproved(admin, {
                applicationId: id,
                origin: new URL(request.url).origin,
            });
        } catch (notificationError) {
            logError('ApplicationNotification', 'Approved business application notification failed', notificationError);
        }

        return Response.json({ ok: true, businessId: result.businessId, alreadyCreated: result.alreadyCreated });
    }

    if (body.status === 'rejected') {
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null;
        const blockDays = typeof body.block_days === 'number' && [0, 7, 30, 90].includes(body.block_days)
            ? body.block_days
            : 0;
        const result = await rejectApplicationWithPolicy({
            admin,
            kind: 'business_registration',
            applicationId: id,
            reviewerUserId: user.id,
            note,
            blockDays,
        });
        if (!result.ok) return Response.json({ ok: false, error: result.message }, { status: result.status });
        try {
            // The applicant learns the decision and the reason (the note) by e-mail and Telegram.
            await notifyBusinessApplicationRejected(admin, { applicationId: id });
        } catch (notificationError) {
            logError('ApplicationNotification', 'Rejected business application notification failed', notificationError);
        }
        return Response.json({ ok: true });
    }

    const { error } = await admin.from('business_registration_applications').update({
        status: body.status,
        reviewed_at: new Date().toISOString(),
        reviewed_by: user.id,
        updated_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) return Response.json({ ok: false, error: reportDatabaseError('ApplicationNotification', error, DATABASE_FAILURE_MESSAGES.save) }, { status: 400 });
    return Response.json({ ok: true });
}
