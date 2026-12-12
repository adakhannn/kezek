import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage, type Translate } from '../../../i18n';
import {
    CLIENT_NOTE_MAX,
    createClientNote,
    deleteClientNote,
    NOTE_FAILURE_TEXT,
    noteFailure,
    noteTextState,
    PINNED_QUERY_ROOT,
    updateClientNote,
    type ClientNote,
    type NoteFailure,
} from './clientNotes';
import { clientDate, visitWhen } from './clientsData';

/** The editor: a new note (optionally for a visit) or a change of one note, from its version then. */
type Editor =
    | { mode: 'create'; bookingId: string | null }
    | { mode: 'edit'; noteId: string; bookingId: string | null; baseUpdatedAt: string };

type Props = {
    bizId: string;
    /** The canonical key the server answered with (a guest phone of an account comes back as a:<user>). */
    clientKey: string;
    notes: ClientNote[];
    timeZone: string | null | undefined;
    /** Opened from a booking: a new note is linked to that visit («к визиту»). */
    bookingId?: string | null;
    /** The visits the card shows: the date of a note's visit. */
    visitStarts: ReadonlyMap<string, string>;
    offline: boolean;
    /** Re-read the card; resolves with the fresh notes. */
    onRefresh: () => Promise<ClientNote[] | null>;
};

function visitLabel(bookingId: string | null, visitStarts: ReadonlyMap<string, string>, t: Translate, tz: string | null | undefined): string | null {
    if (!bookingId) return null;
    const start = visitStarts.get(bookingId);
    return start ? t('clientCard.notes.forVisit', { date: clientDate(start, t, tz) }) : t('clientCard.notes.forVisitNoDate');
}

/**
 * «Заметки» of the client card (step 2): pinned («Важно») first, each with its author, date, «изменено» and
 * its visit; «Изменить» / «Удалить» where the server allows; the form with the 0/1000 counter, the «Важно»
 * switch and the warning that health data is not written down. A failed save keeps the typed text.
 */
