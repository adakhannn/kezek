import { formatInTimeZone } from 'date-fns-tz';
import { Suspense } from 'react';
import type { ReactNode } from 'react';

import type { FinanceData } from '../hooks/useFinanceData';
import type { ShiftCalculations } from '../hooks/useShiftCalculations';
import type { Shift, ShiftItem, TabKey } from '../types';
import { financeDateLabel } from '../utils/calendar';


import { ClientsList } from './ClientsList';
import { ClientsListHeader } from './ClientsListHeader';
import { ShiftControls } from './ShiftControls';
import { ShiftHeader } from './ShiftHeader';
import { ShiftSummary } from './ShiftSummary';
import { Tabs } from './Tabs';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { formatMoney } from '@/lib/finance/financeFormat';

type FinanceLoadState = {
    isError: boolean;
    error: Error | null;
    isLoading: boolean;
    refetch: () => Promise<void>;
    invalidate: () => void;
    data: FinanceData | null;
};

/** The finance load failed and nothing was loaded: tabs show the error, not zeros or "open a shift" (FE-08). */
function financeLoadFailed(financeData: FinanceLoadState): boolean {
    return financeData.isError && !financeData.data;
}

/** The finance load error with a retry; every tab shows it, not only the shift tab. */
export function FinanceLoadErrorBanner({ financeData }: { financeData: FinanceLoadState }) {
    const { t } = useLanguage();
    if (!financeData.isError || !financeData.error) return null;
    return (
        <AlertBanner
            variant="danger"
            title={t('staff.finance.error.title', 'Ошибка загрузки данных')}
            message={financeData.error.message}
            action={
                <Button type="button" variant="danger" size="sm" onClick={() => void financeData.refetch()}>
                    {t('staff.finance.error.retry', 'Попробовать снова')}
                </Button>
            }
        />
    );
}

type FinanceHeaderSectionProps = {
    showHeader: boolean;
    staffId?: string;
    title: string;
    subtitle: string;
};

export function FinanceHeaderSection({
    showHeader,
    staffId,
    title,
    subtitle,
}: FinanceHeaderSectionProps) {
    if (!showHeader || staffId) {
        return null;
    }

    return (
        <div className="mb-6 px-6 pt-6">
            <h1 className="text-2xl font-semibold text-[var(--text-primary)] mb-1">{title}</h1>
            <p className="text-sm text-[var(--text-secondary)]">{subtitle}</p>
        </div>
    );
}

type FinanceTabsSectionProps = {
    staffId?: string;
    activeTab: TabKey;
    onTabChange: (tab: TabKey) => void;
    itemsCount: number;
    showStats: boolean;
};

export function FinanceTabsSection({
    staffId,
    activeTab,
    onTabChange,
    itemsCount,
    showStats,
}: FinanceTabsSectionProps) {
    return (
        <div className={`min-w-0 ${staffId ? 'px-3 pt-3 sm:px-4 sm:pt-4' : 'px-6'}`}>
            <Tabs
                activeTab={activeTab}
                onTabChange={onTabChange}
                itemsCount={itemsCount}
                showStats={showStats}
            />
        </div>
    );
}

type FinanceShiftTabSectionProps = {
    staffId?: string;
    financeData: FinanceLoadState;
    shiftDate: Date;
    onShiftDateChange: (date: Date) => void;
    shift: Shift | null;
    todayStatus: 'open' | 'closed' | 'none';
    isOpen: boolean;
    isClosed: boolean;
    calculations: ShiftCalculations;
    localItems: ShiftItem[];
    showShiftDetails: boolean;
    onShowShiftDetails: (show: boolean) => void;
    loadingShiftAction: boolean;
    onOpenShift: () => void;
    onCloseShift: () => void;
    t: (key: string, fallback?: string) => string;
};

