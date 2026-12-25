import 'server-only';

import { queueToldBy } from '@shared-client/queueBoard';
import { NextResponse } from 'next/server';

import { visitRoute } from './access';
import type { DeskVisit, VisitPlace } from './doorTypes';
import { deskRefusal, refusal, type SqlError } from './refusals';

import { readDeskOptions } from '@/lib/administrator/desk';
import { createSuccessResponse } from '@/lib/apiErrorHandler';
import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { nullableArg } from '@/lib/supabaseTypes';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';
import { visitJoinSchema, visitPreviewQuerySchema } from '@/lib/walkInQueue/walkInQueueSchemas';
import { queueFailureResponse } from '@/lib/walkInQueue/walkInQueueService';

/**
 * The client at the tablet (docs/RECEPTION_DESK.md): what they choose from, how long the wait is, and the place in the queue. The business, the branch and the
 * person are those of the screen; the page is never told who the person is beyond the first word of the name.
 */
const visit = '/api/reception/visit';
/** A refusal of the screen, else one of the queue in the words of the salon's page. */
const refused = (error: SqlError, scope: string) => deskRefusal(error) ?? queueFailureResponse(error, scope);

type Context = { biz_id: string; branch_id: string; business_name: string | null; branch_name: string | null; time_zone: string; name: string | null; last_service_ids: string[] };

/** GET /api/reception/visit: the services with their public prices, who performs them, and what this person had here the last time. */
export const runDeskVisit = (req: Request) => visitRoute(req, 'ReceptionVisit', visit, async ({ admin, keyHash }, id) => {
    const { data, error } = await admin.rpc('desk_visit_context', { p_key_hash: keyHash, p_visit: id });
    if (error) return refusal(error);
    const at = data as unknown as Context;
    const branch = { id: at.branch_id, name: at.branch_name ?? '', bizId: at.biz_id, bizName: at.business_name ?? '', timeZone: at.time_zone };
    const [options, prices] = await Promise.all([
        readDeskOptions(admin, branch),
        admin.from('services').select('id, price_from, price_to').eq('biz_id', at.biz_id).eq('branch_id', at.branch_id).eq('active', true),
    ]);
    if (prices.error) throw prices.error;
    const price = new Map((prices.data ?? []).map((row) => [row.id, row]));
    const performed = new Set(options.staff.flatMap(({ service_ids }) => service_ids));
    const services = options.services.filter((service) => performed.has(service.id))
        .map(({ id: serviceId, name_ru, name_ky, name_en, duration_min }) => ({
            id: serviceId, name_ru, name_ky, name_en, duration_min, price_from: price.get(serviceId)?.price_from ?? null, price_to: price.get(serviceId)?.price_to ?? null,
        }));
    return createSuccessResponse<DeskVisit>({
        name: at.name, services, masters: options.staff, last_service_ids: at.last_service_ids.filter((serviceId) => performed.has(serviceId)),
    });
});

/** GET /api/reception/visit/preview?service_id=…: «Любой мастер» and every master who works here today, with the wait of each. */
export const runDeskVisitPreview = (req: Request) => visitRoute(req, 'ReceptionVisitPreview', `${visit}/preview`, async ({ admin, keyHash }, id) => {
    const query = validateQuery(new URL(req.url), visitPreviewQuerySchema);
    if (!query.success) return query.response;
    const { data, error } = await admin.rpc('desk_visit_preview', { p_key_hash: keyHash, p_visit: id, p_staff: nullableArg<string>(null), p_service_ids: query.data.service_id });
    return error ? refused(error, 'ReceptionVisitPreview') : createSuccessResponse(data);
});

type Entry = { status: string; eta_start: string | null; people_ahead: number | null; booked_ahead: number | null; told_by: unknown; staff: { name: string | null } | null };
type Joined = { entry: Entry; notify_event_id?: string | null };

/** POST /api/reception/visit/join: the place in the queue. It closes the screen; the same request sent again answers the same place. */
export const runDeskVisitJoin = (req: Request) => visitRoute(req, 'ReceptionVisitJoin', `${visit}/join`, async ({ admin, keyHash }, id) => {
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, visitJoinSchema);
    if (!body.success) return body.response;
    const { data, error } = await admin.rpc('desk_visit_join', {
        p_key_hash: keyHash, p_visit: id, p_request_id: identity.requestId, p_staff: nullableArg(body.data.staff_id), p_service_ids: body.data.service_ids,
    });
    if (error) return refused(error, 'ReceptionVisitJoin');
    const { entry, notify_event_id: event } = data as unknown as Joined;
    // The master hears at once that somebody has come.
    scheduleQueueNotification(event ?? null);
    return createSuccessResponse<VisitPlace>({
        staff_name: entry.staff?.name ?? null, status: entry.status, eta_start: entry.eta_start, people_ahead: entry.people_ahead ?? 0, booked_ahead: entry.booked_ahead ?? 0,
        told_by: queueToldBy(entry.told_by),
    });
});

/** POST /api/reception/visit/close. Repeated or late, it answers the same: the screen is closed. */
export const runDeskVisitClose = (req: Request) => visitRoute(req, 'ReceptionVisitClose', `${visit}/close`, async ({ admin, keyHash }, id) => {
    const { error } = await admin.rpc('desk_visit_close', { p_key_hash: keyHash, p_visit: id });
    return error ? refusal(error) : createSuccessResponse({ closed: true });
});
