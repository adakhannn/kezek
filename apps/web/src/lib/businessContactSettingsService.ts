import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import {
    validatePublicContactPatch,
} from '@/lib/businessContacts';
import { normalizeBusinessDescription } from '@/lib/businessProfile';
import type { DbTableClient } from '@/lib/supabaseTypes';
import { businessSettingsPatchSchema } from '@/lib/validation/businessUpdateSchemas';

export type BusinessContactSettingsAdminLike = DbTableClient;

export async function updateBusinessContactSettings(params: {
    admin: BusinessContactSettingsAdminLike;
    bizId: string;
    input: unknown;
}) {
    const parsed = businessSettingsPatchSchema.safeParse(params.input);
    if (!parsed.success) {
        return { ok: false as const, status: 400, error: 'validation', message: parsed.error.issues[0].message };
    }
    const { tz, description, shift_open_radius_m: shiftOpenRadius, audience, rankingOptOut, reviewRequests, walkInQueue, ...contacts } = parsed.data;
    const validation = validatePublicContactPatch(contacts);
    if (!validation.ok) {
        return {
            ok: false as const,
            status: 400,
            error: 'validation',
            field: validation.field,
            message: validation.message,
        };
    }

    const patch = {
        ...validation.value,
        ...(tz === undefined ? {} : { tz }),
        // Package 3: the salon description, trimmed; empty clears it.
        ...(description === undefined ? {} : { description: normalizeBusinessDescription(description) }),
        ...(shiftOpenRadius === undefined ? {} : { shift_open_radius_m: shiftOpenRadius }),
        ...(audience === undefined ? {} : { audience }),
        // The masters ranking (docs/RATINGS_V2.md §3): the owner keeps the whole business out.
        ...(rankingOptOut === undefined ? {} : { ranking_opt_out: rankingOptOut }),
        // Review requests after a visit (docs/REVIEW_REQUESTS.md).
        ...(reviewRequests === undefined ? {} : { review_requests_enabled: reviewRequests }),
        // The live queue (docs/WALK_IN_QUEUE.md §6); off for every business until the owner turns it on.
        ...(walkInQueue?.mode === undefined ? {} : { walk_in_queue_mode: walkInQueue.mode }),
        ...(walkInQueue?.maxWaiting === undefined ? {} : { walk_in_max_waiting: walkInQueue.maxWaiting }),
        ...(walkInQueue?.maxWaitMin === undefined ? {} : { walk_in_max_wait_min: walkInQueue.maxWaitMin }),
        ...(walkInQueue?.callTimeoutMin === undefined ? {} : { walk_in_call_timeout_min: walkInQueue.callTimeoutMin }),
        ...(walkInQueue?.joinRadiusM === undefined ? {} : { walk_in_join_radius_m: walkInQueue.joinRadiusM }),
        ...(walkInQueue?.requiresShift === undefined ? {} : { walk_in_requires_shift: walkInQueue.requiresShift }),
    };
    const { data, error } = await params.admin
        .from('businesses')
        .update(patch)
        .eq('id', params.bizId)
        .select('contact_phone,contact_whatsapp,contact_email,website_url,tz,description,logo_url,shift_open_radius_m,audience,ranking_opt_out,review_requests_enabled,walk_in_queue_mode,walk_in_max_waiting,walk_in_max_wait_min,walk_in_call_timeout_min,walk_in_join_radius_m,walk_in_requires_shift')
        .maybeSingle();

    if (error) {
        // R25-12: the database refuses a zone change while future bookings exist.
        if (error.message?.includes('BUSINESS_TZ_HAS_FUTURE_BOOKINGS')) {
            return {
                ok: false as const,
                status: 409,
                error: 'tz_has_future_bookings',
                message: 'The time zone cannot change while upcoming bookings exist; their times would shift against the schedule.',
            };
        }
        return {
            ok: false as const,
            status: 400,
            error: 'update_failed',
            message: reportDatabaseError('BusinessContactSettings', error, DATABASE_FAILURE_MESSAGES.save),
        };
    }
    if (!data) {
        return {
            ok: false as const,
            status: 404,
            error: 'not_found',
            message: 'Бизнес не найден',
        };
    }

    return { ok: true as const, data };
}
