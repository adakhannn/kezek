'use client';

import { useId, useState } from 'react';

import { createClientNote, deleteClientNote, updateClientNote, type ClientNoteWriteError } from './clientCardApi';
import { formatClientDay, formatClientVisitMoment } from './clientCardFormat';
import { notifyClientNotesChanged } from './usePinnedNotes';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CLIENT_NOTE_MAX_LENGTH, type ClientNote } from '@/lib/clientCard/clientCardTypes';

type Translate = (key: string, fallback?: string) => string;

/** Pinned first, then the newest: the order of the card's answer. */
export function sortClientNotes(notes: ClientNote[]): ClientNote[] {
    return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

function errorText(error: ClientNoteWriteError, t: Translate): string {
    switch (error) {
        case 'conflict': return t('clients.notes.error.conflict', 'Заметка изменилась, обновите.');
        case 'gone': return t('clients.notes.error.gone', 'Заметка уже удалена.');
        case 'forbidden': return t('clients.notes.error.forbidden', 'Изменять и удалять можно только свои заметки.');
        case 'badBooking': return t('clients.notes.error.badBooking', 'Эта запись не относится к этому клиенту.');
        case 'badBody': return t('clients.notes.tooLong', 'Не длиннее 1000 символов');
        default: return t('clients.notes.error.save', 'Не удалось сохранить заметку. Текст не потерян — попробуйте ещё раз.');
    }
}

type EditorProps = {
    initialBody: string;
    initialPinned: boolean;
    /** «К визиту {date}» checkbox, shown when the form can link the note to a visit. */
    visitLabel?: string | null;
    onSave: (value: { body: string; pinned: boolean; linkVisit: boolean }) => Promise<ClientNoteWriteError | null>;
    onCancel?: () => void;
    /** After a conflict: re-read the card (the typed text stays here). */
    onRefresh?: () => void;
    testId: string;
};

/** The note form: textarea with a 0/1000 counter, «Важно», the health warning; the typed text survives any error. */
function NoteEditor({ initialBody, initialPinned, visitLabel, onSave, onCancel, onRefresh, testId }: EditorProps) {
    const { t } = useLanguage();
    const id = useId();
    const [body, setBody] = useState(initialBody);
    const [pinned, setPinned] = useState(initialPinned);
    const [linkVisit, setLinkVisit] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<ClientNoteWriteError | null>(null);
    const length = body.trim().length;
    const tooLong = length > CLIENT_NOTE_MAX_LENGTH;
    const canSave = length > 0 && !tooLong && !saving;

    const save = async () => {
        if (!canSave) return;
        setSaving(true);
        setError(null);
        const failed = await onSave({ body: body.trim(), pinned, linkVisit: Boolean(visitLabel) && linkVisit });
        setSaving(false);
        if (failed) setError(failed);
    };

    return (
        <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3" data-testid={testId}>
            <label htmlFor={`${id}-body`} className="sr-only">{t('clients.notes.label', 'Текст заметки')}</label>
            <textarea
                id={`${id}-body`}
                value={body}
                onChange={(event) => { setBody(event.target.value); if (error === 'badBody') setError(null); }}
                rows={3}
                disabled={saving}
                placeholder={t('clients.notes.placeholder', 'Например, формула окрашивания или пожелания клиента')}
                aria-invalid={tooLong}
                aria-describedby={`${id}-counter ${id}-warning`}
                className="w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-sm text-[var(--text-primary)]">
                    <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} disabled={saving} />
                    {t('clients.notes.important', 'Важно')}
                </label>
                <span id={`${id}-counter`} className={`type-caption kz-tabular ${tooLong ? 'text-[var(--status-danger)]' : 'text-[var(--text-muted)]'}`} data-testid={`${testId}-counter`}>
                    {t('clients.notes.counter', '{count}/1000').replace('{count}', String(length))}
                    {tooLong ? <> · {t('clients.notes.tooLong', 'Не длиннее 1000 символов')}</> : null}
                </span>
            </div>
            {visitLabel ? (
                <label className="inline-flex items-center gap-2 text-sm text-[var(--text-primary)]">
                    <input type="checkbox" checked={linkVisit} onChange={(event) => setLinkVisit(event.target.checked)} disabled={saving} />
                    {visitLabel}
                </label>
            ) : null}
            <p id={`${id}-warning`} className="type-caption text-[var(--status-warning)]" data-testid={`${testId}-warning`}>
                {t('clients.notes.healthWarning', 'Не записывайте сведения о здоровье — аллергии, диагнозы, лекарства. Только предпочтения и детали услуги, например формулу окрашивания.')}
            </p>
            {error ? (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[var(--status-danger)]">
                    <span>{errorText(error, t)}</span>
                    {error === 'conflict' && onRefresh ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => { setError(null); onRefresh(); }}>
                            {t('clients.notes.refresh', 'Обновить')}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
                {onCancel ? (
                    <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>{t('clients.notes.cancel', 'Отмена')}</Button>
                ) : null}
                <Button type="button" size="sm" onClick={() => { void save(); }} disabled={!canSave} isLoading={saving}>
                    {t('clients.notes.save', 'Сохранить')}
                </Button>
            </div>
        </div>
    );
}

type Props = {
    bizId: string;
    clientKey: string;
    notes: ClientNote[];
    timezone: string;
    /** Start of each visit the card knows, for «к визиту {date}». */
    visitStarts: Map<string, string>;
    /** Opened from a booking: the form links the new note to it (the user can untick it). */
    linkBooking?: { id: string; startAt: string } | null;
    onNotesChange: (notes: ClientNote[]) => void;
    /** Re-read the notes from the server (after a conflict). */
    onRefresh: () => void;
};

/**
 * «Заметки» of the client card (client card step 2): pinned («Важно») first, author and date, «изменено», «к визиту»;
 * Изменить / Удалить per canEdit / canDelete; the add form. Note texts never go to analytics or logs.
 */
export function ClientNotesSection({ bizId, clientKey, notes, timezone, visitStarts, linkBooking, onNotesChange, onRefresh }: Props) {
    const { t, locale } = useLanguage();
    const [adding, setAdding] = useState(false);
    const [editing, setEditing] = useState<string | null>(null);
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState<{ id: string; error: ClientNoteWriteError } | null>(null);

    const replace = (next: ClientNote[]) => {
        onNotesChange(sortClientNotes(next));
        notifyClientNotesChanged();
    };

    const visitDay = (bookingId: string | null) => {
        if (!bookingId) return null;
        const startAt = visitStarts.get(bookingId) ?? (linkBooking?.id === bookingId ? linkBooking.startAt : null);
        return startAt ? formatClientDay(startAt, locale, timezone) : null;
    };

    const remove = async (note: ClientNote) => {
        setDeleting(true);
        setDeleteError(null);
        const result = await deleteClientNote({ bizId, noteId: note.id });
        setDeleting(false);
        if (result.ok || result.error === 'gone') {
            setConfirmDelete(null);
            replace(notes.filter((item) => item.id !== note.id));
            return;
        }
        setDeleteError({ id: note.id, error: result.error });
    };

    const linkLabel = linkBooking
        ? t('clients.notes.linkToVisit', 'К визиту {date}').replace('{date}', formatClientDay(linkBooking.startAt, locale, timezone))
        : null;

    return (
        <section data-testid="client-notes">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="type-label text-[var(--text-primary)]">{t('clients.notes.title', 'Заметки')}</h3>
                {!adding ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="client-notes-add">
                        {t('clients.notes.add', 'Добавить заметку')}
                    </Button>
                ) : null}
            </div>

            {adding ? (
                <div className="mb-3">
                    <NoteEditor
                        testId="client-note-form"
                        initialBody=""
                        initialPinned={false}
                        visitLabel={linkLabel}
                        onCancel={() => setAdding(false)}
                        onSave={async ({ body, pinned, linkVisit }) => {
                            const result = await createClientNote({
                                bizId,
                                key: clientKey,
                                body,
                                pinned,
                                bookingId: linkVisit && linkBooking ? linkBooking.id : null,
                            });
                            if (!result.ok) return result.error;
                            setAdding(false);
                            replace([result.data, ...notes]);
                            return null;
                        }}
                    />
                </div>
            ) : null}

            {notes.length === 0 ? (
                <p className="type-caption text-[var(--text-secondary)]">{t('clients.notes.empty', 'Заметок нет')}</p>
            ) : (
                <ul className="space-y-2">
                    {notes.map((note) => {
                        const day = visitDay(note.bookingId);
                        const author = note.author.isMe
                            ? t('clients.notes.author.me', 'Вы')
                            : note.author.name || t('clients.notes.author.unknown', 'Сотрудник');
                        if (editing === note.id) {
                            return (
                                <li key={note.id}>
                                    <NoteEditor
                                        testId="client-note-edit"
                                        initialBody={note.body}
                                        initialPinned={note.pinned}
                                        onCancel={() => setEditing(null)}
                                        onRefresh={onRefresh}
                                        onSave={async ({ body, pinned }) => {
                                            // the version the editor last saw: refreshed by «Обновить» after a conflict
                                            const current = notes.find((item) => item.id === note.id);
                                            if (!current) return 'gone';
                                            const result = await updateClientNote({ bizId, noteId: note.id, body, pinned, expectedUpdatedAt: current.updatedAt });
                                            if (!result.ok) return result.error;
                                            setEditing(null);
                                            replace(notes.map((item) => (item.id === note.id ? result.data : item)));
                                            return null;
                                        }}
                                    />
                                </li>
                            );
                        }
                        return (
                            <li
                                key={note.id}
                                data-testid="client-note"
                                className={`rounded-[var(--radius-md)] border px-3 py-3 ${note.pinned ? 'border-[var(--accent-primary)] bg-[var(--accent-soft,var(--surface-elevated))]' : 'border-[var(--border-subtle)] bg-[var(--surface-card)]'}`}
                            >
                                {note.pinned ? <Badge variant="accent" size="sm" className="mb-1">{t('clients.notes.important', 'Важно')}</Badge> : null}
                                <p className="whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{note.body}</p>
                                <p className="type-caption mt-1 text-[var(--text-muted)]">
                                    {[
                                        author,
                                        formatClientVisitMoment(note.createdAt, locale, timezone),
                                        note.edited ? t('clients.notes.edited', 'изменено') : null,
                                        day ? t('clients.notes.forVisit', 'к визиту {date}').replace('{date}', day) : null,
                                    ].filter(Boolean).join(' · ')}
                                </p>
                                {note.canEdit || note.canDelete ? (
                                    confirmDelete === note.id ? (
                                        <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={t('clients.notes.deleteConfirm', 'Удалить заметку?')}>
                                            <span className="text-sm text-[var(--text-primary)]">{t('clients.notes.deleteConfirm', 'Удалить заметку?')}</span>
                                            <Button type="button" size="sm" variant="danger" isLoading={deleting} disabled={deleting} onClick={() => { void remove(note); }}>
                                                {t('clients.notes.deleteYes', 'Да, удалить')}
                                            </Button>
                                            <Button type="button" size="sm" variant="ghost" disabled={deleting} onClick={() => { setConfirmDelete(null); setDeleteError(null); }}>
                                                {t('clients.notes.cancel', 'Отмена')}
                                            </Button>
                                        </div>
                                    ) : (
                                        <div className="mt-2 flex flex-wrap gap-3">
                                            {note.canEdit ? (
                                                <button type="button" className="type-caption font-medium text-[var(--accent-primary)] hover:underline" onClick={() => setEditing(note.id)}>
                                                    {t('clients.notes.edit', 'Изменить')}
                                                </button>
                                            ) : null}
                                            {note.canDelete ? (
                                                <button type="button" className="type-caption font-medium text-[var(--status-danger)] hover:underline" onClick={() => setConfirmDelete(note.id)}>
                                                    {t('clients.notes.delete', 'Удалить')}
                                                </button>
                                            ) : null}
                                        </div>
                                    )
                                ) : null}
                                {deleteError?.id === note.id ? (
                                    <p role="alert" className="type-caption mt-1 text-[var(--status-danger)]">
                                        {deleteError.error === 'network' ? t('clients.notes.error.delete', 'Не удалось удалить заметку. Попробуйте ещё раз.') : errorText(deleteError.error, t)}
                                    </p>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
