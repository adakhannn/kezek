import type { StaffChatInbox, StaffChatThread } from '@shared-client/clientChat';

import { isDeletedClientName } from '@/lib/clientCard/clientCardTypes';
import { logError } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The database side of «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7, migration 20261231390000): service-role functions that
 * check who may read and answer themselves. A failure is a kind, never a thrown error; texts are never logged.
 */
export type ClientChatFailure = 'forbidden' | 'not_found' | 'disabled' | 'closed' | 'limit' | 'invalid' | 'unavailable';
export type ClientChatResult<T> = { ok: true; data: T } | { ok: false; reason: ClientChatFailure };

const REASONS: Array<[string, ClientChatFailure]> = [
    ['CLIENT_CHAT_FORBIDDEN', 'forbidden'],
    ['CLIENT_ASSISTANT_FORBIDDEN', 'forbidden'],
    ['CLIENT_CHAT_NOT_FOUND', 'not_found'],
    ['CLIENT_CHAT_DISABLED', 'disabled'],
    ['CLIENT_CHAT_CLOSED', 'closed'],
    ['CLIENT_CHAT_LIMIT', 'limit'],
    ['CLIENT_CHAT_ARGUMENT_INVALID', 'invalid'],
];

type RpcName = `client_chat_${string}`;
/** One caller for every function here: the generated overloads are too many to infer through a union of names. */
type LooseRpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> };

async function call<T>(admin: DbRpcClient, name: RpcName, args: Record<string, unknown>): Promise<ClientChatResult<T>> {
    try {
        const { data, error } = await (admin as unknown as LooseRpc).rpc(name, args);
        if (!error) return { ok: true, data: data as T };
        const reason = REASONS.find(([code]) => (error.message ?? '').includes(code))?.[1];
        if (reason) return { ok: false, reason };
        logError('ClientChat', `${name} failed`, { code: error.code ?? null });
    } catch (error) {
        logError('ClientChat', `${name} threw`, { name: error instanceof Error ? error.name : typeof error });
    }
    return { ok: false, reason: 'unavailable' };
}

/** What the salon page shows of it; null when it could not be read (a database without the migration too). */
export async function readStaffChatStatus(admin: DbRpcClient, bizId: string, clientId: string | null): Promise<{ enabled: boolean; open: boolean } | null> {
    const result = await call<{ enabled?: unknown; open?: unknown } | null>(admin, 'client_chat_status', { p_biz: bizId, p_client: clientId });
    return result.ok ? { enabled: result.data?.enabled === true, open: result.data?.open === true } : null;
}

export const startStaffChat = (admin: DbRpcClient, bizId: string, clientId: string, text: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    call<StaffChatThread>(admin, 'client_chat_start', { p_biz: bizId, p_client: clientId, p_text: text, p_history: history });
/** The same conversation from Telegram: the answers of the team are sent there (clientChatNotices). Migration 20261231440000. */
export const startTelegramStaffChat = (admin: DbRpcClient, bizId: string, clientId: string, text: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    call<{ id: string }>(admin, 'client_chat_telegram_start', { p_biz: bizId, p_client: clientId, p_text: text, p_history: history });
export async function telegramStaffChatOpen(admin: DbRpcClient, bizId: string, clientId: string): Promise<boolean> {
    const result = await call<boolean>(admin, 'client_chat_telegram_open', { p_biz: bizId, p_client: clientId });
    return result.ok && result.data === true;
}
export const readOwnStaffChat = (admin: DbRpcClient, bizId: string, clientId: string) =>
    call<StaffChatThread | null>(admin, 'client_chat_read_own', { p_biz: bizId, p_client: clientId });
export const sendAsClient = (admin: DbRpcClient, bizId: string, clientId: string, text: string) =>
    call<StaffChatThread>(admin, 'client_chat_client_send', { p_biz: bizId, p_client: clientId, p_text: text });
export const closeAsClient = (admin: DbRpcClient, bizId: string, clientId: string) =>
    call<boolean>(admin, 'client_chat_client_close', { p_biz: bizId, p_client: clientId });

/** The marker the database writes over a deleted name is not a name: the screens say «Клиент». */
const withName = <T extends { client_name?: string | null }>(one: T): T => (isDeletedClientName(one.client_name) ? { ...one, client_name: null } : one);
async function callNamed(admin: DbRpcClient, name: RpcName, args: Record<string, unknown>): Promise<ClientChatResult<StaffChatThread>> {
    const result = await call<StaffChatThread>(admin, name, args);
    return result.ok && result.data ? { ok: true, data: withName(result.data) } : result;
}

export async function readInbox(admin: DbRpcClient, actorId: string, bizId: string): Promise<ClientChatResult<StaffChatInbox>> {
    const result = await call<StaffChatInbox>(admin, 'client_chat_inbox', { p_actor: actorId, p_biz: bizId });
    return result.ok && result.data?.threads ? { ok: true, data: { ...result.data, threads: result.data.threads.map(withName) } } : result;
}
export const readThread = (admin: DbRpcClient, actorId: string, threadId: string) =>
    callNamed(admin, 'client_chat_read', { p_actor: actorId, p_thread: threadId });
export const sendAsStaff = (admin: DbRpcClient, actorId: string, threadId: string, text: string) =>
    callNamed(admin, 'client_chat_staff_send', { p_actor: actorId, p_thread: threadId, p_text: text });
export const closeAsStaff = (admin: DbRpcClient, actorId: string, threadId: string) =>
    callNamed(admin, 'client_chat_staff_close', { p_actor: actorId, p_thread: threadId });

/** The owner's switch; null when it could not be read. */
export async function readStaffChatSwitch(admin: DbRpcClient, bizId: string, actorId: string): Promise<{ enabled: boolean } | null> {
    const result = await call<{ enabled?: unknown } | null>(admin, 'client_chat_settings', { p_biz: bizId, p_actor: actorId });
    return result.ok ? { enabled: result.data?.enabled === true } : null;
}
export const setStaffChatEnabled = (admin: DbRpcClient, bizId: string, actorId: string, enabled: boolean) =>
    call<{ enabled: boolean }>(admin, 'client_chat_set_enabled', { p_biz: bizId, p_actor: actorId, p_enabled: enabled });
