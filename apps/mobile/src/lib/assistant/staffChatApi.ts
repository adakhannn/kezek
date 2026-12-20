import { ApiError } from '@shared-client/api';
import type { StaffChatInbox, StaffChatThread } from '@shared-client/clientChat';

import { apiRequest } from '../api';

/**
 * «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7): the client's side under the salon's slug, the team's side under
 * /api/client-chats. The server decides who may read and answer.
 */
type ThreadAnswer = { thread?: StaffChatThread | null };
const own = (slug: string) => `/api/public/salons/${encodeURIComponent(slug)}/assistant/staff`;
const team = (threadId: string) => `/api/client-chats/${encodeURIComponent(threadId)}`;
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const staffChatKeys = {
    own: (slug: string, userId: string | null) => ['staff-chat', slug, userId ?? 'guest'] as const,
    inbox: (bizId: string) => ['client-chats', bizId] as const,
    thread: (threadId: string) => ['client-chats', 'thread', threadId] as const,
};

async function threadOf(path: string, init?: RequestInit): Promise<StaffChatThread> {
    const json = await apiRequest<ThreadAnswer>(path, init);
    if (!json?.thread) throw new Error('STAFF_CHAT_INVALID_ANSWER');
    return json.thread;
}

export const readOwnStaffChat = async (slug: string): Promise<StaffChatThread | null> => (await apiRequest<ThreadAnswer>(own(slug)))?.thread ?? null;
export const callStaff = (slug: string, text: string, history: { role: 'user' | 'assistant'; content: string }[]) => threadOf(own(slug), post({ text, history }));
export const writeToStaff = (slug: string, text: string) => threadOf(`${own(slug)}/messages`, post({ text }));
export const leaveStaffChat = async (slug: string): Promise<void> => { await apiRequest(`${own(slug)}/close`, post({})); };

export async function readClientChats(bizId: string): Promise<StaffChatInbox> {
    const json = await apiRequest<StaffChatInbox>(`/api/client-chats?biz=${encodeURIComponent(bizId)}`);
    if (!Array.isArray(json?.threads)) throw new Error('CLIENT_CHATS_INVALID_ANSWER');
    return json;
}
export const readClientChat = (threadId: string) => threadOf(team(threadId));
export const answerClient = (threadId: string, text: string) => threadOf(`${team(threadId)}/messages`, post({ text }));
export const finishClientChat = (threadId: string) => threadOf(`${team(threadId)}/close`, post({}));

/** The server's own words, when it answered with any. */
export function staffChatError(error: unknown): string | null {
    const message = error instanceof ApiError && error.status ? (error.details as { message?: unknown } | null)?.message : null;
    return typeof message === 'string' && message ? message : null;
}

/** What was said after the call, for the history of the bot: neighbours of one side become one message. */
export function staffTalkForBot(thread: StaffChatThread, person: string): { role: 'user' | 'assistant'; content: string }[] {
    const talk: { role: 'user' | 'assistant'; content: string }[] = [];
    for (const message of thread.messages.filter((one) => !one.before_call)) {
        const role = message.author === 'client' ? 'user' as const : 'assistant' as const;
        const content = role === 'user' ? message.text : `${person}: ${message.text}`;
        const last = talk.at(-1);
        if (last?.role === role) last.content += `\n${content}`;
        else talk.push({ role, content });
    }
    return talk;
}
