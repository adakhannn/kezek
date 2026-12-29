'use client';

import { useEffect, useState } from 'react';

import { fetchClientAudit, type ClientCardFetchError } from './clientCardApi';
import { formatClientVisitMoment } from './clientCardFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { CLIENT_AUDIT_PAGE, type ClientAuditItem } from '@/lib/clientCard/clientCardTypes';

type Props = { bizId: string; clientKey: string; timezone: string; onBack: () => void };

/**
 * «Журнал изменений» of a client's notes (owner, the site only): who and when created, edited or
 * deleted a note, with the texts before and after; anonymisation shows the fact only, and so does a change older
 * than a year (forget_old_journals). Paged.
 */
export function ClientAuditView({ bizId, clientKey, timezone, onBack }: Props) {
    const { t, locale } = useLanguage();
    const [attempt, setAttempt] = useState(0);
    const [state, setState] = useState<{ attempt: number; items: ClientAuditItem[]; total: number; error: ClientCardFetchError | null } | null>(null);
    const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');

    useEffect(() => {
        let cancelled = false;
        void fetchClientAudit({ bizId, key: clientKey, limit: CLIENT_AUDIT_PAGE, offset: 0 }).then((result) => {
            if (cancelled) return;
            setState(result.ok
                ? { attempt, items: result.data.items, total: result.data.total, error: null }
                : { attempt, items: [], total: 0, error: result.error });
        });
        return () => { cancelled = true; };
    }, [bizId, clientKey, attempt]);

    const loading = state?.attempt !== attempt;

    const loadMore = async () => {
        if (!state) return;
        setMore('loading');
        const result = await fetchClientAudit({ bizId, key: clientKey, limit: CLIENT_AUDIT_PAGE, offset: state.items.length });
        if (!result.ok) {
            setMore('failed');
            return;
        }
        setMore('idle');
        setState({ ...state, items: [...state.items, ...result.data.items], total: result.data.total });
    };

    // step 3: the other card of a merge or an unmerge (its kind and masked phone)
    const otherCard = (item: ClientAuditItem) => {
        if (item.action !== 'card_merged' && item.action !== 'card_unmerged') return null;
        if (item.otherKind === 'account') return t('clients.audit.other.account', 'Вторая карточка: аккаунт');
        return item.otherMaskedPhone ? t('clients.audit.other.guest', 'Вторая карточка: {phone}').replace('{phone}', item.otherMaskedPhone) : null;
    };

    const pinChange = (item: ClientAuditItem) => {
        if (item.action !== 'note_edited' || item.beforePinned === item.afterPinned) return null;
        return item.afterPinned ? t('clients.audit.pinnedOn', 'Отмечена «Важно»') : t('clients.audit.pinnedOff', 'Отметка «Важно» снята');
    };

    return (
        <section className="space-y-3" data-testid="client-audit">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="type-label text-[var(--text-primary)]">{t('clients.audit.title', 'Журнал изменений')}</h3>
                <Button type="button" size="sm" variant="ghost" onClick={onBack}>{t('clients.audit.back', 'К карточке')}</Button>
            </div>
            {loading ? (
                <div role="status" aria-label={t('clients.loading', 'Загрузка…')} className="space-y-2">
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                </div>
            ) : state?.error ? (
                <EmptyState
                    compact
                    title={state.error === 'forbidden' ? t('clients.forbidden', 'Нет доступа к этому клиенту') : t('clients.error.title', 'Не удалось загрузить')}
                    action={state.error === 'network'
                        ? <Button type="button" onClick={() => setAttempt((value) => value + 1)}>{t('clients.retry', 'Повторить')}</Button>
                        : undefined}
                />
            ) : state && state.items.length === 0 ? (
                <p className="type-caption text-[var(--text-secondary)]">{t('clients.audit.empty', 'Изменений пока не было')}</p>
            ) : state ? (
                <>
                    <p className="type-caption text-[var(--text-secondary)]">
                        {t('clients.audit.keeps', 'Тексты хранятся год. Потом остаётся только отметка, кто и когда менял заметку.')}
                    </p>
                    <ul className="space-y-2">
                        {state.items.map((item, index) => (
                            <li key={`${item.at}-${index}`} data-testid="client-audit-row" className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2">
                                <p className="type-label text-[var(--text-primary)]">{t(`clients.audit.action.${item.action}`, item.action)}</p>
                                <p className="type-caption text-[var(--text-muted)]">
                                    {[item.actorName || t('clients.audit.system', 'Система'), formatClientVisitMoment(item.at, locale, timezone), pinChange(item), otherCard(item)]
                                        .filter(Boolean).join(' · ')}
                                </p>
                                {item.action === 'note_edited' && item.beforeBody !== null && item.beforeBody === item.afterBody ? (
                                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">{item.afterBody}</p>
                                ) : null}
                                {item.beforeBody !== null && item.action !== 'note_created' && item.beforeBody !== item.afterBody ? (
                                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">
                                        <span className="font-medium">{t('clients.audit.before', 'Было')}: </span>{item.beforeBody}
                                    </p>
                                ) : null}
                                {item.afterBody !== null && item.action !== 'note_deleted' && item.afterBody !== item.beforeBody ? (
                                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-primary)]">
                                        {item.action === 'note_edited' ? <span className="font-medium">{t('clients.audit.after', 'Стало')}: </span> : null}
                                        {item.afterBody}
                                    </p>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                    {state.items.length < state.total ? (
                        <div className="flex flex-col items-start gap-2">
                            <Button type="button" size="sm" variant="outline" isLoading={more === 'loading'} disabled={more === 'loading'} onClick={() => { void loadMore(); }}>
                                {t('clients.audit.more', 'Показать ещё')}
                            </Button>
                            {more === 'failed' ? <p role="alert" className="type-caption text-[var(--status-danger)]">{t('clients.error.title', 'Не удалось загрузить')}</p> : null}
                        </div>
                    ) : null}
                </>
            ) : null}
        </section>
    );
}