export default function ClientNotesSection({ bizId, clientKey, notes, timeZone, bookingId, visitStarts, offline, onRefresh }: Props) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [editor, setEditor] = useState<Editor | null>(null);
    const [text, setText] = useState('');
    const [pinned, setPinned] = useState(false);
    const [failure, setFailure] = useState<NoteFailure | null>(null);
    const [refreshingConflict, setRefreshingConflict] = useState(false);

    const afterWrite = async () => {
        await queryClient.invalidateQueries({ queryKey: [PINNED_QUERY_ROOT] });
        // The write is done; a failed re-read leaves the card as it was (pull to refresh).
        await onRefresh().catch(() => null);
    };

    const save = useMutation({
        mutationFn: async (current: Editor) => current.mode === 'create'
            ? createClientNote({ bizId, key: clientKey, body: text, pinned, bookingId: current.bookingId })
            : updateClientNote({ bizId, noteId: current.noteId, body: text, pinned, expectedUpdatedAt: current.baseUpdatedAt }),
        onSuccess: async () => {
            setEditor(null);
            setText('');
            setPinned(false);
            setFailure(null);
            showToast(t('clientCard.notes.saved'), 'success');
            await afterWrite();
        },
        // The typed text stays in the form whatever went wrong.
        onError: (error) => setFailure(noteFailure(error)),
    });

    const remove = useMutation({
        mutationFn: (noteId: string) => deleteClientNote({ bizId, noteId }),
        onSuccess: async () => {
            showToast(t('clientCard.notes.deleted'), 'success');
            await afterWrite();
        },
        onError: (error) => showToast(t(NOTE_FAILURE_TEXT[noteFailure(error)]), 'error'),
    });

    const openCreate = () => {
        setEditor({ mode: 'create', bookingId: bookingId ?? null });
        setText('');
        setPinned(false);
        setFailure(null);
    };
    const openEdit = (note: ClientNote) => {
        setEditor({ mode: 'edit', noteId: note.id, bookingId: note.bookingId, baseUpdatedAt: note.updatedAt });
        setText(note.body);
        setPinned(note.pinned);
        setFailure(null);
    };
    const closeEditor = () => {
        setEditor(null);
        setFailure(null);
    };
    const askDelete = async (note: ClientNote) => {
        const accepted = await confirm({
            title: t('clientCard.notes.deleteTitle'),
            message: t('clientCard.notes.deleteMessage'),
            confirmLabel: t('clientCard.notes.delete'),
            cancelLabel: t('clientCard.notes.cancel'),
            variant: 'danger',
        });
        if (accepted) remove.mutate(note.id);
    };
    // «Заметка изменилась, обновите»: re-read the card and save over the fresh version, keeping the typed text.
    const refreshConflict = async () => {
        if (!editor || editor.mode !== 'edit') return;
        setRefreshingConflict(true);
        try {
            const fresh = (await onRefresh())?.find((note) => note.id === editor.noteId);
            if (!fresh) {
                setFailure('notFound');
                return;
            }
            setEditor({ ...editor, baseUpdatedAt: fresh.updatedAt });
            setFailure(null);
        } catch {
            setFailure('network');
        } finally {
            setRefreshingConflict(false);
        }
    };

    const textState = noteTextState(text);
    const formVisit = editor ? visitLabel(editor.bookingId, visitStarts, t, timeZone) : null;
    const busy = save.isPending || remove.isPending;

    return (
        <Section title={t('clientCard.notes.title')} gap={space.md} testID="client-notes">
            {notes.length === 0 && !editor ? (
                <EmptyState compact icon="document-text-outline" title={t('clientCard.notes.empty')} />
            ) : null}
            {notes.length > 0 ? (
                <ListGroup testID="client-notes-list">
                    {notes.map((note) => {
                        const author = note.author.isMe ? t('clientCard.notes.authorMe') : note.author.name ?? t('clientCard.notes.authorUnknown');
                        const meta = [author, visitWhen(note.createdAt, t, timeZone), note.edited ? t('clientCard.notes.edited') : null]
                            .filter(Boolean)
                            .join(' · ');
                        const visit = visitLabel(note.bookingId, visitStarts, t, timeZone);
                        return (
                            <View key={note.id} style={styles.note} testID={`client-note-${note.id}`}>
                                {note.pinned ? (
                                    <View style={styles.pinnedRow}>
                                        <StatusPill label={t('clientCard.notes.important')} tone="warning" testID={`client-note-pinned-${note.id}`} />
                                    </View>
                                ) : null}
                                <Text style={styles.body} selectable>{note.body}</Text>
                                <Text style={styles.meta}>{meta}</Text>
                                {visit ? <Text style={styles.meta}>{visit}</Text> : null}
                                {note.canEdit || note.canDelete ? (
                                    <View style={styles.actions}>
                                        {note.canEdit ? (
                                            <Button
                                                title={t('clientCard.notes.edit')}
                                                onPress={() => openEdit(note)}
                                                variant="ghost"
                                                size="sm"
                                                disabled={offline || busy || !!editor}
                                                leadingIcon={<Ionicons name="create-outline" size={16} color={colors.tone.accent.fg} />}
                                                testID={`client-note-edit-${note.id}`}
                                            />
                                        ) : null}
                                        {note.canDelete ? (
                                            <Button
                                                title={t('clientCard.notes.delete')}
                                                onPress={() => void askDelete(note)}
                                                variant="dangerText"
                                                size="sm"
                                                disabled={offline || busy}
                                                leadingIcon={<Ionicons name="trash-outline" size={16} color={colors.tone.danger.fg} />}
                                                testID={`client-note-delete-${note.id}`}
                                            />
                                        ) : null}
                                    </View>
                                ) : null}
                            </View>
                        );
                    })}
                </ListGroup>
            ) : null}

            {editor ? (
                <Card variant="plain" padding="md" style={styles.form} testID="client-note-form">
                    <FeedbackBanner variant="warning" message={t('clientCard.notes.healthWarning')} compact />
                    {formVisit ? <Text style={styles.meta} testID="client-note-form-visit">{formVisit}</Text> : null}
                    <FormField
                        label={t(editor.mode === 'create' ? 'clientCard.notes.add' : 'clientCard.notes.editTitle')}
                        placeholder={t('clientCard.notes.placeholder')}
                        value={text}
                        onChangeText={(value) => { setText(value); if (failure && failure !== 'conflict') setFailure(null); }}
                        multiline
                        editable={!save.isPending}
                        error={textState.tooLong ? t('clientCard.notes.tooLong', { max: CLIENT_NOTE_MAX }) : undefined}
                        testID="client-note-input"
                        containerStyle={styles.input}
                    />
                    <Text
                        style={[styles.counter, textState.tooLong ? styles.counterOver : null]}
                        accessibilityLiveRegion="polite"
                        testID="client-note-counter"
                    >
                        {t('clientCard.notes.counter', { count: textState.length, max: CLIENT_NOTE_MAX })}
                    </Text>
                    <ListGroup inset>
                        <ListRow
                            icon="alert-circle-outline"
                            iconTone="warning"
                            title={t('clientCard.notes.important')}
                            subtitle={t('clientCard.notes.importantHint')}
                            subtitleNumberOfLines={2}
                            switchValue={pinned}
                            onSwitchChange={setPinned}
                            disabled={save.isPending}
                            testID="client-note-pinned"
                        />
                    </ListGroup>
                    {failure ? (
                        <FeedbackBanner
                            variant="danger"
                            message={t(NOTE_FAILURE_TEXT[failure])}
                            compact
                            action={failure === 'conflict' ? (
                                <Button
                                    title={t('clientCard.notes.refresh')}
                                    onPress={() => void refreshConflict()}
                                    variant="outline"
                                    size="sm"
                                    loading={refreshingConflict}
                                    testID="client-note-conflict-refresh"
                                />
                            ) : undefined}
                        />
                    ) : null}
                    {offline ? <Text style={styles.meta}>{t('clientCard.notes.offline')}</Text> : null}
                    <View style={styles.formActions}>
                        <View style={styles.formCancel}>
                            <Button title={t('clientCard.notes.cancel')} onPress={closeEditor} variant="outline" fullWidth disabled={save.isPending} />
                        </View>
                        <View style={styles.formSave}>
                            <Button
                                title={t('clientCard.notes.save')}
                                onPress={() => save.mutate(editor)}
                                disabled={!textState.canSave || offline || failure === 'conflict' || refreshingConflict}
                                loading={save.isPending}
                                fullWidth
                                testID="client-note-save"
                            />
                        </View>
                    </View>
                </Card>
            ) : (
                <Button
                    title={t('clientCard.notes.add')}
                    onPress={openCreate}
                    variant="outline"
                    fullWidth
                    disabled={offline || busy}
                    accessibilityHint={offline ? t('clientCard.notes.offline') : undefined}
                    leadingIcon={<Ionicons name="add" size={18} color={colors.tone.accent.fg} />}
                    testID="client-note-add"
                />
            )}
            {offline && !editor ? <Text style={styles.meta}>{t('clientCard.notes.offline')}</Text> : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    note: { paddingVertical: space.md, gap: space.xs },
    pinnedRow: { flexDirection: 'row' },
    body: { ...typeScale.body, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm },
    form: { gap: space.md },
    input: { marginBottom: 0 },
    counter: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'right', fontVariant: ['tabular-nums'] },
    counterOver: { color: colors.tone.danger.fg },
    formActions: { flexDirection: 'row', gap: space.md },
    formCancel: { flex: 1 },
    formSave: { flex: 2 },
});
