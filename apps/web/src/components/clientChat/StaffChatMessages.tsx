'use client';

import type { StaffChatMessage } from '@shared-client/clientChat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ChatText } from '@/components/ChatText';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/** «14:05» today, «18 дек., 14:05» earlier: the reader's own clock. */
export function staffChatTime(at: string, locale: string, now = new Date()): string {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return '';
    const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
    return date.toDateString() === now.toDateString() ? time : `${formatLocalizedDate(date, locale, { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * The messages of a conversation with the people of a business (docs/assistant/ASSISTANT.md §v7). side: whose screen it is, so
 * their own messages are on the right. What was said to the bot before stays above a line; the team also sees who answered.
 */
export function StaffChatMessages({ messages, side }: { messages: StaffChatMessage[]; side: 'client' | 'staff' }) {
    const { t, locale } = useLanguage();
    const firstLive = messages.findIndex((message) => !message.before_call);
    return (
        <>
            {messages.map((message, index) => {
                const own = side === 'client' ? message.author === 'client' : message.author === 'staff';
                const author = message.author === 'assistant' ? t('clientChat.staff.bot')
                    : message.author === 'staff' ? (message.name || t('clientChat.staff.person'))
                        : side === 'client' ? t('clientChat.you') : t('clientChat.staff.client');
                return (
                    <div key={message.id}>
                        {index === firstLive && index > 0 ? (
                            <p className="kz-type-caption my-3 border-t border-[var(--border-subtle)] pt-2 text-center text-[var(--text-muted)]">{t('clientChat.staff.called')}</p>
                        ) : null}
                        <div className={own ? 'flex justify-end' : ''} data-testid="staff-chat-message" data-author={message.author}>
                            <div className={`max-w-[85%] rounded-[var(--radius-card)] px-3 py-2 text-[var(--text-primary)] ${own ? 'bg-[var(--accent-soft,var(--surface-raised))]' : 'w-fit bg-[var(--surface-raised)]'}`}>
                                <p className="kz-type-caption text-[var(--text-muted)]">{author} · {staffChatTime(message.at, locale)}</p>
                                {message.author === 'assistant' ? <ChatText text={message.text} /> : <p className="whitespace-pre-wrap break-words">{message.text}</p>}
                            </div>
                        </div>
                    </div>
                );
            })}
        </>
    );
}
