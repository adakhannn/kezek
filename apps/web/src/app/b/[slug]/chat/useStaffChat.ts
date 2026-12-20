'use client';

import { STAFF_CHAT_LIMITS, staffChatLastAt, staffChatPollMs, type StaffChatThread } from '@shared-client/clientChat';
import { useCallback, useEffect, useRef, useState } from 'react';

type Answer = { thread?: StaffChatThread | null; message?: string } | null;

/**
 * The client's conversation with the people of the business (docs/assistant/ASSISTANT.md §v7): read when the chat opens and
 * every few seconds while it is open on the screen. A failed poll is silent, a failed action says why.
 */
export function useStaffChat({ base, active, locale, failedText }: { base: string; active: boolean; locale: string; failedText: string }) {
    const url = `${base}/staff`;
    const [thread, setThread] = useState<StaffChatThread | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Only the answer to the latest request is shown: a slow poll never puts an older conversation back. */
    const turn = useRef(0);

    const request = useCallback(async (path: string, body?: unknown): Promise<{ ok: boolean; json: Answer; latest: boolean }> => {
        turn.current += 1;
        const mine = turn.current;
        const response = await fetch(`${url}${path}`, body === undefined
            ? { cache: 'no-store', headers: { 'x-kezek-locale': locale } }
            : { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-kezek-locale': locale }, body: JSON.stringify(body) });
        const json = (await response.json().catch(() => null)) as Answer;
        return { ok: response.ok, json, latest: mine === turn.current };
    }, [locale, url]);

    const act = useCallback(async (path: string, body: unknown): Promise<boolean> => {
        setBusy(true);
        setError(null);
        try {
            const { ok, json } = await request(path, body);
            if (ok) {
                if (json?.thread) setThread(json.thread);
                return true;
            }
            setError(json?.message || failedText);
        } catch {
            setError(failedText);
        } finally {
            setBusy(false);
        }
        return false;
    }, [failedText, request]);

    const status = thread?.status ?? null;
    useEffect(() => {
        if (!active) return undefined;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let lastAt: string | null = null;
        const read = async (first: boolean) => {
            if (first || !document.hidden) {
                try {
                    const { ok, json, latest } = await request('');
                    const next = json?.thread ?? null;
                    if (ok && next) lastAt = staffChatLastAt(next);
                    // A conversation that ended and was read is history: the bot answers again.
                    if (!stopped && ok && latest) setThread((shown) => (next && (next.status === 'open' || next.unread || shown?.id === next.id) ? next : null));
                } catch {
                    // The next poll asks again.
                }
            }
            if (!stopped && status === 'open') timer = setTimeout(() => void read(false), staffChatPollMs('thread', lastAt));
        };
        void read(true);
        return () => { stopped = true; clearTimeout(timer); };
    }, [active, request, status]);

    return {
        thread, busy, error,
        call: (text: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
            act('', { text, history: history.slice(-STAFF_CHAT_LIMITS.maxHistoryMessages) }),
        send: (text: string) => act('/messages', { text }),
        /** Back to the bot: an open conversation is closed first. */
        leave: async () => {
            if (status === 'open' && !(await act('/close', {}))) return false;
            turn.current += 1;
            setThread(null);
            return true;
        },
    };
}

/** What was said after the call, for the history of the bot: neighbours of one side become one message. */
export function staffTalkForBot(thread: StaffChatThread, person: string): Array<{ role: 'user' | 'assistant'; content: string }> {
    const talk: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const message of thread.messages.filter((one) => !one.before_call)) {
        const role = message.author === 'client' ? 'user' as const : 'assistant' as const;
        const content = role === 'user' ? message.text : `${person}: ${message.text}`;
        const last = talk.at(-1);
        if (last?.role === role) last.content += `\n${content}`;
        else talk.push({ role, content });
    }
    return talk;
}
