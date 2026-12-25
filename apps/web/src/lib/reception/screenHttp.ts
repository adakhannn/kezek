import 'server-only';

import { deviceRoute, doorRoute, readUnlock, receptionRoute } from './access';
import { clearClaim, clearDeviceKey, hashCode, hashKey, keyOfClaim, newCode, newKey, readClaim, readDeviceKey, secretLabel, setClaim, setDeviceKey } from './device';
import { tellOwnersSoon } from './ownerNotice';
import { refusal } from './refusals';

import { createSuccessResponse } from '@/lib/apiErrorHandler';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg } from '@/lib/supabaseTypes';

/** The tablet itself: connecting, what it is, the masters' day on the free screen, and closing the work screen. */
const PAIR_LIMIT = { maxRequests: 10, windowMs: 60_000 };

/** POST /api/reception/session: what this tablet is, and which version of the page the server has now. Once a day the answer brings it a new key. */
export const runDeskSession = (req: Request) => receptionRoute(req, 'ReceptionSession', '/api/reception/session', async (secret) => {
    const key = readDeviceKey(req);
    if (!key) return createSuccessResponse({ status: 'none' });
    const next = newKey();
    const { data, error } = await getServiceClient().rpc('desk_session', { p_key_hash: hashKey(key), p_next_hash: hashKey(next), p_label: secretLabel(secret) });
    if (error) return refusal(error);
    const session = data as unknown as { status: string; rotate?: boolean; tell?: boolean; people?: unknown };
    const { rotate, tell } = session;
    // Who may open the work screen is not said here: the hall has no use for the names.
    (['rotate', 'tell', 'people'] as const).forEach((field) => delete session[field]);
    const response = createSuccessResponse({ ...session, build: process.env.VERCEL_GIT_COMMIT_SHA ?? null });
    if (rotate) setDeviceKey(response, next);
    if (session.status === 'none' || session.status === 'disconnected') clearDeviceKey(response);
    // Also a letter that did not leave before: a tablet asks every five minutes.
    if (tell) tellOwnersSoon();
    return response;
});

/** POST /api/reception/pair: the code for the owner. The tablet keeps a secret of its own, so the code alone connects nothing else. */
export const runDeskPair = (req: Request) => receptionRoute(req, 'ReceptionPair', '/api/reception/pair', async (secret) => {
    const [code, claim] = [newCode(), newKey()];
    const { data, error } = await getServiceClient().rpc('desk_pair_start', { p_claim_hash: hashKey(claim), p_code_hash: hashCode(code, secret) });
    if (error) return refusal(error);
    const response = createSuccessResponse({ code, expires_at: (data as unknown as { expires_at: string }).expires_at });
    setClaim(response, claim);
    return response;
}, PAIR_LIMIT);

/** POST /api/reception/pair/claim: whether the owner has agreed; then the tablet gets its key. */
export const runDeskClaim = (req: Request) => receptionRoute(req, 'ReceptionClaim', '/api/reception/pair/claim', async (secret) => {
    const claim = readClaim(req);
    if (!claim) return createSuccessResponse({ status: 'expired' });
    const key = keyOfClaim(claim, secret);
    const { data, error } = await getServiceClient().rpc('desk_pair_claim', { p_claim_hash: hashKey(claim), p_key_hash: hashKey(key) });
    if (error) return refusal(error);
    const response = createSuccessResponse({ status: data });
    // The claim stays for a repeat after a lost answer; it opens nothing but this tablet's own key, and it ends by itself.
    if (data === 'connected') { setDeviceKey(response, key); tellOwnersSoon(); }
    if (data === 'expired') clearClaim(response);
    return response;
});

/** GET /api/reception/day?day=: the masters' day for the free screen. No names, services or numbers of clients. */
export const runDeskLockedDay = (req: Request) => doorRoute(req, 'ReceptionDay', '/api/reception/day', async ({ admin, keyHash }) => {
    const day = new URL(req.url).searchParams.get('day') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return refusal({ message: 'DESK_DAY' });
    const { data, error } = await admin.rpc('desk_locked_day', { p_key_hash: keyHash, p_day: day });
    if (error) return refusal(error.code?.startsWith('22') ? { message: 'DESK_DAY' } : error);
    return createSuccessResponse(data as unknown as Record<string, unknown>);
});

/** POST /api/reception/lock. Repeated or late, it answers the same: the screen is closed. */
export const runDeskLock = (req: Request) => deviceRoute(req, 'ReceptionLock', '/api/reception/lock', async ({ admin, keyHash }) => {
    const { error } = await admin.rpc('desk_lock', { p_key_hash: keyHash, p_unlock: nullableArg(readUnlock(req)) });
    return error ? refusal(error) : createSuccessResponse({ locked: true });
});

/** POST /api/reception/activity: somebody is still typing. The only way besides a command to move the 3 minutes. */
export const runDeskActivity = (req: Request) => deviceRoute(req, 'ReceptionActivity', '/api/reception/activity', async ({ admin, keyHash }) => {
    const { error } = await admin.rpc('desk_activity', { p_key_hash: keyHash, p_unlock: nullableArg(readUnlock(req)) });
    return error ? refusal(error) : createSuccessResponse({ open: true });
});
