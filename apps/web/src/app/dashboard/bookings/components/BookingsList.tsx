'use client';

import type { CancelReason } from '@core-domain/booking';
import { formatVisitDate, formatVisitRange, formatVisitWhen } from '@shared-client/visitFormat';

import { QuickActions } from './QuickActions';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { priceLabel } from '@/app/b/[slug]/flow/bookingFormat';
import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import { ImportantBadge } from '@/app/dashboard/clients/ImportantNotes';
import { usePinnedNotes } from '@/app/dashboard/clients/usePinnedNotes';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { StatusChip } from '@/components/ui/StatusChip';
import { isDeletedClientName } from '@/lib/clientCard/clientCardTypes';

type BranchRow = { id: string; name: string };

type BookingItem = {
    id: string;
    status: 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';
    start_at: string;
    end_at: string;
    branch_id?: string | null;
    services?: { name_ru: string; name_ky?: string | null; name_en?: string | null }[];
    staff?: { full_name: string }[];
    client_name?: string | null;
    client_id?: string | null;
    client_phone?: string | null;
    correctable_until?: string | null;
    walk_in?: boolean;
    client_note?: string | null;
    price_from?: number | null;
    price_to?: number | null;
    servicesSummary?: string;
};

type BookingsListProps = {
    bookings: BookingItem[];
    branches: BranchRow[];
    onConfirm: (id: string) => void;
    onCancel: (id: string, reason: CancelReason) => Promise<boolean>;
    onMarkAttendance: (id: string, attended: boolean) => void;
    onMoved: () => void;
    onCorrected: () => void;
    isLoading: boolean;
    /** The last load failed: an empty list is an error, not "no bookings" (FE-03). */
    loadFailed?: boolean;
    onRetry?: () => void;
    currentPage: number;
    totalCount: number;
    itemsPerPage?: number;
    onPageChange: (page: number) => void;
};

/** What the client asked for with the visit, in their own words. */
function ClientNote({ text, className }: { text?: string | null; className?: string }) {
    const { t } = useLanguage();
    if (!text) return null;
    return (
        <p className={`type-caption break-words text-[var(--text-primary)] ${className ?? ''}`} data-testid="booking-client-note">
            <span className="text-[var(--text-secondary)]">{t('booking.note.team')}: </span>{text}
        </p>
    );
}

