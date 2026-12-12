import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import Section from '../../../components/ui/Section';
import Sheet from '../../../components/ui/Sheet';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { translatePlural, useLanguage, type Translate } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import {
    cardActionFailure,
    deleteFailureText,
    deleteGuestData,
    mergeClientCards,
    mergeDirection,
    mergeFailureText,
    phoneLast4,
    unmergeClientCard,
    type GuestDataDeleted,
    type MergedCard,
    type MergeSuggestion,
} from './clientMerge';
import { PINNED_QUERY_ROOT } from './clientNotes';
import { clientDate, clientDisplayName, type ClientCard, type ClientKind } from './clientsData';

/** Lists, cards and pinned marks change with a merge, an unmerge or a deletion. */
async function invalidateClientViews(queryClient: ReturnType<typeof useQueryClient>, cards = true) {
    await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['manage-clients'] }),
        // After a deletion the open card no longer exists: it stays as it is until the user leaves.
        cards ? queryClient.invalidateQueries({ queryKey: ['manage-client-card'] }) : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: [PINNED_QUERY_ROOT] }),
    ]);
}

const kindLabel = (kind: ClientKind, t: Translate) => t(kind === 'guest' ? 'clientCard.guest' : 'clientCard.account');

/** «Айпери (гость, +996 *** *** 456)»: enough to tell two cards of the same name apart. */
function cardLabel(card: { name: string | null; kind: ClientKind; maskedPhone?: string | null }, t: Translate): string {
    const details = [kindLabel(card.kind, t).toLowerCase(), card.maskedPhone].filter(Boolean).join(', ');
    return `«${clientDisplayName(card.name, t)}» (${details})`;
}

type CardProps = {
    bizId: string;
    card: ClientCard;
    timeZone: string | null | undefined;
    offline: boolean;
    /** After an unmerge: the root card's key from the server (null from an older one). */
    onChanged: (rootKey: string | null) => Promise<unknown> | void;
};

/** «Склеенные карточки»: the guest cards merged into this one, each with «Разъединить» (confirmed). */
export function MergedCardsSection({ bizId, card, timeZone, offline, onChanged }: CardProps) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const unmerge = useMutation({
        mutationFn: (key: string) => unmergeClientCard({ bizId, key }),
        onSuccess: async (rootKey) => {
            showToast(t('clientCard.merged.done'), 'success');
            await invalidateClientViews(queryClient);
            await Promise.resolve(onChanged(rootKey)).catch(() => null);
        },
        onError: (error) => showToast(t(mergeFailureText(cardActionFailure(error))), 'error'),
    });
    if (card.merged.length === 0) return null;

    const ask = async (item: MergedCard) => {
        const accepted = await confirm({
            title: t('clientCard.merged.confirmTitle'),
            message: t('clientCard.merged.confirmMessage', { phone: item.maskedPhone ?? t('clientCard.merged.noPhone'), name: clientDisplayName(card.client.name, t) }),
            confirmLabel: t('clientCard.merged.unmerge'),
            cancelLabel: t('clientCard.notes.cancel'),
        });
        if (accepted) unmerge.mutate(item.key);
    };

    return (
        <Section title={t('clientCard.merged.title')} caption={t('clientCard.merged.caption')} testID="client-merged">
            {card.merged.map((item, index) => {
                const meta = [
                    item.mergedAt ? t('clientCard.merged.when', { date: clientDate(item.mergedAt, t, timeZone) }) : null,
                    item.mergedByName ? t('clientCard.merged.by', { name: item.mergedByName }) : null,
                ].filter(Boolean).join(' · ');
                return (
                    <Card key={item.key} variant="plain" padding="md" style={styles.item} testID={`client-merged-${index}`}>
                        <View style={styles.row}>
                            <Text style={styles.title}>{item.maskedPhone ?? t('clientCard.merged.noPhone')}</Text>
                            <StatusPill label={kindLabel(item.kind, t)} tone="neutral" />
                        </View>
                        {meta ? <Text style={styles.muted}>{meta}</Text> : null}
                        {card.viewer.canMerge ? (
                            <Button
                                title={t('clientCard.merged.unmerge')}
                                onPress={() => void ask(item)}
                                variant="outline"
                                size="sm"
                                disabled={offline || unmerge.isPending}
                                loading={unmerge.isPending && unmerge.variables === item.key}
                                accessibilityLabel={t('clientCard.merged.unmergeA11y', { phone: item.maskedPhone ?? t('clientCard.merged.noPhone') })}
                                testID={`client-unmerge-${index}`}
                            />
                        ) : null}
                    </Card>
                );
            })}
        </Section>
    );
}

