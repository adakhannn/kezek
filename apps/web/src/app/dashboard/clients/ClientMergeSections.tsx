'use client';

import { useState } from 'react';

import { deleteClientGuestData, mergeClientCards, unmergeClientCard } from './clientCardApi';
import { formatClientDay } from './clientCardFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import type { ClientCard, ClientDeleteGuestDataResult, ClientSuggestion } from '@/lib/clientCard/clientCardTypes';

type Props = {
    bizId: string;
    card: ClientCard;
    timezone: string;
    /** After a merge or an unmerge: the card to show (the root), re-read even when it is the same key. */
    onOpenKey: (key: string) => void;
    /** After a guest's data deletion: the card is gone. */
    onDeleted: () => void;
};

/**
 * Client card step 3 for owner: «Склеенные карточки» (unmerge), «Возможно, тот же клиент» (merge) and the
 * guest's data deletion. Each block shows only when the server allows it (viewer.canMerge / canDeleteGuestData).
 * Merge direction (the same in the app): a guest goes into an account; of two guests the suggested card goes into the
 * open one.
 */
export function ClientMergeSections({ bizId, card, timezone, onOpenKey, onDeleted }: Props) {
    const { t, locale } = useLanguage();
    const [mergeWith, setMergeWith] = useState<ClientSuggestion | null>(null);
    const [unmergeKey, setUnmergeKey] = useState<{ key: string; phone: string } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [last4, setLast4] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const [deleted, setDeleted] = useState<ClientDeleteGuestDataResult | null>(null);

    const canMerge = card.viewer?.canMerge === true;
    const canDelete = card.viewer?.canDeleteGuestData === true && card.client.kind === 'guest';
    const merged = card.merged ?? [];
    const suggestions = card.suggestions ?? [];
    const thisName = card.client.name || t('clients.noName', 'Без имени');
    const label = (name: string | null, masked: string | null) => [name || t('clients.noName', 'Без имени'), masked].filter(Boolean).join(', ');

    // source -> target: a guest goes into an account; of two guests the suggestion goes into the open card
    const direction = (suggestion: ClientSuggestion) => (card.client.kind === 'guest' && suggestion.kind === 'account'
        ? { sourceKey: card.client.key, targetKey: suggestion.key, source: label(thisName, card.client.maskedPhone ?? null), target: label(suggestion.name, suggestion.maskedPhone) }
        : { sourceKey: suggestion.key, targetKey: card.client.key, source: label(suggestion.name, suggestion.maskedPhone), target: label(thisName, card.client.maskedPhone ?? null) });

    const runMerge = async () => {
        if (!mergeWith) return;
        const { sourceKey, targetKey } = direction(mergeWith);
        setBusy(true);
        const result = await mergeClientCards({ bizId, sourceKey, targetKey });
        setBusy(false);
        setMergeWith(null);
        if (!result.ok) {
            setMessage(result.error === 'network' ? t('clients.suggest.networkFailed', 'Не удалось склеить. Попробуйте ещё раз.')
                : t('clients.suggest.failed', 'Эти карточки нельзя склеить. Обновите карточку и попробуйте снова.'));
            return;
        }
        setMessage(null);
        onOpenKey(result.data.rootKey);
    };

    const runUnmerge = async () => {
        if (!unmergeKey) return;
        setBusy(true);
        const result = await unmergeClientCard({ bizId, key: unmergeKey.key });
        setBusy(false);
        setUnmergeKey(null);
        if (!result.ok) {
            setMessage(t('clients.merged.unmergeFailed', 'Не удалось разъединить. Попробуйте ещё раз.'));
            return;
        }
        setMessage(null);
        onOpenKey(card.client.key);
    };

    const runDelete = async () => {
        if (!/^[0-9]{4}$/.test(last4.trim())) {
            setDeleteError(t('clients.delete.mismatch', 'Последние 4 цифры не совпадают.'));
            return;
        }
        setBusy(true);
        const result = await deleteClientGuestData({ bizId, key: card.client.key, confirmLast4: last4.trim() });
        setBusy(false);
        if (!result.ok) {
            setDeleteError(result.error === 'mismatch'
                ? t('clients.delete.mismatch', 'Последние 4 цифры не совпадают.')
                : result.error === 'hasUpcoming'
                    ? t('clients.delete.hasUpcoming', 'У клиента есть предстоящие записи. Сначала отмените их.')
                    : t('clients.delete.failed', 'Не удалось удалить данные. Попробуйте ещё раз.'));
            return;
        }
        setDeleting(false);
        setLast4('');
        setDeleted(result.data);
    };

    if (!canMerge && !canDelete) return null;

    return (
        <>
            {message ? <p role="alert" className="type-caption text-[var(--status-danger)]">{message}</p> : null}

            {canMerge && merged.length > 0 ? (
                <section data-testid="client-card-merged">
                    <h3 className="type-label text-[var(--text-primary)]">{t('clients.merged.title', 'Склеенные карточки')}</h3>
                    <p className="type-caption mb-2 text-[var(--text-secondary)]">{t('clients.merged.hint', 'Записи, визиты и заметки этих номеров показываются в этой карточке.')}</p>
                    <ul className="space-y-2">
                        {merged.map((item) => (
                            <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2">
                                <span className="type-caption text-[var(--text-primary)]">
                                    {t('clients.merged.item', 'Гость {phone} · склеено {date}')
                                        .replace('{phone}', item.maskedPhone ?? '—')
                                        .replace('{date}', formatClientDay(item.mergedAt, locale, timezone))}
                                    {item.mergedByName ? <>{' · '}{t('clients.merged.by', 'кто: {name}').replace('{name}', item.mergedByName)}</> : null}
                                </span>
                                <Button type="button" size="sm" variant="outline" onClick={() => setUnmergeKey({ key: item.key, phone: item.maskedPhone ?? '—' })}>
                                    {t('clients.merged.unmerge', 'Разъединить')}
                                </Button>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            {canMerge && suggestions.length > 0 ? (
                <section data-testid="client-card-suggestions">
                    <h3 className="type-label text-[var(--text-primary)]">{t('clients.suggest.title', 'Возможно, тот же клиент')}</h3>
                    <p className="type-caption mb-2 text-[var(--text-secondary)]">{t('clients.suggest.hint', 'Карточки с таким же именем. Склейте, если это один человек.')}</p>
                    <ul className="space-y-2">
                        {suggestions.map((item) => (
                            <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2">
                                <span className="flex flex-wrap items-center gap-2">
                                    <span className="type-label text-[var(--text-primary)]">{item.name || t('clients.noName', 'Без имени')}</span>
                                    <Badge variant={item.kind === 'guest' ? 'warning' : 'success'} size="sm">
                                        {item.kind === 'guest' ? t('clients.badge.guest', 'Гость') : t('clients.badge.account', 'С аккаунтом')}
                                    </Badge>
                                    <span className="type-caption text-[var(--text-secondary)]">
                                        {[item.maskedPhone, t('clients.visitsCount', 'Визитов: {count}').replace('{count}', String(item.visits)),
                                            item.lastVisitAt ? formatClientDay(item.lastVisitAt, locale, timezone) : null].filter(Boolean).join(' · ')}
                                    </span>
                                </span>
                                <Button type="button" size="sm" variant="outline" onClick={() => setMergeWith(item)}>{t('clients.suggest.merge', 'Склеить')}</Button>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            {canDelete ? (
                <section data-testid="client-card-delete" className="rounded-[var(--radius-md)] border border-[var(--status-danger)] px-3 py-3">
                    <h3 className="type-label text-[var(--text-primary)]">{t('clients.delete.title', 'Удаление данных клиента')}</h3>
                    <p className="type-caption mt-1 text-[var(--text-secondary)]">
                        {t('clients.delete.hint', 'По просьбе гостя: имя, телефон и e-mail исчезнут из записей, отзывов, очереди и смен этого бизнеса, заметки и связь с ботом в Telegram удалятся. Визиты и деньги останутся. Отменить нельзя.')}
                    </p>
                    <Button type="button" size="sm" variant="danger" className="mt-2" onClick={() => { setDeleting(true); setDeleteError(null); setLast4(''); }}>
                        {t('clients.delete.button', 'Удалить данные клиента')}
                    </Button>
                </section>
            ) : null}

            <ConfirmDialog
                open={mergeWith !== null}
                onClose={() => setMergeWith(null)}
                onConfirm={() => { void runMerge(); }}
                title={t('clients.suggest.confirmTitle', 'Склеить карточки?')}
                description={mergeWith ? t('clients.suggest.confirmText', 'Карточка «{source}» войдёт в карточку «{target}»: записи, визиты и заметки будут видны вместе. Отменить можно кнопкой «Разъединить».')
                    .replace('{source}', direction(mergeWith).source).replace('{target}', direction(mergeWith).target) : undefined}
                confirmLabel={t('clients.suggest.merge', 'Склеить')}
                cancelLabel={t('clients.action.cancel', 'Отмена')}
                isLoading={busy}
            />

            <ConfirmDialog
                open={unmergeKey !== null}
                onClose={() => setUnmergeKey(null)}
                onConfirm={() => { void runUnmerge(); }}
                title={t('clients.merged.unmergeTitle', 'Разъединить карточки?')}
                description={unmergeKey ? t('clients.merged.unmergeText', 'Карточка {phone} снова станет отдельной — со своими записями и заметками, написанными на ней до склейки. Заметки, добавленные после склейки, останутся здесь.').replace('{phone}', unmergeKey.phone) : undefined}
                confirmLabel={t('clients.merged.unmerge', 'Разъединить')}
                cancelLabel={t('clients.action.cancel', 'Отмена')}
                isLoading={busy}
            />

            <ConfirmDialog
                open={deleting}
                onClose={() => setDeleting(false)}
                onConfirm={() => { void runDelete(); }}
                title={t('clients.delete.confirmTitle', 'Удалить данные клиента навсегда?')}
                description={t('clients.delete.hint', 'По просьбе гостя: имя, телефон и e-mail исчезнут из записей, отзывов, очереди и смен этого бизнеса, заметки и связь с ботом в Telegram удалятся. Визиты и деньги останутся. Отменить нельзя.')}
                message={(
                    <Input
                        label={t('clients.delete.confirmLabel', 'Последние 4 цифры номера {phone}').replace('{phone}', card.client.maskedPhone ?? '')}
                        value={last4}
                        inputMode="numeric"
                        maxLength={4}
                        autoComplete="off"
                        error={deleteError ?? undefined}
                        onChange={(event) => { setLast4(event.target.value.replace(/\D/g, '')); setDeleteError(null); }}
                        data-testid="client-delete-last4"
                    />
                )}
                confirmLabel={t('clients.delete.confirm', 'Удалить навсегда')}
                cancelLabel={t('clients.action.cancel', 'Отмена')}
                confirmVariant="danger"
                isLoading={busy}
            />

            <ConfirmDialog
                open={deleted !== null}
                onClose={() => { setDeleted(null); onDeleted(); }}
                onConfirm={() => { setDeleted(null); onDeleted(); }}
                title={t('clients.delete.doneTitle', 'Данные клиента удалены')}
                description={deleted ? t('clients.delete.done', 'Изменено записей: {bookings}, отзывов: {reviews}, мест в очереди: {queue}. Удалено заметок: {notes}.')
                    .replace('{bookings}', String(deleted.bookings)).replace('{reviews}', String(deleted.reviews))
                    .replace('{queue}', String(deleted.queue)).replace('{notes}', String(deleted.notes)) : undefined}
                confirmLabel={t('clients.card.close', 'Закрыть')}
                cancelLabel={t('clients.card.close', 'Закрыть')}
            />
        </>
    );
}
