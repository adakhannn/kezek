'use client';

import { useEffect, useMemo, useState } from 'react';

import { ClientAuditView } from './ClientAuditView';
import { ClientMergeSections } from './ClientMergeSections';
import { ClientNotesSection } from './ClientNotesSection';
import { fetchClientCard, type ClientCardFetchError } from './clientCardApi';
import {
    formatClientCalendarDay,
    formatClientDay,
    formatClientMoney,
    formatClientVisitMoment,
    whatsAppHref,
} from './clientCardFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SellVisitPackageModal } from '@/app/dashboard/bookings/components/SellVisitPackageModal';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusChip } from '@/components/ui/StatusChip';
import { CLIENT_CARD_HISTORY_PAGE, isDeletedClientName, type CardBooking, type ClientCard, type ClientNote } from '@/lib/clientCard/clientCardTypes';

type Props = {
    bizId: string;
    /** The client key, kept in memory only (never in the address bar). Null: closed. */
    clientKey: string | null;
    onClose: () => void;
    /** Opened from a booking: a new note is linked to that visit («к визиту»), the user can untick it. */
    linkBooking?: { id: string; startAt: string } | null;
};

/**
 * The client card: header, summary, active packages, upcoming visits, notes (step 2) and the paged history, in the
 * business time zone. A master (viewer.role staff) sees no money but their own visits' amounts and no journal; a
 * manager opens «Журнал изменений». The server records client_card_opened when the first page is read.
 */