/** «Возможно, тот же клиент»: cards with the same name; «Склеить» says which card goes into which. */
export function MergeSuggestionsSection({ bizId, card, timeZone, offline, onMerged }: Omit<CardProps, 'onChanged'> & { onMerged: (rootKey: string) => void }) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const current = { key: card.client.key, kind: card.client.kind };
    const merge = useMutation({
        mutationFn: (input: { sourceKey: string; targetKey: string }) => mergeClientCards({ bizId, ...input }),
        onSuccess: async (rootKey) => {
            showToast(t('clientCard.merge.done'), 'success');
            await invalidateClientViews(queryClient);
            onMerged(rootKey);
        },
        onError: (error) => showToast(t(mergeFailureText(cardActionFailure(error))), 'error'),
    });
    const candidates = card.suggestions.filter((item) => mergeDirection(current, item) !== null);
    if (!card.viewer.canMerge || candidates.length === 0 || !current.key) return null;

    const ask = async (item: MergeSuggestion) => {
        const direction = mergeDirection(current, item);
        if (!direction) return;
        const here = cardLabel({ name: card.client.name, kind: card.client.kind, maskedPhone: card.client.maskedPhone }, t);
        const there = cardLabel(item, t);
        const sourceIsHere = direction.sourceKey === current.key;
        const accepted = await confirm({
            title: t('clientCard.merge.confirmTitle'),
            message: t('clientCard.merge.confirmMessage', { source: sourceIsHere ? here : there, target: sourceIsHere ? there : here }),
            confirmLabel: t('clientCard.merge.action'),
            cancelLabel: t('clientCard.notes.cancel'),
        });
        if (accepted) merge.mutate(direction);
    };

    return (
        <Section title={t('clientCard.merge.title')} caption={t('clientCard.merge.caption')} testID="client-suggestions">
            {candidates.map((item, index) => {
                const direction = mergeDirection(current, item);
                const intoHere = direction?.targetKey === current.key;
                const meta = [
                    item.maskedPhone,
                    translatePlural(t, 'clientCard.visits', item.visits),
                    item.lastVisitAt ? t('clientCard.list.lastVisit', { date: clientDate(item.lastVisitAt, t, timeZone) }) : t('clientCard.list.noVisitsYet'),
                ].filter(Boolean).join(' · ');
                return (
                    <Card key={item.key} variant="plain" padding="md" style={styles.item} testID={`client-suggestion-${index}`}>
                        <View style={styles.row}>
                            <Text style={styles.title} numberOfLines={1}>{clientDisplayName(item.name, t)}</Text>
                            <StatusPill label={kindLabel(item.kind, t)} tone={item.kind === 'guest' ? 'neutral' : 'info'} />
                        </View>
                        <Text style={styles.muted}>{meta}</Text>
                        <Text style={styles.muted}>{t(intoHere ? 'clientCard.merge.intoHere' : 'clientCard.merge.intoThere')}</Text>
                        <Button
                            title={t('clientCard.merge.action')}
                            onPress={() => void ask(item)}
                            variant="outline"
                            size="sm"
                            disabled={offline || merge.isPending}
                            loading={merge.isPending && merge.variables?.sourceKey === direction?.sourceKey}
                            accessibilityLabel={t('clientCard.merge.actionA11y', { name: clientDisplayName(item.name, t) })}
                            testID={`client-merge-${index}`}
                        />
                    </Card>
                );
            })}
        </Section>
    );
}

/**
 * «Удалить данные клиента» (a guest root card, managers): a warning dialog, then the last 4 digits of the
 * phone typed by hand, then what was deleted. Irreversible; the card does not exist afterwards.
 */