export function BookingsList({
    bookings,
    branches,
    onConfirm,
    onCancel,
    onMarkAttendance,
    onMoved,
    onCorrected,
    isLoading,
    loadFailed = false,
    onRetry,
    currentPage,
    totalCount,
    itemsPerPage = 30,
    onPageChange,
}: BookingsListProps) {
    const tz = useBusinessTimeZone();
    const { t, locale } = useLanguage();
    // «Важно» (client card step 2): one pinned-notes read per visible page; the text is in the client card
    const pins = usePinnedNotes(useDashboardBizId(), bookings.map((booking) => booking.id));

    const getServiceName = (service: { name_ru: string; name_ky?: string | null } | undefined): string => {
        if (!service) return '';
        if (locale === 'ky' && service.name_ky) return service.name_ky;
        return service.name_ru;
    };

    const getBranchName = (branchId?: string | null) => {
        if (!branchId) return null;
        return branches.find((branch) => branch.id === branchId)?.name ?? null;
    };

    const getStatusLabel = (booking: BookingItem) => t(`bookings.status.${booking.status === 'no_show' ? 'noShow' : booking.status}`, booking.status);

    // Rows stay on screen while the next page or a refresh loads (FE-03).
    if (isLoading && bookings.length === 0) {
        return <div role="status" className="py-6 text-center text-sm text-[var(--text-muted)]">{t('bookings.list.loading', 'Загрузка...')}</div>;
    }

    if (bookings.length === 0 && loadFailed) {
        return (
            <EmptyState
                title={t('bookings.list.loadError', 'Не удалось загрузить записи')}
                description={t('bookings.list.loadErrorHint', 'Проверьте соединение и попробуйте ещё раз.')}
                action={onRetry ? <Button onClick={onRetry}>{t('bookings.list.retry', 'Повторить')}</Button> : undefined}
                className="border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
            />
        );
    }

    if (bookings.length === 0) {
        return (
            <EmptyState
                title={t('bookings.list.empty', 'Нет записей')}
                description={t(
                    'bookings.workspace.emptyHint',
                    'Попробуйте другой пресет, поиск или фильтр по филиалу. История и сегодняшние записи переключаются через один и тот же workspace.',
                )}
                className="border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
            />
        );
    }

    return (
        <div aria-busy={isLoading} className={isLoading ? 'opacity-60 transition-opacity' : undefined}>
            <div className="hidden lg:block overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-subtle)]">
                <table className="min-w-full">
                    <thead className="sticky top-0 z-[96] bg-[var(--surface-emphasis)]">
                        <tr className="border-b border-[var(--border-subtle)]">
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">ID</th>
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                {t('bookings.list.service', 'Услуга')}
                            </th>
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                {t('bookings.workspace.client', 'Клиент')}
                            </th>
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                {t('bookings.list.master', 'Мастер')}
                            </th>
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                {t('bookings.list.start', 'Начало')}
                            </th>
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                {t('bookings.list.status', 'Статус')}
                            </th>
                            <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                                {t('bookings.list.actions', 'Действия')}
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--surface-card)]">
                        {bookings.map((booking) => {
                            const service = Array.isArray(booking.services) ? booking.services[0] : booking.services;
                            const master = Array.isArray(booking.staff) ? booking.staff[0] : booking.staff;
                            const branchName = getBranchName(booking.branch_id);
                            const serviceLabel = booking.servicesSummary || getServiceName(service);
                            const price = priceLabel(booking.price_from, booking.price_to, t);

                            return (
                                <tr key={booking.id} className="align-top transition hover:bg-[var(--surface-elevated)]">
                                    <td className="px-3 py-4 text-sm font-mono text-[var(--text-secondary)]">
                                        <Link href={`/booking/${booking.id}`} className="hover:text-[var(--accent-primary)]">
                                            {String(booking.id).slice(0, 8)}
                                        </Link>
                                    </td>
                                    <td className="px-3 py-4">
                                        <div className="max-w-[20rem]">
                                            <p className="type-label text-[var(--text-primary)]">{serviceLabel}</p>
                                            {price ? <p className="type-caption kz-tabular mt-1 text-[var(--text-secondary)]" data-testid="booking-price">{price}</p> : null}
                                            {branchName ? <p className="type-caption mt-1 text-[var(--text-muted)]">{branchName}</p> : null}
                                            <ClientNote text={booking.client_note} className="mt-2" />
                                        </div>
                                    </td>
                                    <td className="px-3 py-4">
                                        <div className="min-w-[10rem]">
                                            <p className="type-label flex items-center gap-1.5 text-[var(--text-primary)]">{isDeletedClientName(booking.client_name) ? t('clients.deleted', 'Удалённый клиент') : booking.client_name || (booking.client_id ? t('bookings.workspace.client', 'Клиент') : t('bookings.workspace.walkIn', 'Клиент у стойки'))}{pins.has(booking.id) ? <ImportantBadge /> : null}</p>
                                            {booking.client_phone ? (
                                                <p className="type-caption mt-1 text-[var(--text-muted)]">{booking.client_phone}</p>
                                            ) : null}
                                            <ClientCardLauncher className="mt-1 block" clientId={booking.client_id} clientPhone={booking.client_phone} clientName={booking.client_name} booking={{ id: booking.id, startAt: booking.start_at }} />
                                        </div>
                                    </td>
                                    <td className="px-3 py-4 text-sm text-[var(--text-secondary)]">{master?.full_name || '—'}</td>
                                    <td className="px-3 py-4">
                                        <div className="min-w-[6.5rem]">
                                            <p className="type-label text-[var(--text-primary)]">
                                                {formatVisitDate(booking.start_at, locale, tz)}
                                            </p>
                                            <p className="type-caption mt-1 text-[var(--text-muted)]">
                                                {formatVisitRange(booking.start_at, booking.end_at, tz)}
                                            </p>
                                            {booking.walk_in ? <p className="type-caption mt-1 text-[var(--text-secondary)]" data-testid="booking-walk-in">{t('queue.workspace.title')}</p> : null}
                                        </div>
                                    </td>
                                    <td className="whitespace-nowrap px-3 py-4">
                                        <StatusChip
                                            status={booking.status}
                                            tone="soft"
                                            label={getStatusLabel(booking)}
                                        />
                                    </td>
                                    <td className="px-3 py-4">
                                        <QuickActions
                                            bookingId={booking.id}
                                            status={booking.status}
                                            startAt={booking.start_at}
                                            walkIn={booking.walk_in}
                                            onConfirm={onConfirm}
                                            onCancel={onCancel}
                                            onMarkAttendance={onMarkAttendance}
                                            onMoved={onMoved}
                                            correctableUntil={booking.correctable_until}
                                            onCorrected={onCorrected}
                                            compact
                                        />
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <div className="space-y-3 lg:hidden">
                {bookings.map((booking) => {
                    const service = Array.isArray(booking.services) ? booking.services[0] : booking.services;
                    const master = Array.isArray(booking.staff) ? booking.staff[0] : booking.staff;
                    const branchName = getBranchName(booking.branch_id);
                    const serviceLabel = booking.servicesSummary || getServiceName(service);
                    const price = priceLabel(booking.price_from, booking.price_to, t);

                    return (
                        <div
                            key={booking.id}
                            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-sm)]"
                        >
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <Link href={`/booking/${booking.id}`} className="type-caption font-mono text-[var(--accent-primary)] hover:underline">
                                        #{String(booking.id).slice(0, 8)}
                                    </Link>
                                    <p className="type-label mt-1 text-[var(--text-primary)]">{serviceLabel || '—'}</p>
                                    {price ? <p className="type-caption kz-tabular mt-1 text-[var(--text-secondary)]" data-testid="booking-price">{price}</p> : null}
                                    {branchName ? <p className="type-caption mt-1 text-[var(--text-muted)]">{branchName}</p> : null}
                                </div>
                                <StatusChip status={booking.status} tone="soft" label={getStatusLabel(booking)} />
                            </div>

                            <div className="mt-4 grid gap-3 sm:grid-cols-2">
                                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-3">
                                    <p className="type-caption text-[var(--text-secondary)]">{t('bookings.workspace.client', 'Клиент')}</p>
                                    <p className="type-label mt-1 flex items-center gap-1.5 text-[var(--text-primary)]">{isDeletedClientName(booking.client_name) ? t('clients.deleted', 'Удалённый клиент') : booking.client_name || (booking.client_id ? t('bookings.workspace.client', 'Клиент') : t('bookings.workspace.walkIn', 'Клиент у стойки'))}{pins.has(booking.id) ? <ImportantBadge /> : null}</p>
                                    {booking.client_phone ? (
                                        <p className="type-caption mt-1 text-[var(--text-muted)]">{booking.client_phone}</p>
                                    ) : null}
                                    <ClientCardLauncher className="mt-1 block" clientId={booking.client_id} clientPhone={booking.client_phone} clientName={booking.client_name} booking={{ id: booking.id, startAt: booking.start_at }} />
                                </div>
                                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-3">
                                    <p className="type-caption text-[var(--text-secondary)]">{t('bookings.list.master', 'Мастер')}</p>
                                    <p className="type-label mt-1 text-[var(--text-primary)]">{master?.full_name || '—'}</p>
                                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                                        {formatVisitWhen(booking.start_at, booking.end_at, locale, tz)}
                                    </p>
                                    {booking.walk_in ? <p className="type-caption mt-1 text-[var(--text-secondary)]" data-testid="booking-walk-in">{t('queue.workspace.title')}</p> : null}
                                </div>
                            </div>

                            <ClientNote text={booking.client_note} className="mt-3" />

                            <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
                                <QuickActions
                                    bookingId={booking.id}
                                    status={booking.status}
                                    startAt={booking.start_at}
                                    walkIn={booking.walk_in}
                                    onConfirm={onConfirm}
                                    onCancel={onCancel}
                                    onMarkAttendance={onMarkAttendance}
                                    onMoved={onMoved}
                                    correctableUntil={booking.correctable_until}
                                    onCorrected={onCorrected}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>

            {totalCount > itemsPerPage ? (
                <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="type-caption text-[var(--text-muted)]">
                        {t('bookings.list.paginationInfo', 'Показано')} {(currentPage - 1) * itemsPerPage + 1}-
                        {Math.min(currentPage * itemsPerPage, totalCount)} {t('bookings.list.of', 'из')} {totalCount}
                    </p>
                    <div className="flex items-center gap-2">
                        <Button
                            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
                            disabled={currentPage === 1 || isLoading}
                            variant="outline"
                            size="sm"
                        >
                            {t('bookings.list.prev', 'Назад')}
                        </Button>
                        <span className="type-caption px-2 text-[var(--text-secondary)]">
                            {t('bookings.list.page', 'Страница')} {currentPage} {t('bookings.list.of', 'из')} {Math.ceil(totalCount / itemsPerPage)}
                        </span>
                        <Button
                            onClick={() => onPageChange(Math.min(Math.ceil(totalCount / itemsPerPage), currentPage + 1))}
                            disabled={currentPage >= Math.ceil(totalCount / itemsPerPage) || isLoading}
                            variant="outline"
                            size="sm"
                        >
                            {t('bookings.list.next', 'Вперед')}
                        </Button>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
