'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { ClientPinnedItem } from '@/lib/clientCard/clientCardTypes';

/** The «Важно» mark of a booking row or a calendar pill: an icon only, the text is in the details (client card step 2). */
export function ImportantBadge({ className }: { className?: string }) {
    const { t } = useLanguage();
    const label = t('clients.important.label', 'Есть важная заметка о клиенте');
    return (
        <span
            role="img"
            aria-label={label}
            title={label}
            data-testid="client-important-badge"
            className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--status-warning-soft)] text-[var(--status-warning)] ${className ?? ''}`}
        >
            <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round">
                <path d="M12 6v8" />
                <path d="M12 18h.01" />
            </svg>
        </span>
    );
}

/** Booking details: the pinned notes' texts under «Важно о клиенте». */
export function ImportantNotesText({ notes, className }: { notes: ClientPinnedItem['notes'] | undefined; className?: string }) {
    const { t } = useLanguage();
    if (!notes || notes.length === 0) return null;
    return (
        <div
            data-testid="client-important-notes"
            className={`rounded-[var(--radius-md)] border border-[var(--status-warning)] bg-[var(--status-warning-soft)] px-3 py-2 ${className ?? ''}`}
        >
            <p className="type-caption font-semibold text-[var(--status-warning)]">{t('clients.important.title', 'Важно о клиенте')}</p>
            <ul className="mt-1 space-y-1">
                {notes.map((note) => (
                    <li key={note.id} className="whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{note.body}</li>
                ))}
            </ul>
        </div>
    );
}
