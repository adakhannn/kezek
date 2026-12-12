import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { isSupabaseServiceRoleConfigured } from '@/lib/env';
import { canRecordQuickdeskEvent, funnelEventSchema, saveFunnelEvent } from '@/lib/funnelEventsService';
import { logWarn } from '@/lib/log';
import { resolveOptionalRequestUser } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';
import {
    readTelemetryJson,
    telemetryBusinessApproved,
    telemetryDedupe,
    telemetryReadFailure,
    telemetryWriteFailure,
} from '@/lib/telemetryIngest';

export async function runFunnelEventsHttp(req: Request): Promise<NextResponse> {
    const body = await readTelemetryJson(req);
    if (!body.ok) return telemetryReadFailure(body.status);

    const parsed = funnelEventSchema.safeParse(body.value);
    if (!parsed.success) {
        return createErrorResponse('validation', 'Invalid funnel event', { fields: parsed.error.issues.map((issue) => issue.path.join('.')) }, 400);
    }
    const event = parsed.data;

    if (!isSupabaseServiceRoleConfigured()) {
        logWarn('FunnelEventsAPI', 'Funnel event skipped because service role key is not configured', {
            event_type: event.event_type,
        });

        return createSuccessResponse({ skipped: true });
    }

    // The server records the public booking_success itself when the booking is created
    // (recordServerBookingSuccess); a browser copy is not stored, so it can be neither lost nor forged.
    if (event.source === 'public' && event.event_type === 'booking_success') {
        return createSuccessResponse({ skipped: true });
    }

    const admin = getServiceClient();
    // Security package 1: public events only for approved businesses, dropped silently otherwise.
    if (event.source === 'public') {
        const approved = await telemetryBusinessApproved(admin, event.biz_id);
        if (approved === null) return createErrorResponse('service_unavailable', 'Event not recorded', undefined, 503);
        if (!approved) return createSuccessResponse({ skipped: true });
    }
    if (event.source === 'quickdesk') {
        // Staff-desk events must come from a member of that business (API-09).
        const actor = await resolveOptionalRequestUser(req);
        const access = actor ? await canRecordQuickdeskEvent(admin, actor.id, event.biz_id) : 'forbidden';
        if (access === 'unavailable') return createErrorResponse('service_unavailable', 'Event not recorded', undefined, 503);
        if (access === 'forbidden') return createErrorResponse('forbidden', 'Quickdesk events require a member of the business', undefined, 403);
    }

    // Security package 1: an identical event of the session is stored once per 10 minutes. Counted only
    // after the checks above, so a refused event cannot hide a later real one.
    const dedupe = await telemetryDedupe('/api/funnel-events', {
        sessionId: event.session_id, eventType: event.event_type, bizId: event.biz_id, discriminator: event.booking_id ?? null,
    });
    if (dedupe === 'unavailable') return createErrorResponse('service_unavailable', 'Event not recorded', undefined, 503);
    if (dedupe === 'duplicate') return createSuccessResponse({ skipped: true });

    const result = await saveFunnelEvent(admin, event);
    if (!result.ok) return telemetryWriteFailure('FunnelEventsAPI', result.error);

    return createSuccessResponse();
}