export function DeleteGuestDataSection({ bizId, card, offline, onDeleted }: Omit<CardProps, 'onChanged' | 'timeZone'> & { onDeleted: () => void }) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const [open, setOpen] = useState(false);
    const [digits, setDigits] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<GuestDataDeleted | null>(null);
    const expected = phoneLast4(card.client.phone);
    const remove = useMutation({
        mutationFn: (confirmLast4: string) => deleteGuestData({ bizId, key: card.client.key, confirmLast4 }),
        onSuccess: async (counts) => {
            setResult(counts);
            setError(null);
            await invalidateClientViews(queryClient, false);
        },
        onError: (failure) => setError(t(deleteFailureText(cardActionFailure(failure), getApiErrorStatus(failure)))),
    });
    if (!card.viewer.canDeleteGuestData || card.client.kind !== 'guest' || !expected || !card.client.key) return null;

    const start = async () => {
        const accepted = await confirm({
            title: t('clientCard.deleteData.confirmTitle'),
            message: t('clientCard.deleteData.confirmMessage'),
            confirmLabel: t('clientCard.deleteData.continue'),
            cancelLabel: t('clientCard.notes.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;
        setDigits('');
        setError(null);
        setResult(null);
        setOpen(true);
    };
    const submit = () => {
        if (digits !== expected) { setError(t('clientCard.deleteData.error.mismatch')); return; }
        remove.mutate(digits);
    };
    const close = () => {
        if (remove.isPending) return;
        setOpen(false);
        if (result) onDeleted();
    };

    return (
        <Section title={t('clientCard.deleteData.zone')} testID="client-delete-zone">
            <Card variant="plain" padding="md" style={[styles.item, styles.danger]}>
                <Text style={styles.muted}>{t('clientCard.deleteData.hint')}</Text>
                <Button
                    title={t('clientCard.deleteData.action')}
                    onPress={() => void start()}
                    variant="danger"
                    size="sm"
                    disabled={offline}
                    testID="client-delete-data"
                />
            </Card>
            <Sheet visible={open} onClose={close} title={t(result ? 'clientCard.deleteData.doneTitle' : 'clientCard.deleteData.sheetTitle')} testID="client-delete-sheet">
                {result ? (
                    <View style={styles.sheet} testID="client-delete-result">
                        <FeedbackBanner variant="success" message={t('clientCard.deleteData.done')} compact />
                        <Text style={styles.body}>{translatePlural(t, 'clientCard.deleteData.count.bookings', result.bookings)}</Text>
                        <Text style={styles.body}>{translatePlural(t, 'clientCard.deleteData.count.reviews', result.reviews)}</Text>
                        <Text style={styles.body}>{translatePlural(t, 'clientCard.deleteData.count.queue', result.queue)}</Text>
                        <Text style={styles.body}>{translatePlural(t, 'clientCard.deleteData.count.notes', result.notes)}</Text>
                        <Button title={t('clientCard.deleteData.close')} onPress={close} fullWidth testID="client-delete-close" />
                    </View>
                ) : (
                    <View style={styles.sheet}>
                        <Text style={styles.body}>{t('clientCard.deleteData.typeHint')}</Text>
                        {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                        <FormField
                            label={t('clientCard.deleteData.typeLabel')}
                            value={digits}
                            onChangeText={(value) => { setDigits(value.replace(/\D/g, '').slice(0, 4)); setError(null); }}
                            keyboardType="number-pad"
                            maxLength={4}
                            autoFocus
                            testID="client-delete-digits"
                        />
                        <Button
                            title={t('clientCard.deleteData.submit')}
                            onPress={submit}
                            variant="danger"
                            fullWidth
                            loading={remove.isPending}
                            disabled={digits.length !== 4 || remove.isPending || offline}
                            testID="client-delete-submit"
                        />
                    </View>
                )}
            </Sheet>
        </Section>
    );
}

const styles = StyleSheet.create({
    item: { gap: space.sm },
    danger: { borderWidth: 1, borderColor: colors.tone.danger.fg },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    title: { ...typeScale.bodyStrong, color: colors.text.primary, flexShrink: 1 },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    body: { ...typeScale.body, color: colors.text.primary },
    sheet: { gap: space.md },
});
