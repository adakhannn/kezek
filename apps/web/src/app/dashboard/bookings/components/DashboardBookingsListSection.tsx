'use client';

import { BookingFilters } from './BookingFilters';
import { BookingsList } from './BookingsList';
import type { BranchRow } from './bookingsViewTypes';
import { useDashboardBookingsListController } from './useDashboardBookingsListController';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';

export function DashboardBookingsListSection({
    bizId,
    branches,
    timezone,
}: {
    bizId: string;
    branches: BranchRow[];
    timezone: string;
}) {
    const { t, locale } = useLanguage();
    const toast = useToast();
    const {
        list,
        statusFilter,
        branchFilter,
        searchQuery,
        currentPage,
        totalCount,
        activePreset,
        isLoading,
        loadFailed,
        currentStaffId,
        hasStaffAccess,
        setStatusFilter,
        setBranchFilter,
        setSearchQuery,
        setCurrentPage,
        setActivePreset,
        refresh,
        confirm,
        cancel,
        markAttendance,
        itemsPerPage,
    } = useDashboardBookingsListController({
        bizId,
        timezone,
        locale,
        t,
        showError: toast.showError,
        showSuccess: toast.showSuccess,
    });

    return (
        <>
            <section className="bg-[var(--surface-card)] rounded-xl sm:rounded-2xl p-3 sm:p-4 lg:p-6 shadow-lg border border-[var(--border-subtle)] space-y-3 sm:space-y-4">
                <BookingFilters
                    statusFilter={statusFilter}
                    branchFilter={branchFilter}
                    searchQuery={searchQuery}
                    branches={branches}
                    onStatusChange={setStatusFilter}
                    onBranchChange={setBranchFilter}
                    onSearchChange={setSearchQuery}
                    onRefresh={refresh}
                    isLoading={isLoading}
                    activePreset={activePreset}
                    onPresetChange={setActivePreset}
                    timezone={timezone}
                    currentStaffId={currentStaffId}
                    hasStaffAccess={hasStaffAccess}
                    visibleCount={list.length}
                    totalCount={totalCount}
                />

                <BookingsList
                    bookings={list}
                    branches={branches}
                    onConfirm={confirm}
                    onCancel={cancel}
                    onMarkAttendance={markAttendance}
                    onMoved={() => {
                        toast.showSuccess(t('booking.move.done', 'Запись перенесена.'));
                        void refresh();
                    }}
                    onCorrected={() => {
                        toast.showSuccess(t('booking.correct.done'));
                        void refresh();
                    }}
                    isLoading={isLoading}
                    loadFailed={loadFailed}
                    onRetry={() => void refresh()}
                    currentPage={currentPage}
                    totalCount={totalCount}
                    itemsPerPage={itemsPerPage}
                    onPageChange={setCurrentPage}
                />
            </section>
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </>
    );
}
