import 'server-only';

import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { deskSecret } from './config';
import { hashDoorCode, readDoorCode } from './device';
import type { PhoneState } from './doorTypes';
import { deskRefusal, notConfigured } from './refusals';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { checkMemoryRateLimits, checkRateLimit, getSessionRateLimitKey, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { resolveOptionalRequestUser, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { requestLocale } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg } from '@/lib/supabaseTypes';
import { validateRequest } from '@/lib/validation/apiValidation';
import { queueFailureResponse } from '@/lib/walkInQueue/walkInQueueService';

/**
 * The phone of whoever stands at the tablet (docs/RECEPTION_DESK.md): it says who has come, by the account that is signed in on it, and everything else is
 * done on the tablet. The website and the app ask the same routes.
 */
const m = serverReceptionRu;
const route = '/api/queue/desk';
/** The page asks every three to six seconds while it is open, so this is counted in memory, like the door of the tablet. A whole salon shares one address. */
const ASK_LIMIT = { maxRequests: 40, windowMs: 60_000 };
const SALON_LIMIT = { maxRequests: 600, windowMs: 60_000 };
const OPEN_LIMIT = { maxRequests: 20, windowMs: 10 * 60_000 };

/** What the phone shows for the code of a tablet. Null: this server has no reception. */
export async function readPhoneState(typed: string, userId: string | null): Promise<PhoneState | null> {
    const secret = deskSecret();
    if (!secret) return null;
    const code = readDoorCode(typed);
    if (!code) return { status: 'old' };
    const { data, error } = await getServiceClient().rpc('desk_code_state', { p_code_hash: hashDoorCode(code, secret), p_user: nullableArg(userId) });
    if (error) throw error;
    return data as unknown as PhoneState;
}

/** GET /api/queue/desk?code=. Without an account it says only which salon this is. */
export async function runDeskPhoneHttp(req: Request): Promise<NextResponse> {
    const session = getSessionRateLimitKey(req);
    const budget = checkMemoryRateLimits(req, route, SALON_LIMIT, session ? [{ ...ASK_LIMIT, identifier: session }] : []);
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const user = session ? await resolveOptionalRequestUser(req) : null;
    const state = await readPhoneState(new URL(req.url).searchParams.get('code') ?? '', user?.id ?? null);
    if (!state) return notConfigured();
    const response = createSuccessResponse<PhoneState>(state);
    response.headers.set('Cache-Control', 'no-store');
    return response;
}

const code = z.string().max(40);
const openSchema = z.discriminatedUnion('as', [
    // The name and the number are asked only from whoever has none in the profile yet.
    z.object({ code, as: z.literal('client'), name: z.string().max(100).optional(), phone: z.string().max(40).optional() }).strict(),
    z.object({ code, as: z.literal('work'), number: z.number().int().min(10).max(99) }).strict(),
]);

/** POST /api/queue/desk: «Продолжить на планшете», or the number on the tablet for the work screen. The tablet opens within two seconds. */
export async function runDeskPhoneOpenHttp(req: Request): Promise<NextResponse> {
    const scope = 'QueueDeskOpen';
    const auth = await resolveRequestAuthContext(req, scope);
    if (auth instanceof Response) return auth as NextResponse;
    const secret = deskSecret();
    if (!secret) return notConfigured();
    const body = await validateRequest(req, openSchema);
    if (!body.success) return body.response;
    const budget = await checkRateLimit(req, { ...OPEN_LIMIT, identifier: auth.user.id }, route);
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const press = body.data;
    const { data, error } = await getServiceClient().rpc('desk_code_use', {
        // What cannot be a code is answered like one that has run out.
        p_code_hash: hashDoorCode(readDoorCode(press.code) ?? '', secret), p_user: auth.user.id, p_as: press.as,
        p_number: nullableArg(press.as === 'work' ? press.number : null), p_name: nullableArg(press.as === 'client' ? press.name ?? null : null),
        p_phone: nullableArg(press.as === 'client' ? press.phone ?? null : null), p_locale: await requestLocale(),
    });
    if (error) {
        // The same refusal has the words of the cabinet there; here it is about the account on the phone.
        if (error.message === 'DESK_FORBIDDEN') return createErrorResponse('forbidden', m['server.reception.account'], undefined, 403);
        return deskRefusal(error) ?? queueFailureResponse(error, scope);
    }
    if ((data as unknown as { status: string }).status === 'wrong_number') return createErrorResponse('desk_number', m['server.reception.wrongNumber'], undefined, 403);
    return createSuccessResponse({ opened: press.as });
}

/** DELETE /api/queue/desk: «Закрыть» on the phone, whatever this person has open on any tablet. */
export async function runDeskPhoneCloseHttp(req: Request): Promise<NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'QueueDeskClose');
    if (auth instanceof Response) return auth as NextResponse;
    const { data, error } = await getServiceClient().rpc('desk_close_mine', { p_user: auth.user.id });
    if (error) throw error;
    return createSuccessResponse({ closed: data === true });
}
