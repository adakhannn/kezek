import 'server-only';

import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { NextResponse } from 'next/server';

import { deskSecret } from './config';
import { hashKey, isOwnOrigin, readDeviceKey } from './device';
import { VISIT_HEADER } from './doorTypes';
import { deskRefusal, notConfigured, refusal, type SqlError } from './refusals';
import { UNLOCK_HEADER } from './screenTypes';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import type { AdministratorBranch } from '@/lib/administrator/access';
import { createErrorResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { checkMemoryRateLimits, checkVerifiedPrincipalRateLimit, RateLimitConfigs, rateLimitDeniedResponse, withRateLimit, type RateLimitConfig } from '@/lib/rateLimit';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg, type DbClient } from '@/lib/supabaseTypes';
import { isUuid } from '@/lib/validation';

/**
 * The doors of /api/reception (docs/RECEPTION_DESK.md). An account of Kelchi means nothing here: the tablet is known by its cookie and the person by
 * the number of the screen they have opened from their phone, which the page keeps in memory only. What they may do is decided in SQL: every command of the
 * team goes through desk_command, which takes the business, the branch and the author from its own tables and checks everything again before it commits;
 * a client's screen has functions of its own (desk_visit_*) and gets nothing of the team's rights.
 */
export type DeskDevice = { admin: DbClient; secret: string; keyHash: string };
/** `db` reads tables and runs the commands of the desk as the person who opened it; it runs nothing else. */
export type Desk = { db: DbClient; branch: AdministratorBranch; userId: string };

type Handler = () => Promise<NextResponse>;
/**
 * The address budget of the tablets: several of a mall may share one. A tablet asks by itself all day, so this is counted in memory. What can be done on it is
 * counted in the shared store: opening it by the account on the phone (phoneHttp.ts), the commands of the team by whoever has opened the screen (deskRoute).
 */
const POLLED: RateLimitConfig = { ...RateLimitConfigs.authenticatedIngress, inMemory: true };

const foreign = () => createErrorResponse('forbidden', serverReceptionRu['server.reception.origin'], undefined, 403);

/** Configured, and asked by our own page. */
const ownPage = (req: Request, run: (secret: string) => Promise<NextResponse>): Handler => async () => {
    const secret = deskSecret();
    if (!secret) return notConfigured();
    if (!isOwnOrigin(req)) return foreign();
    return run(secret);
};
function unstored(response: Response): Response {
    response.headers.set('Cache-Control', 'no-store');
    return response;
}

/** Every route of the desk: configured, from our own page, within the address budget, never stored by a cache. */
export const receptionRoute = async (req: Request, scope: string, route: string, run: (secret: string) => Promise<NextResponse>, limit: RateLimitConfig = POLLED): Promise<Response> =>
    unstored(await withRateLimit(req, limit, () => withErrorHandler(scope, ownPage(req, run)), route));

/** The door is asked every two to ten seconds as long as the tablet is on: a budget of its own for every tablet. */
const DOOR_LIMIT: RateLimitConfig = { maxRequests: 120, windowMs: 60_000 };
/** The question of the tablet «has anybody opened me?». */
export const doorRoute = async (req: Request, scope: string, route: string, run: (device: DeskDevice) => Promise<NextResponse>): Promise<Response> =>
    unstored(await withErrorHandler(scope, ownPage(req, async (secret) => {
        const key = readDeviceKey(req);
        if (!key) return refusal({ message: 'DESK_DEVICE' });
        const keyHash = hashKey(key);
        const budget = checkMemoryRateLimits(req, route, POLLED, [{ ...DOOR_LIMIT, identifier: keyHash }]);
        return budget.success ? run({ admin: getServiceClient(), secret, keyHash }) : rateLimitDeniedResponse(budget);
    })));

/** The same for a tablet that has been connected. Its key is checked by the SQL command that follows. */
export function deviceRoute(req: Request, scope: string, route: string, run: (device: DeskDevice) => Promise<NextResponse>, limit?: RateLimitConfig): Promise<Response> {
    return receptionRoute(req, scope, route, async (secret) => {
        const key = readDeviceKey(req);
        return key ? run({ admin: getServiceClient(), secret, keyHash: hashKey(key) }) : refusal({ message: 'DESK_DEVICE' });
    }, limit);
}