export function FinanceShiftTabSection({
    staffId,
    financeData,
    shiftDate,
    onShiftDateChange,
    shift,
    todayStatus,
    isOpen,
    isClosed,
    calculations,
    localItems,
    showShiftDetails,
    onShowShiftDetails,
    loadingShiftAction,
    onOpenShift,
    onCloseShift,
    t,
}: FinanceShiftTabSectionProps) {
    const { locale } = useLanguage();
    const today = formatInTimeZone(new Date(), financeData.data?.calendar?.timezone ?? 'Asia/Bishkek', 'yyyy-MM-dd');
    const money = (value: number) => formatMoney(value, locale, t as (key: string, fallback: string) => string);
    // A missing percent is not shown as a silent 60/40 (the SQL fallback the totals still use).
    const percentConfigured = financeData.data?.percentConfigured ?? true;
    const percentNotSet = staffId
        ? t('finance.percentNotSetOwner', 'Процент не задан — укажите его в карточке мастера')
        : t('finance.percentNotSet', 'Процент не задан — спросите владельца');
    return (
        <div className={`space-y-4 ${staffId ? 'p-4 sm:p-6' : 'px-6 pb-6 pt-4'}`}>
            <FinanceLoadErrorBanner financeData={financeData} />

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <ShiftHeader
                    timezone={financeData.data?.calendar?.timezone}
                    shiftDate={shiftDate}
                    onShiftDateChange={onShiftDateChange}
                    shift={shift}
                    status={todayStatus}
                    staffId={staffId}
                />
                <ShiftControls
                    hasShift={!!shift}
                    pastDay={(financeDateLabel(shiftDate) ?? today) < today}
                    isOpen={isOpen}
                    isClosed={isClosed}
                    isDayOff={financeData.data?.isDayOff ?? false}
                    branchClosed={financeData.data?.branchClosed ?? false}
                    loading={financeData.isLoading}
                    saving={loadingShiftAction}
                    staffId={staffId}
                    onOpenShift={onOpenShift}
                    onCloseShift={onCloseShift}
                    onRefresh={() => financeData.invalidate()}
                />
            </div>

            {shift && !percentConfigured && (
                <AlertBanner variant="warning" message={percentNotSet} />
            )}

            {shift && (
                <ShiftSummary
                    isOwnerView={!!staffId}
                    calculations={calculations}
                    shift={shift}
                    isOpen={isOpen}
                    hourlyRate={financeData.data?.hourlyRate ?? null}
                    currentHoursWorked={financeData.data?.currentHoursWorked ?? null}
                    currentGuaranteedAmount={financeData.data?.currentGuaranteedAmount ?? null}
                    items={localItems}
                    shiftDate={shiftDate}
                />
            )}

            {showShiftDetails && shift && (
                <div className="p-4 bg-[var(--surface-raised)] rounded-lg border border-[var(--border-subtle)]">
                    <div className="grid sm:grid-cols-2 gap-6">
                        <div>
                            <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-3 uppercase tracking-wide">
                                {t('staff.finance.details.composition', 'Выручка')}
                            </h4>
                            <div className="space-y-2 text-sm">
                                <div className="flex justify-between">
                                    <span className="text-[var(--text-secondary)]">{t('finance.turnover', 'Выручка')}</span>
                                    <span className="font-semibold">{money(calculations.totalAmount)}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-[var(--text-secondary)]">{t('finance.consumablesRevenue', 'Расходники')}</span>
                                    <span className="font-semibold text-[var(--status-warning-text)]">{money(calculations.totalConsumables)}</span>
                                </div>
                                <div className="flex justify-between pt-2 border-t border-[var(--border-subtle)] font-medium">
                                    <span>{t('staff.finance.details.total', 'Итого')}</span>
                                    <span>{money(calculations.totalAmount + calculations.totalConsumables)}</span>
                                </div>
                            </div>
                        </div>

                        <div>
                            <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-3 uppercase tracking-wide">
                                {t('staff.finance.details.distribution', 'Распределение')}
                            </h4>
                            <div className="space-y-2 text-sm">
                                <div className="flex justify-between">
                                    <span className="text-[var(--text-secondary)]">
                                        {staffId ? t('finance.toMaster', 'Мастеру') : t('finance.toYou', 'Вам')}{' '}
                                        <span className="text-xs">{percentConfigured ? `(${financeData.data?.staffPercentMaster}%)` : `(${percentNotSet})`}</span>
                                    </span>
                                    <span className="font-semibold text-[var(--status-success-text)]">{money(calculations.masterShare)}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-[var(--text-secondary)]">
                                        {t('finance.toSalon', 'Бизнесу')}{' '}
                                        {percentConfigured && <span className="text-xs">{t('staff.finance.details.businessSharePercent', '({percent}% + расходники)').replace('{percent}', String(financeData.data?.staffPercentSalon))}</span>}
                                    </span>
                                    <span className="font-semibold text-[var(--accent-text)]">{money(calculations.salonShare)}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => onShowShiftDetails(false)}
                        className="mt-4 text-xs text-[var(--accent-text)] hover:underline"
                    >
                        {t('staff.finance.shift.hideDetails', 'Скрыть детали')}
                    </button>
                </div>
            )}

            {shift && !showShiftDetails && (
                <button
                    type="button"
                    onClick={() => onShowShiftDetails(true)}
                    className="text-sm text-[var(--accent-text)] hover:underline"
                >
                    {t('staff.finance.shift.showDetails', 'Показать детали расчета')}
                </button>
            )}
        </div>
    );
}