export function ClientCardDialog({ bizId, clientKey: openedKey, onClose, linkBooking = null }: Props) {
    const { t, locale } = useLanguage();
    // The answer is stored with the key and attempt it belongs to: «loading» is derived, nothing is set
    // synchronously in the effect.
    const [attempt, setAttempt] = useState(0);
    const [loaded, setLoaded] = useState<{ key: string; attempt: number; error: ClientCardFetchError | null } | null>(null);
    const [card, setCard] = useState<ClientCard | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [moreFailed, setMoreFailed] = useState(false);
    const [view, setView] = useState<'card' | 'audit'>('card');
    const [selling, setSelling] = useState(false);
    // The sale works in the business the cabinet is on: a card opened from another page (the master's, a booking's) has no button.
    const inCabinet = useDashboardBizId() === bizId;
    // Step 3: after a merge or an unmerge the dialog shows the root card; a new key from the parent wins again.
    const [switched, setSwitched] = useState<{ from: string; key: string } | null>(null);
    const clientKey = openedKey !== null && switched?.from === openedKey ? switched.key : openedKey;

    useEffect(() => {
        if (!clientKey) return undefined;
        let cancelled = false;
        void fetchClientCard({ bizId, key: clientKey, historyLimit: CLIENT_CARD_HISTORY_PAGE, historyOffset: 0 }).then((result) => {
            if (cancelled) return;
            setCard(result.ok ? result.data : null);
            setMoreFailed(false);
            setLoaded({ key: clientKey, attempt, error: result.ok ? null : result.error });
        });
        return () => { cancelled = true; };
    }, [bizId, clientKey, attempt]);

    const loading = clientKey !== null && (loaded?.key !== clientKey || loaded.attempt !== attempt);
    const error = loading ? null : loaded?.error ?? null;
    const shown = loading ? null : card;

    const loadMore = async () => {
        if (!card || !clientKey) return;
        setLoadingMore(true);
        setMoreFailed(false);
        const result = await fetchClientCard({ bizId, key: clientKey, historyLimit: CLIENT_CARD_HISTORY_PAGE, historyOffset: card.history.length });
        setLoadingMore(false);
        if (!result.ok) {
            setMoreFailed(true);
            return;
        }
        // a visit that moved between pages while reading is shown once
        const seen = new Set(card.history.map((visit) => visit.bookingId));
        const next = result.data.history.filter((visit) => !seen.has(visit.bookingId));
        setCard({ ...card, history: [...card.history, ...next], historyTotal: result.data.historyTotal });
    };

    const tz = shown?.timezone ?? 'Asia/Bishkek';
    const money = (value: number | null | undefined) => formatClientMoney(value, locale, t);
    // A card from a server before step 2 has no viewer: it was a manager's.
    const isManager = (shown?.viewer?.role ?? 'manager') === 'manager';
    const notes = shown?.notes;
    const visitStarts = useMemo(
        () => new Map([...(card?.upcoming ?? []), ...(card?.history ?? [])].map((visit) => [visit.bookingId, visit.startAt])),
        [card],
    );

    const setNotes = (next: ClientNote[]) => {
        setCard((current) => (current ? { ...current, notes: next } : current));
    };

    // Re-read the notes without the skeleton (the form keeps its typed text): after a conflict.
    const refreshNotes = async () => {
        if (!clientKey) return;
        const result = await fetchClientCard({ bizId, key: clientKey, historyLimit: CLIENT_CARD_HISTORY_PAGE, historyOffset: 0 });
        if (!result.ok) return;
        setCard((current) => (current ? { ...current, notes: result.data.notes, viewer: result.data.viewer } : current));
    };

    // After a sale: the packages as they are now, the rest of the card (loaded pages, a typed note) stays.
    const refreshPackages = async () => {
        if (!clientKey) return;
        const result = await fetchClientCard({ bizId, key: clientKey, historyLimit: CLIENT_CARD_HISTORY_PAGE, historyOffset: 0 });
        if (!result.ok) return;
        setCard((current) => (current ? { ...current, packages: result.data.packages, packageSale: result.data.packageSale } : current));
    };

    const visitRow = (visit: CardBooking) => (
        <li key={visit.bookingId} data-testid="client-card-visit" className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="type-label text-[var(--text-primary)]">{formatClientVisitMoment(visit.startAt, locale, tz)}</p>
                <StatusChip status={visit.status} tone="soft" label={t(`clients.status.${visit.status}`, visit.status)} />
            </div>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">
                {[visit.branchName, visit.staffName].filter(Boolean).join(' · ') || '—'}
            </p>
            {visit.services.length > 0 ? <p className="type-caption mt-1 text-[var(--text-secondary)]">{visit.services.join(', ')}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]">
                {/* a master never sees «—» for another master's visit: the amount is simply not there */}
                {visit.amount === null && !isManager ? null : <span>{money(visit.amount)}</span>}
                {visit.paidByPackage ? <Badge variant="info" size="sm">{t('clients.card.visit.package', 'пакет')}</Badge> : null}
                {visit.rating ? (
                    <span aria-label={t('clients.card.visit.rating', 'Оценка {rating} из 5').replace('{rating}', String(visit.rating))} className="text-[var(--status-warning)]">
                        {'★'.repeat(visit.rating)}
                        <span className="text-[var(--text-muted)]">{'★'.repeat(Math.max(0, 5 - visit.rating))}</span>
                    </span>
                ) : null}
            </div>
            {visit.shiftNote ? (
                <p className="type-caption mt-2 text-[var(--text-muted)]">{t('clients.card.visit.note', 'Заметка смены: {note}').replace('{note}', visit.shiftNote)}</p>
            ) : null}
        </li>
    );

    const tile = (label: string, value: string) => (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2">
            <p className="type-caption text-[var(--text-secondary)]">{label}</p>
            <p className="type-label mt-1 text-[var(--text-primary)]">{value}</p>
        </div>
    );

    const name = isDeletedClientName(shown?.client.name)
        ? t('clients.deleted', 'Удалённый клиент')
        : shown?.client.name || t('clients.noName', 'Без имени');
    const openKey = (key: string) => {
        if (openedKey === null) return;
        setSwitched({ from: openedKey, key });
        setView('card');
        setAttempt((value) => value + 1);
    };
    const accountId = shown?.client.kind === 'account' && shown.client.key.startsWith('a:') ? shown.client.key.slice(2) : null;
    const canSell = inCabinet && isManager && accountId !== null && shown?.packageSale === 'ready';
    const needsAccount = inCabinet && isManager && shown?.packageSale === 'account_needed';
    const phoneHref = shown?.client.phone ? `tel:${shown.client.phone.replace(/[^\d+]/g, '')}` : null;
    const waHref = whatsAppHref(shown?.client.phone);

    const sheet = (
        <Dialog
            open={clientKey !== null}
            onClose={onClose}
            size="lg"
            variant="sheet"
            title={shown ? name : t('clients.card.title', 'Карточка клиента')}
            footer={(
                <div className="flex justify-end">
                    <Button type="button" variant="secondary" onClick={onClose}>{t('clients.card.close', 'Закрыть')}</Button>
                </div>
            )}
        >
            {loading ? (
                <div role="status" aria-label={t('clients.loading', 'Загрузка…')} data-testid="client-card-skeleton" className="space-y-3">
                    <Skeleton className="h-6 w-1/2" />
                    <Skeleton className="h-4 w-1/3" />
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14" />)}
                    </div>
                </div>
            ) : null}

            {!loading && error ? (
                <EmptyState
                    compact
                    title={error === 'forbidden'
                        ? t('clients.forbidden', 'Нет доступа к этому клиенту')
                        : error === 'notFound'
                          ? t('clients.card.notFound', 'Клиент не найден')
                          : t('clients.error.title', 'Не удалось загрузить')}
                    description={error === 'network'
                        ? t('clients.error.description', 'Проверьте соединение и попробуйте ещё раз.')
                        : error === 'forbidden'
                          ? t('clients.forbidden.hint', 'Мастер видит карточки только своих клиентов — тех, кто к нему записывался.')
                          : error === 'notFound'
                            ? t('clients.card.notFoundHint')
                            : undefined}
                    action={error === 'network' && clientKey
                        ? <Button type="button" onClick={() => setAttempt((value) => value + 1)}>{t('clients.retry', 'Повторить')}</Button>
                        : undefined}
                />
            ) : null}

            {!loading && shown && view === 'audit' && clientKey && isManager ? (
                <ClientAuditView bizId={bizId} clientKey={shown.client.key} timezone={tz} onBack={() => setView('card')} />
            ) : null}

            {!loading && shown && view === 'card' ? (
                <div className="space-y-5" data-testid="client-card">
                    <section className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={shown.client.kind === 'guest' ? 'warning' : 'success'} size="sm">
                                {shown.client.kind === 'guest' ? t('clients.badge.guest', 'Гость') : t('clients.badge.account', 'С аккаунтом')}
                            </Badge>
                            {shown.client.firstVisitAt ? (
                                <span className="type-caption text-[var(--text-secondary)]">
                                    {t('clients.card.since', 'Клиент с {date}').replace('{date}', formatClientDay(shown.client.firstVisitAt, locale, tz))}
                                </span>
                            ) : null}
                        </div>
                        {shown.client.phone || shown.client.email ? (
                            <div className="flex flex-wrap items-center gap-3 text-sm">
                                {shown.client.phone ? <span className="text-[var(--text-primary)]">{shown.client.phone}</span> : null}
                                {phoneHref ? <a className="inline-flex items-center text-[var(--accent-primary)] hover:underline" href={phoneHref}>{t('clients.card.call', 'Позвонить')}</a> : null}
                                {waHref ? <a className="inline-flex items-center text-[var(--accent-primary)] hover:underline" href={waHref} target="_blank" rel="noopener noreferrer">{t('clients.card.whatsapp', 'WhatsApp')}</a> : null}
                                {shown.client.email ? (
                                    <a className="inline-flex items-center text-[var(--accent-primary)] hover:underline" href={`mailto:${shown.client.email}`}>{shown.client.email}</a>
                                ) : null}
                            </div>
                        ) : null}
                    </section>

                    <section className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="client-card-summary">
                        {tile(t('clients.card.summary.lastVisit', 'Последний визит'), shown.summary.lastVisitAt
                            ? formatClientDay(shown.summary.lastVisitAt, locale, tz)
                            : t('clients.lastVisit.none', 'Визитов пока не было'))}
                        {tile(t('clients.card.summary.visits', 'Визитов'), String(shown.summary.visits))}
                        {tile(t('clients.card.summary.noShows', 'Неявок'), String(shown.summary.noShows))}
                        {tile(t('clients.card.summary.cancellations', 'Отмен'), String(shown.summary.cancellations))}
                        {shown.summary.spent === null ? null : tile(t('clients.card.summary.spent', 'Потрачено'), money(shown.summary.spent))}
                        {shown.summary.favoriteStaffName ? tile(t('clients.card.summary.favoriteStaff', 'Любимый мастер'), shown.summary.favoriteStaffName) : null}
                        {shown.summary.favoriteServiceName ? tile(t('clients.card.summary.favoriteService', 'Любимая услуга'), shown.summary.favoriteServiceName) : null}
                    </section>

                    {shown.packages.length > 0 || canSell || needsAccount ? (
                        <section>
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                <h3 className="type-label text-[var(--text-primary)]">{t('clients.card.packages.title', 'Активные пакеты')}</h3>
                                {canSell ? (
                                    <Button type="button" variant="outline" size="sm" data-testid="client-card-sell-package" onClick={() => setSelling(true)}>
                                        {t('dashboard.visitPackages.sell.button', 'Продать пакет')}
                                    </Button>
                                ) : null}
                            </div>
                            {shown.packages.length === 0 ? (
                                <p className="type-caption text-[var(--text-secondary)]" data-testid="client-card-no-packages">
                                    {needsAccount ? t('clients.card.packages.accountNeeded') : t('clients.card.packages.none')}
                                </p>
                            ) : null}
                            <ul className="space-y-2">
                                {shown.packages.map((pkg) => (
                                    <li key={pkg.id} data-testid="client-card-package" className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2 text-sm">
                                        <span className="font-medium text-[var(--text-primary)]">{pkg.planName ?? '—'}</span>
                                        <span className="text-[var(--text-secondary)]">
                                            {' · '}
                                            {pkg.total !== null
                                                ? t('clients.card.packages.left', 'осталось {remaining} из {total}').replace('{remaining}', String(pkg.remaining)).replace('{total}', String(pkg.total))
                                                : t('clients.card.packages.leftNoTotal', 'осталось {remaining}').replace('{remaining}', String(pkg.remaining))}
                                            {pkg.validUntil ? ', ' : ''}
                                            {pkg.validUntil
                                                ? t('clients.card.packages.until', 'до {date}').replace('{date}', formatClientCalendarDay(pkg.validUntil, locale))
                                                : null}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {shown.upcoming.length > 0 ? (
                        <section>
                            <h3 className="type-label mb-2 text-[var(--text-primary)]">{t('clients.card.upcoming.title', 'Будущие записи')}</h3>
                            <ul className="space-y-2">{shown.upcoming.map(visitRow)}</ul>
                        </section>
                    ) : null}

                    {notes ? (
                        <ClientNotesSection
                            bizId={bizId}
                            clientKey={shown.client.key}
                            notes={notes}
                            timezone={tz}
                            visitStarts={visitStarts}
                            linkBooking={linkBooking}
                            onNotesChange={setNotes}
                            onRefresh={() => { void refreshNotes(); }}
                        />
                    ) : null}

                    <section>
                        <h3 className="type-label mb-2 text-[var(--text-primary)]">{t('clients.card.history.title', 'История визитов')}</h3>
                        {shown.history.length === 0 ? (
                            <p className="type-caption text-[var(--text-secondary)]">{t('clients.card.history.empty', 'Визитов пока не было')}</p>
                        ) : (
                            <ul className="space-y-2">{shown.history.map(visitRow)}</ul>
                        )}
                        {shown.history.length < shown.historyTotal ? (
                            <div className="mt-3 flex flex-col items-start gap-2">
                                <Button type="button" variant="outline" size="sm" isLoading={loadingMore} disabled={loadingMore} onClick={() => { void loadMore(); }}>
                                    {t('clients.card.history.more', 'Показать ещё')}
                                </Button>
                                {moreFailed ? <p role="alert" className="type-caption text-[var(--text-danger,#dc2626)]">{t('clients.error.title', 'Не удалось загрузить')}</p> : null}
                            </div>
                        ) : null}
                        <p className="type-caption mt-3 text-[var(--text-muted)]">
                            {t('clients.card.history.hint', 'Визиты без записи (внесённые только строкой смены) в историю не попадают.')}
                        </p>
                    </section>

                    <ClientMergeSections bizId={bizId} card={shown} timezone={tz} onOpenKey={openKey} onDeleted={onClose} />

                    {isManager && notes ? (
                        <div>
                            <button type="button" className="type-caption font-medium text-[var(--accent-primary)] hover:underline" onClick={() => setView('audit')} data-testid="client-audit-open">
                                {t('clients.audit.open', 'Журнал изменений')}
                            </button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </Dialog>
    );

    return (
        <>
            {sheet}
            {canSell && accountId ? (
                <SellVisitPackageModal
                    isOpen={selling}
                    onClose={() => setSelling(false)}
                    clientId={accountId}
                    clientName={name}
                    clientPhone={shown?.client.phone ?? null}
                    clientEmail={shown?.client.email ?? null}
                    onSuccess={() => { void refreshPackages(); }}
                />
            ) : null}
        </>
    );
}
