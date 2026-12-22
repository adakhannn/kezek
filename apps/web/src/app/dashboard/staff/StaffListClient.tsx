'use client';

import { useMemo, useState, useCallback } from 'react';

import ActionButtons from './ActionButtons';
import CancelInvitationButton from './CancelInvitationButton';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

type StaffRow = {
    id: string;
    full_name: string;
    is_active: boolean | null;
    branch_id: string;
    /** False: a card without a Kezek account (added by name), which can be linked by invitation. */
    has_account?: boolean;
    branches: { name: string } | null;
};

type Props = {
    initialRows: StaffRow[];
    /** Cards whose invited person has not answered yet (API-06). */
    pendingInvitationStaffIds?: string[];
};

export default function StaffListClient({ initialRows, pendingInvitationStaffIds }: Props) {
    const { t } = useLanguage();
    const pendingInvitations = useMemo(() => new Set(pendingInvitationStaffIds ?? []), [pendingInvitationStaffIds]);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');
    
    // Пагинация для больших списков (показываем по 30 элементов на странице)
    const ITEMS_PER_PAGE = 30;
    const [currentPage, setCurrentPage] = useState(1);
    
    // Сбрасываем страницу при изменении фильтров
    const handleFilterChange = useCallback(() => {
        setCurrentPage(1);
    }, []);
    
    // Обработчики для фильтров с сбросом пагинации
    const handleSearchChange = useCallback((value: string) => {
        setSearchQuery(value);
        handleFilterChange();
    }, [handleFilterChange]);

    const handleStatusChange = useCallback((status: 'all' | 'active' | 'inactive') => {
        setFilterStatus(status);
        handleFilterChange();
    }, [handleFilterChange]);

    // Фильтрация и поиск
    const filteredRows = useMemo(() => {
        let result = initialRows;

        // Поиск по имени
        if (searchQuery.trim()) {
            const query = searchQuery.toLowerCase().trim();
            result = result.filter((r) => r.full_name.toLowerCase().includes(query));
        }

        // Фильтр по статусу
        if (filterStatus === 'active') {
            result = result.filter((r) => r.is_active === true);
        } else if (filterStatus === 'inactive') {
            result = result.filter((r) => r.is_active !== true);
        }

        return result;
    }, [initialRows, searchQuery, filterStatus]);

    // Мемоизируем подсчет статистики для оптимизации производительности
    const { activeCount, inactiveCount, totalCount } = useMemo(() => {
        const active = initialRows.filter((r) => r.is_active === true).length;
        const inactive = initialRows.filter((r) => r.is_active !== true).length;
        const total = initialRows.length;
        return { activeCount: active, inactiveCount: inactive, totalCount: total };
    }, [initialRows]);

    const totalPages = Math.ceil(filteredRows.length / ITEMS_PER_PAGE);
    
    // Мемоизируем пагинированные элементы
    const paginatedRows = useMemo(() => {
        const start = (currentPage - 1) * ITEMS_PER_PAGE;
        const end = start + ITEMS_PER_PAGE;
        return filteredRows.slice(start, end);
    }, [filteredRows, currentPage, ITEMS_PER_PAGE]);

    // Обработчики для пагинации
    const handlePrevPage = useCallback(() => {
        setCurrentPage((prev) => Math.max(1, prev - 1));
    }, []);

    const handleNextPage = useCallback(() => {
        setCurrentPage((prev) => Math.min(totalPages, prev + 1));
    }, [totalPages]);

    return (
        <div className="space-y-6">
            {/* Статистика и фильтры */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--status-success-soft)] px-3 py-1.5 text-sm">
                        <span className="font-medium text-[var(--status-success-text)]">{t('staff.stats.active', 'Активных:')}</span>
                        <span className="font-semibold text-[var(--status-success-text)]">{activeCount}</span>
                    </div>
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--surface-raised)] px-3 py-1.5 text-sm">
                        <span className="font-medium text-[var(--text-secondary)]">{t('staff.stats.total', 'Всего:')}</span>
                        <span className="font-semibold text-[var(--text-primary)]">{totalCount}</span>
                    </div>
                    {inactiveCount > 0 && (
                        <div className="flex items-center gap-2 rounded-lg bg-[var(--status-warning-soft)] px-3 py-1.5 text-sm">
                            <span className="font-medium text-[var(--status-warning-text)]">{t('staff.stats.inactive', 'Неактивных:')}</span>
                            <span className="font-semibold text-[var(--status-warning-text)]">{inactiveCount}</span>
                        </div>
                    )}
                </div>

                {/* Поиск и фильтры */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="relative">
                        <svg
                            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                        >
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                            />
                        </svg>
                        <input
                            type="text"
                            placeholder={t('staff.search.placeholder', 'Поиск по имени...')}
                            value={searchQuery}
                            onChange={(e) => handleSearchChange(e.target.value)}
                            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] pl-10 pr-4 py-2 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)] sm:w-64"
                        />
                    </div>

                    <div className="flex rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)]">
                        <button
                            type="button"
                            onClick={() => handleStatusChange('all')}
                            className={`px-3 py-2 text-xs font-medium transition-colors ${
                                filterStatus === 'all'
                                    ? 'bg-[var(--ink-fill)] text-[var(--on-ink)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                            }`}
                        >
                            {t('staff.filter.all', 'Все')}
                        </button>
                        <button
                            type="button"
                            onClick={() => handleStatusChange('active')}
                            className={`px-3 py-2 text-xs font-medium transition-colors ${
                                filterStatus === 'active'
                                    ? 'bg-[var(--ink-fill)] text-[var(--on-ink)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                            }`}
                        >
                            {t('staff.filter.active', 'Активные')}
                        </button>
                        <button
                            type="button"
                            onClick={() => handleStatusChange('inactive')}
                            className={`px-3 py-2 text-xs font-medium transition-colors ${
                                filterStatus === 'inactive'
                                    ? 'bg-[var(--ink-fill)] text-[var(--on-ink)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'
                            }`}
                        >
                            {t('staff.filter.inactive', 'Неактивные')}
                        </button>
                    </div>
                </div>
            </div>

            {/* Список сотрудников */}
            {filteredRows.length === 0 ? (
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-12 text-center">
                    <svg
                        className="mx-auto h-12 w-12 text-[var(--text-muted)]"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                        />
                    </svg>
                    <p className="mt-4 text-sm font-medium text-[var(--text-primary)]">
                        {searchQuery || filterStatus !== 'all'
                            ? t('staff.empty.notFound', 'Сотрудники не найдены')
                            : t('staff.empty.noStaff', 'Пока нет сотрудников')}
                    </p>
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                        {searchQuery || filterStatus !== 'all'
                            ? t('staff.empty.notFoundDesc', 'Попробуйте изменить параметры поиска или фильтры')
                            : t('staff.empty.noStaffDesc', 'Добавьте первого сотрудника, чтобы начать работу')}
                    </p>
                    {!searchQuery && filterStatus === 'all' && (
                        <Link
                            href="/dashboard/staff/new"
                            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-medium text-[var(--on-ink)] shadow-sm transition hover:bg-[var(--ink-fill-pressed)]"
                        >
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                            {t('staff.empty.addStaff', 'Добавить сотрудника')}
                        </Link>
                    )}
                </div>
            ) : (
                <>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {paginatedRows.map((staff) => (
                        <div
                            key={staff.id}
                            className={`group rounded-2xl border bg-[var(--surface-card)] p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                                staff.is_active
                                    ? 'border-[var(--status-success-border)]'
                                    : 'border-[var(--border-subtle)] opacity-75'
                            }`}
                        >
                            <div className="flex items-start justify-between gap-3 max-[359.98px]:flex-col">
                                <div className="w-full flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-raised)] text-sm font-semibold text-[var(--text-primary)]">
                                            {staff.full_name
                                                .split(' ')
                                                .map((n) => n[0])
                                                .join('')
                                                .toUpperCase()
                                                .slice(0, 2) || '??'}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <h3 className="break-words text-sm font-semibold sm:truncate text-[var(--text-primary)]">
                                                {staff.full_name}
                                            </h3>
                                            <p className="mt-0.5 break-words text-xs text-[var(--text-muted)] sm:truncate">
                                                {staff.branches?.name ?? t('staff.card.branchNotSet', 'Филиал не указан')}
                                            </p>
                                            {pendingInvitations.has(staff.id) && (
                                                <span className="mt-1 inline-flex items-center rounded-full bg-[var(--status-warning-soft)] px-2 py-0.5 text-xs font-medium text-[var(--status-warning-text)]">
                                                    {t('staff.card.invitationPending', 'Ожидает подтверждения')}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="shrink-0">
                                    {staff.is_active ? (
                                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success-soft)] px-2 py-1 text-xs font-medium text-[var(--status-success-text)]">
                                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
                                            {t('staff.card.status.active', 'Активен')}
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-raised)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)]">
                                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />
                                            {t('staff.card.status.inactive', 'Скрыт')}
                                        </span>
                                    )}
                                </div>
                            </div>

                            <div className="mt-4 flex items-center gap-2 border-t border-[var(--border-subtle)] pt-4">
                                <Link
                                    href={`/dashboard/staff/${staff.id}`}
                                    className="flex min-h-11 flex-1 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-1.5 text-center md:min-h-0 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--surface-raised)]"
                                >
                                    {t('staff.card.open', 'Открыть')}
                                </Link>
                                <ActionButtons id={String(staff.id)} name={staff.full_name} isActive={!!staff.is_active} />
                            </div>
                            {pendingInvitations.has(staff.id) && (
                                <div className="mt-2">
                                    <CancelInvitationButton staffId={String(staff.id)} />
                                </div>
                            )}
                            {staff.has_account === false && !pendingInvitations.has(staff.id) && (
                                <Link
                                    href={`/dashboard/staff/new?staff=${encodeURIComponent(String(staff.id))}`}
                                    data-testid={`staff-link-account-${staff.id}`}
                                    className="mt-2 flex min-h-11 items-center justify-center text-center text-xs font-medium md:min-h-0 text-[var(--accent-text)] hover:text-[var(--text-secondary)]"
                                >
                                    {t('staff.detail.linkAccount', 'Связать с аккаунтом')}
                                </Link>
                            )}
                        </div>
                        ))}
                    </div>
                    
                    {/* Пагинация - показываем только если элементов больше чем на одной странице */}
                    {totalPages > 1 && (
                        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-4">
                            <div className="text-sm text-[var(--text-secondary)]">
                                {t('staff.pagination.showing', 'Показано')} {(currentPage - 1) * ITEMS_PER_PAGE + 1} - {Math.min(currentPage * ITEMS_PER_PAGE, filteredRows.length)} {t('staff.pagination.of', 'из')} {filteredRows.length}
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={handlePrevPage}
                                    disabled={currentPage === 1}
                                    className="px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] bg-[var(--surface-card)] border border-[var(--border-default)] rounded-lg hover:bg-[var(--surface-raised)] disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {t('staff.pagination.prev', 'Назад')}
                                </button>
                                <span className="px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)]">
                                    {currentPage} / {totalPages}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleNextPage}
                                    disabled={currentPage === totalPages}
                                    className="px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] bg-[var(--surface-card)] border border-[var(--border-default)] rounded-lg hover:bg-[var(--surface-raised)] disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {t('staff.pagination.next', 'Вперед')}
                                </button>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