type FinanceClientsTabSectionProps = {
    financeData: FinanceLoadState;
    timezone?: string;
    staffId?: string;
    shiftDate: Date;
    onShiftDateChange: (date: Date) => void;
    isOpen: boolean;
    isClosed: boolean;
    isReadOnlyForOwner: boolean;
    isSaving: boolean;
    isShiftActionPending: boolean;
    onAddClient: () => void;
    localItems: ShiftItem[];
    shift: Shift | null;
    hasUnsavedChanges: boolean;
    onSaveNow: () => void;
    bookings: FinanceData['bookings'];
    serviceOptions: FinanceData['services'];
    expandedItems: Set<number>;
    onExpand: (idx: number) => void;
    onCollapse: (idx: number) => void;
    onUpdateItem: (idx: number, item: ShiftItem) => void;
    onSaveItem: (idx: number) => void;
    onDeleteItem: (idx: number) => void;
    onDuplicateItem: (idx: number) => void;
};

export function FinanceClientsTabSection({
    financeData,
    timezone,
    staffId,
    shiftDate,
    onShiftDateChange,
    isOpen,
    isClosed,
    isReadOnlyForOwner,
    isSaving,
    isShiftActionPending,
    onAddClient,
    localItems,
    shift,
    hasUnsavedChanges,
    onSaveNow,
    bookings,
    serviceOptions,
    expandedItems,
    onExpand,
    onCollapse,
    onUpdateItem,
    onSaveItem,
    onDeleteItem,
    onDuplicateItem,
}: FinanceClientsTabSectionProps) {
    return (
        <div className={`space-y-4 ${staffId ? 'p-4 sm:p-6' : 'px-6 pb-6 pt-4'}`}>
            <FinanceLoadErrorBanner financeData={financeData} />
            <ClientsListHeader
                timezone={timezone}
                shiftDate={shiftDate}
                onShiftDateChange={onShiftDateChange}
                isOpen={isOpen}
                isClosed={isClosed}
                isReadOnly={isReadOnlyForOwner}
                savingItems={isSaving}
                saving={isShiftActionPending}
                staffId={staffId}
                onAddClient={onAddClient}
                items={localItems}
                shift={shift}
                hasUnsavedChanges={hasUnsavedChanges}
                onSaveNow={onSaveNow}
            />

            {financeLoadFailed(financeData) ? null : (
                <ClientsList
                    items={localItems}
                    bookings={bookings}
                    serviceOptions={serviceOptions}
                    shift={shift}
                    isOpen={isOpen}
                    isClosed={isClosed}
                    isReadOnly={isReadOnlyForOwner}
                    isSaving={isSaving}
                    staffId={staffId}
                    expandedItems={expandedItems}
                    onExpand={onExpand}
                    onCollapse={onCollapse}
                    onUpdateItem={onUpdateItem}
                    onSaveItem={onSaveItem}
                    onDeleteItem={onDeleteItem}
                    onDuplicateItem={onDuplicateItem}
                />
            )}
        </div>
    );
}

type FinanceStatsTabSectionProps = {
    financeData: FinanceLoadState;
    staffId?: string;
    statsContent: ReactNode;
    loadingLabel: string;
};

export function FinanceStatsTabSection({
    financeData,
    staffId,
    statsContent,
    loadingLabel,
}: FinanceStatsTabSectionProps) {
    return (
        <div className={`${staffId ? 'p-4 sm:p-6' : 'px-6 pb-6 pt-4'} min-w-0 space-y-4`}>
            <FinanceLoadErrorBanner financeData={financeData} />
            {financeLoadFailed(financeData) ? null : (
                <Suspense
                    fallback={
                        <div className="flex items-center justify-center py-12">
                            <div className="text-sm text-[var(--text-muted)]">{loadingLabel}</div>
                        </div>
                    }
                >
                    {statsContent}
                </Suspense>
            )}
        </div>
    );
}

type FinanceDraftErrorSectionProps = {
    error: string;
    blocked: boolean;
    disabled: boolean;
    onDiscard: () => void;
};

export function FinanceDraftErrorSection({ error, blocked, disabled, onDiscard }: FinanceDraftErrorSectionProps) {
    const { t } = useLanguage();
    return (
        <div role="alert" className="my-4 rounded-lg border border-[var(--status-warning)] bg-[var(--status-warning-soft)] p-4 text-[var(--text-primary)]">
            <p>{error}</p>
            {blocked && <p>{t('staff.finance.draft.writeStopped', 'Запись остановлена. Скопируйте нужные изменения перед отказом от черновика.')}</p>}
            <button type="button" disabled={disabled} onClick={onDiscard} className="mt-2 underline">
                {t('staff.finance.draft.discardAndReload', 'Отказаться от черновика и загрузить актуальную смену')}
            </button>
        </div>
    );
}
