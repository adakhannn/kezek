import 'server-only';

import { z } from 'zod';

import { deviceRoute, readUnlock, receptionRoute } from './access';
import { clearClaim, clearDeviceKey, hashCode, hashKey, keyOfClaim, newCode, newKey, readClaim, readDeviceKey, setClaim, setDeviceKey } from './device';
import { tellOwnersSoon } from './ownerNotice';
import { secretLabel, verifyPin } from './pin';
import { PIN_PATTERN } from './pinRules';
import { refusal } from './refusals';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg } from '@/lib/supabaseTypes';
import { uuidSchema } from '@/lib/validation/schemas';

/** The laptop before anybody has opened it: connecting, the closed screen, the PIN. */
const m = serverReceptionRu;
const PAIR_LIMIT = { maxRequests: 10, windowMs: 60_000 };
const PIN_LIMIT = { maxRequests: 60, windowMs: 60_000 };

/** POST /api/reception/session: what this laptop is. Once a day the answer brings it a new key. */
export const runDeskSession = (req: Request) => receptionRoute(req, 'ReceptionSession', '/api/reception/session', async (secret) => {
    const key = readDeviceKey(req);
    if (!key) return createSuccessResponse({ status: 'none' });
    const next = newKey();
    const { data, error } = await getServiceClient().rpc('desk_session', { p_key_hash: hashKey(key), p_next_hash: hashKey(next), p_label: secretLabel(secret) });
    if (error) return refusal(error);
    const { rotate, tell, ...session } = data as unknown as { status: string; rotate?: boolean; tell?: boolean };
    const response = createSuccessResponse(session);
    if (rotate) setDeviceKey(response, next);
    if (session.status === 'none' || session.status === 'disconnected') clearDeviceKey(response);
    // Also a letter that did not leave before: a closed laptop asks every five minutes.
    if (tell) tellOwnersSoon();
    return response;
});

/** POST /api/reception/pair: the code for the owner. The laptop keeps a secret of its own, so the code alone connects nothing else. */
export const runDeskPair = (req: Request) => receptionRoute(req, 'ReceptionPair', '/api/reception/pair', async (secret) => {
    const [code, claim] = [newCode(), newKey()];
    const { data, error } = await getServiceClient().rpc('desk_pair_start', { p_claim_hash: hashKey(claim), p_code_hash: hashCode(code, secret) });
    if (error) return refusal(error);
    const response = createSuccessResponse({ code, expires_at: (data as unknown as { expires_at: string }).expires_at });
    setClaim(response, claim);
    return response;
}, PAIR_LIMIT);

/** POST /api/reception/pair/claim: whether the owner has agreed; then the laptop gets its key. */
export const runDeskClaim = (req: Request) => receptionRoute(req, 'ReceptionClaim', '/api/reception/pair/claim', async (secret) => {
    const claim = readClaim(req);
    if (!claim) return createSuccessResponse({ status: 'expired' });
    const key = keyOfClaim(claim, secret);
    const { data, error } = await getServiceClient().rpc('desk_pair_claim', { p_claim_hash: hashKey(claim), p_key_hash: hashKey(key) });
    if (error) return refusal(error);
    const response = createSuccessResponse({ status: data });
    // The claim stays for a repeat after a lost answer; it opens nothing but this laptop's own key, and it ends by itself.
    if (data === 'connected') { setDeviceKey(response, key); tellOwnersSoon(); }
    if (data === 'expired') clearClaim(response);
    return response;
});

/** GET /api/reception/day?day=: the closed screen. No names, services or numbers of clients. */
export const runDeskLockedDay = (req: Request) => deviceRoute(req, 'ReceptionDay', '/api/reception/day', async ({ admin, keyHash }) => {
    const day = new URL(req.url).searchParams.get('day') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return refusal({ message: 'DESK_DAY' });
    const { data, error } = await admin.rpc('desk_locked_day', { p_key_hash: keyHash, p_day: day });
    if (error) return refusal(error.code?.startsWith('22') ? { message: 'DESK_DAY' } : error);
    return createSuccessResponse(data as unknown as Record<string, unknown>);
});

const unlockSchema = z.object({ user_id: uuidSchema, pin: z.string().regex(PIN_PATTERN) }).strict();
type Attempt = { status: 'check'; unlock: string; biz_id: string; pin_hash: string } | { status: 'person' | 'none' | 'renew' | 'closed' | 'blocked' } | { status: 'paused'; until: string };
type Outcome = { status: 'open'; unlock: string; name: string | null; missed: number } | { status: 'wrong'; left: number } | { status: 'person' | 'none' | 'closed' | 'blocked' } | { status: 'paused'; until: string };

function pinAnswer(outcome: Attempt | Outcome) {
    if (outcome.status === 'blocked') tellOwnersSoon();
    switch (outcome.status) {
        case 'open': return createSuccessResponse({ unlock: outcome.unlock, name: outcome.name, missed: outcome.missed });
        case 'wrong': return createErrorResponse('desk_pin_wrong', m['server.reception.pinWrong'].replace('{left}', String(outcome.left)), { left: outcome.left }, 403);
        case 'paused': return createErrorResponse('desk_pin_paused', m['server.reception.pinPaused'], { until: outcome.until }, 403);
        case 'closed': return createErrorResponse('desk_pin_closed', m['server.reception.pinClosed'], undefined, 403);
        case 'blocked': return createErrorResponse('desk_blocked', m['server.reception.blocked'], undefined, 403);
        case 'renew': return createErrorResponse('desk_pin_renew', m['server.reception.pinRenew'], undefined, 403);
        case 'none': return createErrorResponse('desk_pin_none', m['server.reception.pinNone'], undefined, 403);
        default: return createErrorResponse('desk_person', m['server.reception.personGone'], undefined, 403);
    }
}

/** POST /api/reception/unlock. The attempt is counted and committed first; only then the PIN is compared; the result is told to the database. */
export const runDeskUnlock = (req: Request) => deviceRoute(req, 'ReceptionUnlock', '/api/reception/unlock', async ({ admin, keyHash, secret }) => {
    // Not validateRequest: its answer names the field that was wrong, and here that is a PIN.
    const body = unlockSchema.safeParse(await req.json().catch(() => null));
    if (!body.success) return createErrorResponse('validation', m['server.reception.pinFormat'], undefined, 400);
    const { data, error } = await admin.rpc('desk_pin_attempt', { p_key_hash: keyHash, p_user: body.data.user_id, p_label: secretLabel(secret) });
    if (error) return refusal(error);
    const attempt = data as unknown as Attempt;
    if (attempt.status !== 'check') return pinAnswer(attempt);
    const right = await verifyPin(body.data.pin, attempt.pin_hash, { bizId: attempt.biz_id, userId: body.data.user_id }, secret);
    const result = await admin.rpc('desk_pin_result', { p_key_hash: keyHash, p_unlock: attempt.unlock, p_ok: right });
    if (result.error) return refusal(result.error);
    return pinAnswer(result.data as unknown as Outcome);
}, PIN_LIMIT);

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
