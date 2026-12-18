import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { publicCancellation, publicMove, readBookingCancellation, readBookingMove } from '@/lib/bookingHistoryService';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { resolveMobileBookingAuth } from '@/lib/mobileBookingAuthService';
import {
    cancelMobileBooking,
    getMobileBookingDetails,
    listMobileBookings,
    type MobileRebookResolver,
    parseMobileBookingsPage,
} from '@/lib/mobileBookingsService';
import { resolveRebookPresets } from '@/lib/rebookCandidates';
import { getRouteParamUuid } from '@/lib/routeParams';
import { readBookingDayClosed } from '@/lib/scheduling/bookingDayClosed';
import { createSupabaseAdminClient, createSupabaseAnonClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

/**
 * «Записаться снова» for completed visits (docs/REBOOK.md): one public-catalog read per call (anon
 * client, as the booking form sees it). A failed read is reported and leaves `rebook: null` (no button).
 */
const resolveRebook: MobileRebookResolver = async (visits) => {
    const resolved = await resolveRebookPresets(createSupabaseAnonClient(), visits);
    if (resolved.ok) return resolved.presets;
    reportDatabaseError('MobileBookingsRebook', resolved.error);
    return null;
};

export async function runListMobileBookingsHttp(req: Request): Promise<NextResponse> {
    const authResult = await resolveMobileBookingAuth({
        authorizationHeader: req.headers.get('Authorization'),
        supabaseUrl: getSupabaseUrl(),
        anonKey: getSupabaseAnonKey(),
        createServerClient: createSupabaseServerClient,
    });

    if (!authResult.ok) {
        return createErrorResponse(authResult.error, authResult.message, undefined, authResult.status);
    }

    // ?limit=&offset= page the history (B11); without them the first 50, as before.
    const { limit, offset } = parseMobileBookingsPage(new URL(req.url).searchParams);
    const result = await listMobileBookings({
        client: authResult.client,
        userId: authResult.user.id,
        limit,
        offset,
        resolveRebook,
    });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data, { page: result.page });
}

export async function runGetMobileBookingDetailsHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const authResult = await resolveMobileBookingAuth({
        authorizationHeader: req.headers.get('Authorization'),
        supabaseUrl: getSupabaseUrl(),
        anonKey: getSupabaseAnonKey(),
        createServerClient: createSupabaseServerClient,
    });

    if (!authResult.ok) {
        return createErrorResponse(authResult.error, authResult.message, undefined, authResult.status);
    }

    const userId = authResult.user.id;
    const result = await getMobileBookingDetails({
        client: authResult.client,
        userId,
        bookingId: await getRouteParamUuid(context, 'id'),
        // B1: a manager's push opens the booking too; the role check reads with the service role.
        isBusinessManager: async (bizId) =>
            (await managerAccessToBusiness(createSupabaseAdminClient(), userId, bizId)) === 'manager',
        resolveRebook,
        // An extra of the answer: a failed read is reported and the booking is still shown.
        readCancellation: async (id) => {
            try {
                return publicCancellation(await readBookingCancellation(createSupabaseAdminClient(), id));
            } catch (error) {
                reportDatabaseError('MobileBookingCancellation', error);
                return null;
            }
        },
        readMove: async (id) => {
            try {
                return publicMove(await readBookingMove(createSupabaseAdminClient(), id));
            } catch (error) {
                reportDatabaseError('MobileBookingMove', error);
                return null;
            }
        },
        readDayClosed: async (id) => {
            try {
                return await readBookingDayClosed(createSupabaseAdminClient(), id);
            } catch (error) {
                reportDatabaseError('MobileBookingDayClosed', error);
                return false;
            }
        },
    });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
}

export async function runCancelMobileBookingHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const authResult = await resolveMobileBookingAuth({
        authorizationHeader: req.headers.get('Authorization'),
        supabaseUrl: getSupabaseUrl(),
        anonKey: getSupabaseAnonKey(),
        createServerClient: createSupabaseServerClient,
    });

    if (!authResult.ok) {
        return createErrorResponse(authResult.error, authResult.message, undefined, authResult.status);
    }

    const result = await cancelMobileBooking({
        client: authResult.client,
        userId: authResult.user.id,
        bookingId: await getRouteParamUuid(context, 'id'),
    });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse({
        alreadyCancelled: result.alreadyCancelled ?? false,
    });
}
