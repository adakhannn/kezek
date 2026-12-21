import { NextResponse } from 'next/server';
import type { z } from 'zod';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { isSupabaseServiceRoleConfigured } from '@/lib/env';
import { canRecordQuickdeskEvent, funnelEventSchema, saveFunnelEvent } from '@/lib/funnelEventsService';
import { logWarn } from '@/lib/log';
import { resolveOptionalRequestUser } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';
import {
    readTelemetryJson,
    TELEMETRY_MAX_BYTES,
    telemetryBusinessApproved,
    telemetryDedupe,
    telemetryReadFailure,
    telemetryWriteFailure,
} from '@/lib/telemetryIngest';

/** Events in one request (audit A14: the website sends a visit's steps together). Each counts against its own size. */
export const FUNNEL_BATCH_MAX = 10;

type FunnelEvent = z.infer<typeof funnelEventSchema>;
type Outcome = 'stored' | 'skipped' | NextResponse;

/** The checks and the write of one event; an error response stops the request. */
async function recordFunnelEvent(
    admin: ReturnType<typeof getServiceClient>,
    event: FunnelEvent,
    actor: () => Promise<{ id: string } | null>,
): Promise<Outcome> {
    // The server records the public booking_success itself when the booking is created
    // (recordServerBookingSuccess); a browser copy is not stored, so it can be neither lost nor forged.
    if (event.source === 'public' && event.event_type === 'booking_success') return 'skipped';

    // Security package 1: public events only for approved businesses, dropped silently otherwise.
    if (event.source === 'public') {
        const approved = await telemetryBusinessApproved(admin, event.biz_id);
        if (approved === null) return createErrorResponse('service_unavailable', 'Event not recorded', undefined, 503);
        if (!approved) return 'skipped';
    }
    if (event.source === 'quickdesk') {
        // Staff-desk events must come from a member of that business (API-09).
        const user = await actor();
        const access = user ? await canRecordQuickdeskEvent(admin, user.id, event.biz_id) : 'forbidden';
        if (access === 'unavailable') return createErrorResponse('service_unavailable', 'Event not recorded', undefined, 503);
        if (access === 'forbidden') return createErrorResponse('forbidden', 'Quickdesk events require a member of the business', undefined, 403);
    }

    // Security package 1: an identical event of the session is stored once per 10 minutes. Counted only
    // after the checks above, so a refused event cannot hide a later real one.
    const dedupe = await telemetryDedupe('/api/funnel-events', {
        sessionId: event.session_id, eventType: event.event_type, bizId: event.biz_id, discriminator: event.booking_id ?? null,
    });
    if (dedupe === 'unavailable') return createErrorResponse('service_unavailable', 'Event not recorded', undefined, 503);
    if (dedupe === 'duplicate') return 'skipped';

    const result = await saveFunnelEvent(admin, event);
    if (!result.ok) return telemetryWriteFailure('FunnelEventsAPI', result.error);
    return 'stored';
}

/**
 * POST /api/funnel-events: one event (the app, older pages) or `{ events: [...] }` with up to FUNNEL_BATCH_MAX
 * (the website). Every event is validated before any is stored; each is at most TELEMETRY_MAX_BYTES of JSON.
 */
export async function runFunnelEventsHttp(req: Request): Promise<NextResponse> {
    const body = await readTelemetryJson(req, TELEMETRY_MAX_BYTES * FUNNEL_BATCH_MAX);
    if (!body.ok) return telemetryReadFailure(body.status);

    const isBatch = typeof body.value === 'object' && body.value !== null && 'events' in body.value;
    const raw: unknown[] = isBatch ? ((body.value as { events: unknown }).events as unknown[]) : [body.value];
    if (isBatch && (!Array.isArray(raw) || raw.length === 0 || raw.length > FUNNEL_BATCH_MAX)) {
        return createErrorResponse('validation', 'Invalid funnel event', { fields: ['events'] }, 400);
    }
    if (raw.some((item) => JSON.stringify(item ?? null).length > TELEMETRY_MAX_BYTES)) return telemetryReadFailure(413);
    const events: FunnelEvent[] = [];
    for (const [index, item] of raw.entries()) {
        const parsed = funnelEventSchema.safeParse(item);
        if (!parsed.success) {
            const prefix = isBatch ? `events.${index}.` : '';
            return createErrorResponse('validation', 'Invalid funnel event', { fields: parsed.error.issues.map((issue) => prefix + issue.path.join('.')) }, 400);
        }
        events.push(parsed.data);
    }

    if (!isSupabaseServiceRoleConfigured()) {
        logWarn('FunnelEventsAPI', 'Funnel event skipped because service role key is not configured', {
            event_type: events[0].event_type,
        });

        return createSuccessResponse({ skipped: true });
    }

    const admin = getServiceClient();
    let actor: Promise<{ id: string } | null> | undefined;
    const loadActor = () => (actor ??= resolveOptionalRequestUser(req));
    let stored = 0;
    for (const event of events) {
        const outcome = await recordFunnelEvent(admin, event, loadActor);
        if (outcome instanceof NextResponse) return outcome;
        if (outcome === 'stored') stored += 1;
    }

    if (isBatch) return createSuccessResponse({ stored, skipped: events.length - stored });
    return stored === 1 ? createSuccessResponse() : createSuccessResponse({ skipped: true });
}