/** A step of the client at the tablet. Whether their screen is still open is decided by every SQL function again. */
export function visitRoute(req: Request, scope: string, route: string, run: (device: DeskDevice, visit: string) => Promise<NextResponse>): Promise<Response> {
    return deviceRoute(req, scope, route, async (device) => {
        const visit = req.headers.get(VISIT_HEADER);
        return visit && isUuid(visit) ? run(device, visit) : refusal({ message: 'DESK_VISIT_OVER' });
    });
}

export function readUnlock(req: Request): string | null {
    const unlock = req.headers.get(UNLOCK_HEADER);
    return unlock && isUuid(unlock) ? unlock : null;
}

/** The commands of desk_command. Anything else a service would call with this client is a mistake in our code, not a request to allow. */
const COMMANDS: ReadonlySet<string> = new Set([
    'booking_history', 'booking_move_options', 'cancel_booking_by_business', 'move_booking_by_business', 'mark_booking_attendance_command', 'client_phone',
    'create_internal_booking_request', 'get_free_slots_service_day_v2', 'walk_in_staff_queue', 'walk_in_join', 'walk_in_command_recorded', 'walk_in_call_next',
]);

type Answer = { data: unknown; error: SqlError | null };
type Pending = PromiseLike<Answer> & { abortSignal: (signal: AbortSignal) => Pending };

/**
 * The service client as the services know it, with every command sent through the desk. `refused` keeps the desk's own refusal: the services turn
 * an unknown SQL error into «could not be saved», and the screen has to hear that it is closed.
 */
export function deskClient({ admin, keyHash }: DeskDevice, unlock: string): { db: DbClient; refused: () => NextResponse | null } {
    let last: SqlError | null = null;
    const watched = (pending: Pending): Pending => ({
        abortSignal: (signal) => watched(pending.abortSignal(signal)),
        then: (resolve, reject) => pending.then((answer) => {
            if (answer.error && deskRefusal(answer.error)) last = answer.error;
            return answer;
        }).then(resolve, reject),
    });
    const db = {
        from: (table: Parameters<DbClient['from']>[0]) => ({ select: (...args: [string]) => admin.from(table).select(...args) }),
        rpc: (name: string, args: Record<string, unknown>) => {
            if (!COMMANDS.has(name)) throw new Error(`DESK_COMMAND_UNKNOWN: ${name}`);
            return watched(admin.rpc('desk_command', { p_key_hash: keyHash, p_unlock: unlock, p_command: name, p_args: args as never }) as unknown as Pending);
        },
    };
    return { db: db as unknown as DbClient, refused: () => (last ? deskRefusal(last) : null) };
}

type Context = { biz_id: string; branch_id: string; user_id: string; business_name: string | null; branch_name: string | null; tz: string | null };
const MUTATION: RateLimitConfig = { maxRequests: 40, windowMs: 60_000 };

/** A route of the open screen. `device` and the open screen are checked before anything is read, and by every command again. */
export function deskRoute(req: Request, scope: string, route: string, run: (desk: Desk) => Promise<NextResponse>): Promise<Response> {
    return deviceRoute(req, scope, route, async (device) => {
        const unlock = readUnlock(req);
        const { data, error } = await device.admin.rpc('desk_context', { p_key_hash: device.keyHash, p_unlock: nullableArg(unlock) });
        if (error) return refusal(error);
        const at = data as unknown as Context;
        if (req.method !== 'GET') {
            const budget = await checkVerifiedPrincipalRateLimit(req, '/api/reception', { userId: at.user_id, bizId: at.biz_id }, MUTATION);
            if (!budget.success) return rateLimitDeniedResponse(budget);
        }
        const { db, refused } = deskClient(device, unlock as string);
        const branch = { id: at.branch_id, name: at.branch_name ?? '', bizId: at.biz_id, bizName: at.business_name ?? '', timeZone: resolveBusinessTimeZone(at.tz) };
        try {
            const answer = await run({ db, branch, userId: at.user_id });
            return refused() ?? answer;
        } catch (failure) {
            const known = refused();
            if (known) return known;
            throw failure;
        }
    });
}
