import { STAFF_CHAT_LIMITS } from '@shared-client/clientChat';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import {
    closeAsClient, closeAsStaff, readInbox, readOwnStaffChat, readThread, sendAsClient, sendAsStaff, startStaffChat,
    type ClientChatFailure, type ClientChatResult,
} from './clientChatService';

import { serverClientAssistantRu as M } from '@/app/_components/i18n/dictionaries/serverClientAssistant.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { scheduleClientChatNotices } from '@/lib/notifications/clientChatNotices';
import { checkMemoryRateLimits, checkVerifiedUserRateLimits } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParam } from '@/lib/routeParams';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7, docs/api/BOOKING_AND_CATALOG.md):
 *   the client, signed in (cookie or the app's Bearer token), the business from the page slug:
 *     GET  /api/public/salons/[slug]/assistant/staff            the own conversation {thread | null}; reading marks answers as read;
 *     POST /api/public/salons/[slug]/assistant/staff            {text, history?}: call a person;
 *     POST /api/public/salons/[slug]/assistant/staff/messages   {text};
 *     POST /api/public/salons/[slug]/assistant/staff/close      back to the bot;
 *   the team (the owner, an admin, an administrator of an open branch; the database checks it):
 *     GET  /api/client-chats?biz=…                              the list;
 *     GET  /api/client-chats/[id]                               one conversation;
 *     POST /api/client-chats/[id]/messages                      {text};
 *     POST /api/client-chats/[id]/close.
 */
const MINUTE = 60_000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Reads: an open conversation asks every 5 s, maybe on two devices. Writes: typing by hand. */
const BUDGET = { read: 60, write: 15 } as const;
/** An open page repeats its reads by itself, so they are counted in memory. A whole salon shares one address. */
const SALON_READS = { maxRequests: 600, windowMs: MINUTE };

const text = z.string().trim().min(1).max(STAFF_CHAT_LIMITS.maxMessageChars);
const messageSchema = z.object({ text }).strict();
const startSchema = z.object({
    text,
    history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(STAFF_CHAT_LIMITS.maxHistoryMessages).default([]),
}).strict();

const FAILURES: Record<ClientChatFailure, [string, keyof typeof M, number]> = {
    forbidden: ['forbidden', 'server.clientAssistant.staff.forbidden', 403],
    not_found: ['client_chat_not_found', 'server.clientAssistant.staff.notFound', 404],
    disabled: ['client_chat_disabled', 'server.clientAssistant.staff.disabled', 409],
    closed: ['client_chat_closed', 'server.clientAssistant.staff.closed', 409],
    limit: ['client_chat_limit', 'server.clientAssistant.staff.limit', 429],
    invalid: ['validation', 'server.clientAssistant.staff.invalid', 400],
    unavailable: ['service_unavailable', 'server.clientAssistant.staff.unavailable', 503],
};

function refuse(reason: ClientChatFailure): NextResponse {
    const [code, key, status] = FAILURES[reason];
    return createErrorResponse(code, M[key], undefined, status);
}

function answer<T>(result: ClientChatResult<T>, body: (data: T) => Record<string, unknown>): NextResponse {
    return result.ok ? createSuccessResponse(undefined, body(result.data)) : refuse(result.reason);
}

type Actor = { userId: string; admin: ReturnType<typeof getServiceClient> };

async function actorOf(req: Request, kind: keyof typeof BUDGET): Promise<Actor | NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'ClientChat');
    if (auth instanceof Response) return auth as NextResponse;
    const route = `/api/client-chats#${kind}` as const;
    const budget = { maxRequests: BUDGET[kind], windowMs: MINUTE };
    const limit = kind === 'read'
        ? checkMemoryRateLimits(req, route, SALON_READS, [{ ...budget, identifier: auth.user.id }])
        : await checkVerifiedUserRateLimits(req, route, auth.user.id, [budget]);
    if (!limit.success) {
        return limit.unavailable ? refuse('unavailable')
            : createErrorResponse('rate_limit', M['server.clientAssistant.staff.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }
    return { userId: auth.user.id, admin: getServiceClient() };
}

async function clientScope(req: Request, context: unknown, kind: keyof typeof BUDGET): Promise<(Actor & { bizId: string }) | NextResponse> {
    const slug = await getRouteParam(context, 'slug');
    if (!slug || !SLUG.test(slug)) return refuse('not_found');
    const actor = await actorOf(req, kind);
    if (actor instanceof Response) return actor;
    const { data, error } = await createSupabaseAnonClient().from('businesses').select('id').eq('slug', slug).eq('is_approved', true).limit(1).maybeSingle();
    if (error) return refuse('unavailable');
    return data?.id ? { ...actor, bizId: data.id } : refuse('not_found');
}

async function threadScope(req: Request, context: unknown, kind: keyof typeof BUDGET): Promise<(Actor & { threadId: string }) | NextResponse> {
    const threadId = await getRouteParam(context, 'id');
    if (!threadId || !UUID.test(threadId)) return refuse('not_found');
    const actor = await actorOf(req, kind);
    return actor instanceof Response ? actor : { ...actor, threadId };
}

const bodyOf = (req: Request) => req.json().catch(() => undefined) as Promise<unknown>;

// ---------------------------------------------------------------- the client

export async function runOwnStaffChatHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await clientScope(req, context, 'read');
    if (scope instanceof Response) return scope;
    return answer(await readOwnStaffChat(scope.admin, scope.bizId, scope.userId), (thread) => ({ thread: thread ?? null }));
}

export async function runStaffChatStartHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await clientScope(req, context, 'write');
    if (scope instanceof Response) return scope;
    const parsed = startSchema.safeParse(await bodyOf(req));
    if (!parsed.success) return refuse('invalid');
    const result = await startStaffChat(scope.admin, scope.bizId, scope.userId, parsed.data.text, parsed.data.history);
    if (result.ok) scheduleClientChatNotices();
    return answer(result, (thread) => ({ thread }));
}

