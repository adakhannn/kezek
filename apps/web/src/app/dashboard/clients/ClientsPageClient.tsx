'use client';

import { clientAddOutcome, type ClientImportRow } from '@shared-client/clientImport';
import { useEffect, useId, useState } from 'react';

import { ClientAddDialog, type ClientAddAnswer } from './ClientAddDialog';
import { ClientCardDialog } from './ClientCardDialog';
import { ClientsImportDialog } from './ClientsImportDialog';
import { fetchClientsPage, importClients, type ClientCardFetchError } from './clientCardApi';
import { formatClientDay, formatClientMoney, formatVisitCount } from './clientCardFormat';
import { clientsCsvRows, exportDay, loadClientsForExport } from './clientsExport';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { CLIENT_SORTS, CLIENTS_PAGE_SIZE, isDeletedClientName, type ClientListItem, type ClientSort } from '@/lib/clientCard/clientCardTypes';
import { downloadCsvRows } from '@/lib/csvDownload';

const SEARCH_DELAY_MS = 300;

/**
 * «Клиенты» of the business dashboard (client card step 1): search over the whole history, sort, pages; a row
 * opens the card in a dialog (the key stays in memory, never in the address bar).
 */
export default function ClientsPageClient({ bizId: bizIdProp }: { bizId?: string }) {
    const { t, locale } = useLanguage();
    const tz = useBusinessTimeZone();
    const contextBizId = useDashboardBizId();
    const bizId = bizIdProp ?? contextBizId;
    const searchId = useId();
    const sortId = useId();
    const [search, setSearch] = useState('');
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<ClientSort>('lastVisit');
    const [page, setPage] = useState(1);
    const [attempt, setAttempt] = useState(0);
    // The last answer with the request it belongs to: «loading» is derived, the effect sets nothing synchronously.
    const [loaded, setLoaded] = useState<{ request: string; error: ClientCardFetchError | null } | null>(null);
    const [data, setData] = useState<{ items: ClientListItem[]; total: number }>({ items: [], total: 0 });
    const [openKey, setOpenKey] = useState<string | null>(null);
    const [exporting, setExporting] = useState<'idle' | 'busy' | 'failed'>('idle');
    const [importing, setImporting] = useState(false);
    const [adding, setAdding] = useState(false);
    const request = JSON.stringify([bizId, query, sort, page, attempt]);

    useEffect(() => {
        const timer = setTimeout(() => {
            setQuery(search.trim());
            setPage(1);
        }, SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [search]);

    useEffect(() => {
        if (!bizId) return undefined;
        let cancelled = false;
        void fetchClientsPage({ bizId, search: query, sort, limit: CLIENTS_PAGE_SIZE, offset: (page - 1) * CLIENTS_PAGE_SIZE }).then((result) => {
            if (cancelled) return;
            if (result.ok) setData({ items: result.data.items, total: result.data.total });
            setLoaded({ request, error: result.ok ? null : result.error });
        });
        return () => { cancelled = true; };
    }, [bizId, query, sort, page, request]);

    const loading = loaded?.request !== request;
    const error = loading ? null : loaded?.error ?? null;
    const { items, total } = data;

    const pages = Math.max(1, Math.ceil(total / CLIENTS_PAGE_SIZE));
    const sortLabel = (value: ClientSort) => t(`clients.sort.${value}`, value);
    const reload = () => {
        setPage(1);
        setAttempt((value) => value + 1);
    };

    /** One client added by hand is a load of one row. */
    const addClient = async (biz: string, client: ClientImportRow): Promise<ClientAddAnswer> => {
        const result = await importClients({ bizId: biz, rows: [client], apply: true });
        return result.ok ? { ok: true, outcome: clientAddOutcome(result.data) } : { ok: false, text: t(`clients.import.error.${result.error}`) };
    };

    // «Скачать CSV» (audit P14): the whole list of the current search and sort, not just this page.
    async function exportClients() {
        if (!bizId || exporting === 'busy') return;
        setExporting('busy');
        const all = await loadClientsForExport({ bizId, search: query, sort });
        if (!all) {
            setExporting('failed');
            return;
        }
        const header = ['name', 'phone', 'email', 'firstVisit', 'lastVisit', 'visits', 'noShows', 'cancellations', 'spent', 'activePackages']
            .map((column) => t(`clients.export.col.${column}`));
        downloadCsvRows(`clients-${exportDay(new Date().toISOString(), tz)}.csv`, clientsCsvRows(all, header, tz));
        setExporting('idle');
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                    <label htmlFor={searchId} className="type-caption mb-1 block text-[var(--text-secondary)]">{t('clients.search.label', 'Поиск клиента')}</label>
                    <input
                        id={searchId}
                        type="search"
                        value={search}
                        maxLength={100}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t('clients.search.placeholder', 'Имя, телефон или e-mail')}
                        className="w-full rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    />
                </div>
                <div>
                    <label htmlFor={sortId} className="type-caption mb-1 block text-[var(--text-secondary)]">{t('clients.sort.label', 'Сортировка')}</label>
                    <select
                        id={sortId}
                        value={sort}
                        onChange={(event) => { setSort(event.target.value as ClientSort); setPage(1); }}
                        className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    >
                        {CLIENT_SORTS.map((value) => <option key={value} value={value}>{sortLabel(value)}</option>)}
                    </select>
                </div>
                <Button type="button" onClick={() => setAdding(true)} disabled={!bizId} data-testid="clients-add">
                    {t('clients.add.button')}
                </Button>
                <Button type="button" variant="outline" onClick={() => setImporting(true)} disabled={!bizId} data-testid="clients-import">
                    {t('clients.import.button')}
                </Button>
                <Button type="button" variant="outline" onClick={() => void exportClients()} disabled={!bizId || exporting === 'busy' || total === 0}
                    aria-busy={exporting === 'busy' || undefined} data-testid="clients-export">
                    {t(exporting === 'busy' ? 'clients.export.busy' : 'clients.export.button')}
                </Button>
            </div>

            {exporting === 'failed' ? <p role="alert" className="type-caption text-[var(--status-danger)]">{t('clients.export.failed')}</p> : null}

            {loading && items.length === 0 && !error ? (
                <div role="status" aria-label={t('clients.loading', 'Загрузка…')} data-testid="clients-skeleton" className="space-y-2">
                    {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
                </div>
            ) : null}

            {error ? (
                <EmptyState
                    title={error === 'forbidden' ? t('clients.forbidden', 'Нет доступа к этому клиенту') : t('clients.error.title', 'Не удалось загрузить')}
                    description={error === 'forbidden' ? undefined : t('clients.error.description', 'Проверьте соединение и попробуйте ещё раз.')}
                    action={error === 'forbidden' ? undefined : <Button type="button" onClick={() => setAttempt((value) => value + 1)}>{t('clients.retry', 'Повторить')}</Button>}
                />
            ) : null}

            {!loading && !error && items.length === 0 ? (
                query ? (
                    <EmptyState title={t('clients.noMatches.title', 'Никого не нашли')} description={t('clients.noMatches.description', 'Проверьте имя, телефон или e-mail.')} />
                ) : (
                    <EmptyState title={t('clients.empty.title', 'Клиенты появятся после первых записей')} description={t('clients.empty.description', 'Каждый, кто запишется в ваш бизнес, появится здесь сам. Клиентов из Excel можно загрузить файлом.')} />
                )
            ) : null}

            {!error && items.length > 0 ? (
                <ul aria-busy={loading} data-testid="clients-list" className={`divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] ${loading ? 'opacity-60' : ''}`}>
                    {items.map((item) => {
                        const name = isDeletedClientName(item.name) ? t('clients.deleted', 'Удалённый клиент') : item.name || t('clients.noName', 'Без имени');
                        return (
                            <li key={item.key}>
                                <button
                                    type="button"
                                    data-testid="client-row"
                                    onClick={() => setOpenKey(item.key)}
                                    aria-label={t('clients.card.openFor', 'Открыть карточку клиента: {name}').replace('{name}', name)}
                                    className="grid w-full gap-1 px-4 py-3 text-left transition hover:bg-[var(--surface-elevated)] sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center"
                                >
                                    <span className="min-w-0">
                                        <span className="type-label flex flex-wrap items-center gap-2 text-[var(--text-primary)]">
                                            {name}
                                            {item.kind === 'guest' ? <Badge variant="warning" size="sm">{t('clients.badge.guest', 'Гость')}</Badge> : null}
                                        </span>
                                        {item.phone ? <span className="type-caption block text-[var(--text-muted)]">{item.phone}</span> : null}
                                    </span>
                                    <span className="type-caption text-[var(--text-secondary)]">
                                        {item.lastVisitAt ? formatClientDay(item.lastVisitAt, locale, tz) : t('clients.lastVisit.none', 'Визитов пока не было')}
                                    </span>
                                    {/* «Визитов пока не было» says it all: no «0 визитов · 0 сом» after it. */}
                                    {item.visits > 0 ? <span className="type-caption text-[var(--text-secondary)]">{formatVisitCount(item.visits, locale, t)}</span> : null}
                                    {item.visits > 0 || item.spent > 0 ? (
                                        <span className="type-label text-[var(--text-primary)] sm:col-start-4 sm:text-right">{formatClientMoney(item.spent, locale, t)}</span>
                                    ) : null}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}

            {!error && total > CLIENTS_PAGE_SIZE ? (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="type-caption text-[var(--text-muted)]">
                        {t('clients.pagination.range', '{from}–{to} из {total}')
                            .replace('{from}', String((page - 1) * CLIENTS_PAGE_SIZE + 1))
                            .replace('{to}', String(Math.min(page * CLIENTS_PAGE_SIZE, total)))
                            .replace('{total}', String(total))}
                    </p>
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
                            {t('clients.pagination.prev', 'Назад')}
                        </Button>
                        <Button type="button" variant="outline" size="sm" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>
                            {t('clients.pagination.next', 'Вперёд')}
                        </Button>
                    </div>
                </div>
            ) : null}

            {bizId && importing ? <ClientsImportDialog bizId={bizId} onClose={() => setImporting(false)} onImported={reload} /> : null}
            {bizId && adding ? (
                <ClientAddDialog
                    add={(client) => addClient(bizId, client)}
                    hint={t('clients.add.hint')}
                    known={t('clients.add.known')}
                    onClose={() => setAdding(false)}
                    onAdded={({ phone }) => { setAdding(false); reload(); setOpenKey(`p:${phone}`); }}
                    onOpenCard={({ phone }) => { setAdding(false); setOpenKey(`p:${phone}`); }}
                />
            ) : null}
            {bizId && openKey ? <ClientCardDialog bizId={bizId} clientKey={openKey} onClose={() => setOpenKey(null)} /> : null}
        </div>
    );
}
