'use client';

import { STAFF_CHAT_LIMITS, staffChatLastAt, staffChatListLastAt, staffChatPollMs, type StaffChatInbox, type StaffChatThread } from '@shared-client/clientChat';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { StaffChatMessages, staffChatTime } from './StaffChatMessages';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';

/**
 * «Сообщения»: the conversations clients handed over from the booking chat (docs/assistant/ASSISTANT.md §v7), for the owner and
 * the admins (/dashboard/messages) and the administrators (/administrator/messages). The server decides who may read what.
 */
export function ClientChatsInbox({ bizId, initialThreadId = null }: { bizId: string; initialThreadId?: string | null }) {
    const { t, locale } = useLanguage();
    const [inbox, setInbox] = useState<StaffChatInbox | null>(null);
    const [listFailed, setListFailed] = useState(false);
    const [threadId, setThreadId] = useState<string | null>(initialThreadId);
    const [thread, setThread] = useState<StaffChatThread | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const turn = useRef(0);
    const endRef = useRef<HTMLDivElement | null>(null);

    const listLastAt = useRef<string | null>(null);
    const readList = useCallback(async () => {
        try {
            const response = await fetch(`/api/client-chats?biz=${encodeURIComponent(bizId)}`, { cache: 'no-store' });
            const json = (await response.json().catch(() => null)) as StaffChatInbox | null;
            if (response.ok && json && Array.isArray(json.threads)) {
                listLastAt.current = staffChatListLastAt(json.threads);
                setInbox(json);
            }
            setListFailed(!response.ok);
        } catch {
            setListFailed(true);
        }
    }, [bizId]);

    // Slower while nothing moves (staffChatPollMs): each poll is a paid call of the website.
    useEffect(() => {
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const tick = async (first: boolean) => {
            if (first || !document.hidden) await readList();
            if (!stopped) timer = setTimeout(() => void tick(false), staffChatPollMs('list', listLastAt.current));
        };
        timer = setTimeout(() => void tick(true), 0);
        return () => { stopped = true; clearTimeout(timer); };
    }, [readList]);

    // An open conversation asks for news, slower while nobody writes; an ended one does not change.
    const threadLastAt = useRef<string | null>(null);
    useEffect(() => {
        if (!threadId) return undefined;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const read = async (first: boolean) => {
            if (first || !document.hidden) {
                turn.current += 1;
                const mine = turn.current;
                try {
                    const response = await fetch(`/api/client-chats/${threadId}`, { cache: 'no-store' });
                    const json = (await response.json().catch(() => null)) as { thread?: StaffChatThread; message?: string } | null;
                    if (stopped) return;
                    if (mine === turn.current) {
                        if (response.ok && json?.thread) {
                            threadLastAt.current = staffChatLastAt(json.thread);
                            setThread(json.thread);
                            if (json.thread.status !== 'open') return;
                        } else if (first) setError(json?.message || t('clientChat.staff.failed'));
                    }
                } catch {
                    if (!stopped && first) setError(t('clientChat.staff.failed'));
                }
            }
            if (!stopped) timer = setTimeout(() => void read(false), staffChatPollMs('thread', threadLastAt.current));
        };
        threadLastAt.current = null;
        void read(true);
        return () => { stopped = true; clearTimeout(timer); };
    }, [t, threadId]);

    const count = thread?.messages.length ?? 0;
    useEffect(() => { if (count) endRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [count]);

    const open = (id: string | null) => {
        turn.current += 1;
        setThreadId(id);
        setThread(null);
        setText('');
        setError(null);
    };

    async function act(path: 'messages' | 'close', body: unknown): Promise<boolean> {
        if (!threadId || busy) return false;
        turn.current += 1;
        setBusy(true);
        setError(null);
        try {
            const response = await fetch(`/api/client-chats/${threadId}/${path}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            });
            const json = (await response.json().catch(() => null)) as { thread?: StaffChatThread; message?: string } | null;
            if (response.ok && json?.thread) {
                turn.current += 1;
                threadLastAt.current = staffChatLastAt(json.thread);
                setThread(json.thread);
                void readList();
                return true;
            }
            setError(json?.message || t('clientChat.staff.failed'));
        } catch {
            setError(t('clientChat.staff.failed'));
        } finally {
            setBusy(false);
        }
        return false;
    }

    async function reply(event?: FormEvent) {
        event?.preventDefault();
        const message = text.trim();
        if (message && await act('messages', { text: message })) setText('');
    }

    if (!inbox) return listFailed ? <AlertBanner variant="danger" message={t('clientChat.staff.failed')} compact /> : null;
    const client = (name: string | null | undefined) => name || t('clientChat.staff.client');

    return (
        <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]" data-testid="client-chats">
            <div className={`space-y-2 ${threadId ? 'hidden lg:block' : ''}`}>
                {!inbox.enabled ? <p className="type-caption text-[var(--text-secondary)]" data-testid="client-chats-off">{t('clientChat.staff.off')}</p> : null}
                {inbox.threads.length === 0 ? (
                    <EmptyState compact title={t('clientChat.staff.emptyTitle')} description={t('clientChat.staff.emptyText')} />
                ) : inbox.threads.map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => open(item.id)}
                        aria-current={item.id === threadId ? 'true' : undefined}
                        className={`block w-full rounded-[var(--radius-card)] border border-[var(--border-subtle)] p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${item.id === threadId ? 'bg-[var(--selected-fill)]' : 'bg-[var(--surface-card)] hover:bg-[var(--surface-raised)]'}`}
                        data-testid="client-chats-item"
                    >
                        <span className="flex items-baseline justify-between gap-2">
                            <span className={`truncate text-[var(--text-primary)] ${item.waiting ? 'font-semibold' : ''}`}>{client(item.client_name)}</span>
                            <span className="type-caption shrink-0 text-[var(--text-muted)]">{staffChatTime(item.last_at, locale)}</span>
                        </span>
                        <span className="type-caption mt-1 block truncate text-[var(--text-secondary)]">{item.preview}</span>
                        <span className="type-caption mt-1 block text-[var(--text-muted)]">
                            {item.status === 'closed' ? t('clientChat.staff.statusClosed') : item.waiting ? t('clientChat.staff.statusWaiting') : t('clientChat.staff.statusAnswered')}
                        </span>
                    </button>
                ))}
            </div>
            {threadId ? (
                <section className="min-w-0 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4" aria-label={client(thread?.client_name)} data-testid="client-chats-thread">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="type-section-title text-[var(--text-primary)]">{client(thread?.client_name)}</h2>
                        <div className="flex gap-2">
                            <Button size="sm" variant="ghost" className="lg:hidden" onClick={() => open(null)}>{t('clientChat.staff.toList')}</Button>
                            {thread?.status === 'open' ? (
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act('close', {})} data-testid="client-chats-close">{t('clientChat.staff.finish')}</Button>
                            ) : null}
                        </div>
                    </div>
                    {thread ? (
                        <div className="mt-3 max-h-[60vh] space-y-3 overflow-y-auto" aria-live="polite">
                            {thread.messages.some((message) => message.before_call) ? (
                                <p className="type-caption text-[var(--text-muted)]">{t('clientChat.staff.botPart')}</p>
                            ) : null}
                            <StaffChatMessages messages={thread.messages} side="staff" />
                            <div ref={endRef} />
                        </div>
                    ) : null}
                    {error ? <AlertBanner variant="danger" message={error} compact className="mt-3" /> : null}
                    {thread?.status === 'closed' ? (
                        <p className="type-caption mt-3 text-[var(--text-secondary)]" data-testid="client-chats-ended">
                            {thread.closed_by === 'client' ? t('clientChat.staff.endedByClient') : thread.closed_by === 'auto' ? t('clientChat.staff.endedAuto') : t('clientChat.staff.endedByTeam')}
                        </p>
                    ) : thread ? (
                        <form onSubmit={(event) => void reply(event)} className="mt-3 flex items-end gap-2">
                            <textarea
                                value={text}
                                onChange={(event) => setText(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' && !event.shiftKey) {
                                        event.preventDefault();
                                        void reply();
                                    }
                                }}
                                rows={2}
                                maxLength={STAFF_CHAT_LIMITS.maxMessageChars}
                                placeholder={t('clientChat.staff.replyPlaceholder')}
                                aria-label={t('clientChat.staff.replyPlaceholder')}
                                className="min-h-11 flex-1 resize-none rounded-[var(--radius-control)] border border-[var(--border-default,var(--border-subtle))] bg-[var(--surface-card)] px-3 py-2 text-[var(--text-primary)]"
                                data-testid="client-chats-input"
                            />
                            <Button type="submit" disabled={busy || !text.trim()} data-testid="client-chats-send">{t('clientChat.send')}</Button>
                        </form>
                    ) : null}
                </section>
            ) : null}
        </div>
    );
}