export async function runStaffChatClientMessageHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await clientScope(req, context, 'write');
    if (scope instanceof Response) return scope;
    const parsed = messageSchema.safeParse(await bodyOf(req));
    if (!parsed.success) return refuse('invalid');
    const result = await sendAsClient(scope.admin, scope.bizId, scope.userId, parsed.data.text);
    if (result.ok) scheduleClientChatNotices();
    return answer(result, (thread) => ({ thread }));
}

export async function runStaffChatClientCloseHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await clientScope(req, context, 'write');
    if (scope instanceof Response) return scope;
    return answer(await closeAsClient(scope.admin, scope.bizId, scope.userId), () => ({ closed: true }));
}

// ---------------------------------------------------------------- the team

export async function runClientChatInboxHttp(req: Request): Promise<NextResponse> {
    const bizId = new URL(req.url).searchParams.get('biz');
    if (!bizId || !UUID.test(bizId)) return refuse('invalid');
    const actor = await actorOf(req, 'read');
    if (actor instanceof Response) return actor;
    return answer(await readInbox(actor.admin, actor.userId, bizId), (inbox) => ({ ...inbox }));
}

export async function runClientChatThreadHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await threadScope(req, context, 'read');
    if (scope instanceof Response) return scope;
    return answer(await readThread(scope.admin, scope.userId, scope.threadId), (thread) => ({ thread }));
}

export async function runClientChatReplyHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await threadScope(req, context, 'write');
    if (scope instanceof Response) return scope;
    const parsed = messageSchema.safeParse(await bodyOf(req));
    if (!parsed.success) return refuse('invalid');
    const sent = await sendAsStaff(scope.admin, scope.userId, scope.threadId, parsed.data.text);
    // A client who talks from Telegram gets the answer there at once.
    if (sent.ok) scheduleClientChatNotices();
    return answer(sent, (thread) => ({ thread }));
}

export async function runClientChatCloseHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await threadScope(req, context, 'write');
    if (scope instanceof Response) return scope;
    const closed = await closeAsStaff(scope.admin, scope.userId, scope.threadId);
    if (closed.ok) scheduleClientChatNotices();
    return answer(closed, (thread) => ({ thread }));
}
