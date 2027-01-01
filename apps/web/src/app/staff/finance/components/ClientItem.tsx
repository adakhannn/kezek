// apps/web/src/app/staff/finance/components/ClientItem.tsx

import { memo, useState } from 'react';

import type { ShiftItem } from '../types';
import { deduplicateServiceNameString, formatTime } from '../utils';
import { canDeleteShiftItem, checkPermissions, getPermissionMessage, type PermissionContext } from '../utils/permissions';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { formatMoneyAmount } from '@/lib/finance/financeFormat';

/** The columns of the clients table on a wide screen: the header (ClientsList) and every row stand on the same ones. */
export const CLIENT_COLUMNS = 'min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3';

interface ClientItemProps {
    item: ShiftItem;
    idx: number;
    isOpen: boolean;
    isClosed: boolean;
    isReadOnly: boolean;
    staffId?: string;
    onEdit: () => void;
    onDelete: () => void;
    onDuplicate?: () => void;
}

function ClientItemComponent({ item, idx: _idx, isOpen, isClosed, isReadOnly, staffId, onEdit, onDelete }: ClientItemProps) {
    const { t, locale } = useLanguage();
    const tz = useBusinessTimeZone();
    const currency = t('staff.finance.shift.som', 'сом');
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
    const hasBooking = !!item.bookingId;
    
    // Проверяем права доступа
    const permissionContext: PermissionContext = {
        staffId,
        isOpen,
        isClosed,
        isReadOnly
    };
    const permissions = checkPermissions(permissionContext);
    const canEdit = permissions.canEdit;
    const canDelete = canDeleteShiftItem(item, permissions);
    
    // Получаем сообщения о недоступных действиях
    const editMessage = getPermissionMessage('edit', permissionContext, t);
    const deleteMessage = permissions.canDelete && hasBooking
        ? t('staff.finance.permissions.bookingRowDelete', 'Клиента из записи удалить нельзя: запись отмечается при закрытии смены.')
        : getPermissionMessage('delete', permissionContext, t);

    return (
        <div
            className={`group flex items-center justify-between gap-3 py-3 px-4 bg-[var(--surface-card)] rounded-xl border-2 transition-all relative ${
                canEdit
                    ? 'border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer hover:shadow-md hover:shadow-indigo-100 dark:hover:shadow-indigo-900/20' 
                    : 'border-[var(--border-subtle)]'
            }`}
            onClick={() => canEdit && onEdit()}
        >
            {/* Desktop view - grid */}
            <div className={`hidden xl:grid ${CLIENT_COLUMNS}`}>
                <div className="min-w-0 flex items-center gap-2">
                    {hasBooking ? (
                        <span 
                            className="flex-shrink-0 px-2 py-0.5 text-xs font-medium rounded-full bg-[var(--status-success-soft)] text-[var(--status-success-text)] border border-[var(--status-success-border)]"
                            title={t('staff.finance.clients.fromBooking', 'Из записи')}
                        >
                            {t('staff.finance.clients.fromBooking', 'Из записи')}
                        </span>
                    ) : (
                        <span 
                            className="flex-shrink-0 px-2 py-0.5 text-xs font-medium rounded-full bg-[var(--surface-raised)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                            title={t('staff.finance.clients.manual', 'Добавлен вручную')}
                        >
                            {t('staff.finance.clients.manual', 'Вручную')}
                        </span>
                    )}
                    <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {item.clientName || t('staff.finance.clients.notSpecified', 'Клиент не указан')}
                    </div>
                </div>
                <div className="min-w-0">
                    <div className="text-sm text-[var(--text-secondary)] truncate">
                        {deduplicateServiceNameString(item.serviceName) || <span className="text-[var(--text-muted)] italic">—</span>}
                    </div>
                </div>
                <div className="text-right">
                    <div className={`text-sm font-bold ${(item.serviceAmount ?? 0) > 0 ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}`}>
                        {(item.serviceAmount ?? 0) === 0 && !deduplicateServiceNameString(item.serviceName)
                            ? <span className="text-[var(--text-muted)]">—</span>
                            : `${formatMoneyAmount(item.serviceAmount, locale)} ${currency}`}
                    </div>
                    {(item.certificateAmount ?? 0) > 0 ? <div className="text-xs text-[var(--text-secondary)]">{t('certificates.line.paid').replace('{amount}', () => `${formatMoneyAmount(item.certificateAmount, locale)} ${currency}`)}</div> : null}
                </div>
                <div className="text-right">
                    <div className={`text-sm font-semibold ${(item.consumablesAmount ?? 0) > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-muted)]'}`}>
                        {(item.consumablesAmount ?? 0) === 0
                            ? <span className="text-[var(--text-muted)]">0</span>
                            : formatMoneyAmount(item.consumablesAmount, locale)} {currency}
                    </div>
                </div>
                <div className="text-right">
                    <div className="text-xs text-[var(--text-muted)] font-medium">
                        {item.createdAt ? formatTime(item.createdAt, locale, tz) : <span className="text-[var(--text-muted)]">—</span>}
                    </div>
                </div>
            </div>
            
            {/* Mobile view - stacked */}
            <div className="xl:hidden flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 flex-1">
                        {hasBooking ? (
                            <span 
                                className="flex-shrink-0 px-2 py-0.5 text-xs font-medium rounded-full bg-[var(--status-success-soft)] text-[var(--status-success-text)] border border-[var(--status-success-border)]"
                                title={t('staff.finance.clients.fromBooking', 'Из записи')}
                            >
                                {t('staff.finance.clients.fromBooking', 'Из записи')}
                            </span>
                        ) : (
                            <span 
                                className="flex-shrink-0 px-2 py-0.5 text-xs font-medium rounded-full bg-[var(--surface-raised)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                                title={t('staff.finance.clients.manual', 'Добавлен вручную')}
                            >
                                {t('staff.finance.clients.manual', 'Вручную')}
                            </span>
                        )}
                        <div className="w-full break-words text-sm font-semibold text-[var(--text-primary)]">
                            {item.clientName || t('staff.finance.clients.notSpecified', 'Клиент не указан')}
                        </div>
                    </div>
                    <div className="text-xs text-[var(--text-muted)] font-medium flex-shrink-0">
                        {item.createdAt ? formatTime(item.createdAt, locale, tz) : <span className="text-[var(--text-muted)]">—</span>}
                    </div>
                </div>
                <div className="text-xs text-[var(--text-secondary)] mb-2 break-words">
                    {deduplicateServiceNameString(item.serviceName) || <span className="text-[var(--text-muted)] italic">—</span>}
                </div>
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <div className="text-xs text-[var(--text-muted)] mb-0.5">{t('staff.finance.clients.amount', 'Сумма')}</div>
                        <div className={`text-sm font-bold ${(item.serviceAmount ?? 0) > 0 ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}`}>
                            {(item.serviceAmount ?? 0) === 0 && !deduplicateServiceNameString(item.serviceName)
                                ? <span className="text-[var(--text-muted)]">—</span>
                                : `${formatMoneyAmount(item.serviceAmount, locale)} ${currency}`}
                        </div>
                    {(item.certificateAmount ?? 0) > 0 ? <div className="text-xs text-[var(--text-secondary)]">{t('certificates.line.paid').replace('{amount}', () => `${formatMoneyAmount(item.certificateAmount, locale)} ${currency}`)}</div> : null}
                    </div>
                    <div>
                        <div className="text-xs text-[var(--text-muted)] mb-0.5">{t('staff.finance.clients.consumables', 'Расходники')}</div>
                        <div className={`text-sm font-semibold ${(item.consumablesAmount ?? 0) > 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--text-muted)]'}`}>
                            {(item.consumablesAmount ?? 0) === 0
                                ? <span className="text-[var(--text-muted)]">0</span>
                                : formatMoneyAmount(item.consumablesAmount, locale)} {currency}
                        </div>
                    </div>
                </div>
            </div>
            
            {(canEdit || canDelete) && (
                <div className="flex flex-col items-center gap-2 sm:flex-row flex-shrink-0">
                    {canEdit ? (
                        <button
                            type="button"
                            className="p-2.5 sm:p-2 text-[var(--accent-text)] bg-[var(--surface-raised)] hover:bg-[var(--surface-raised)] active:bg-[var(--border-subtle)] rounded-lg transition-all shadow-sm hover:shadow touch-manipulation"
                            onClick={(e) => {
                                e.stopPropagation();
                                onEdit();
                            }}
                            title={t('staff.finance.clients.edit', 'Редактировать')}
                        >
                            <svg className="w-5 h-5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                        </button>
                    ) : editMessage ? (
                        <button
                            type="button"
                            className="p-2.5 sm:p-2 text-[var(--text-muted)] bg-[var(--surface-raised)] rounded-lg cursor-not-allowed opacity-50"
                            disabled
                            title={editMessage}
                        >
                            <svg className="w-5 h-5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                        </button>
                    ) : null}
                    {canDelete ? (
                        <button
                            type="button"
                            className="p-2.5 sm:p-2 text-[var(--status-danger-text)] bg-[var(--status-danger-soft)] hover:bg-[var(--status-danger-soft)] active:bg-[var(--status-danger-border)] rounded-lg transition-all shadow-sm hover:shadow touch-manipulation"
                            onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteOpen(true);
                            }}
                            title={t('staff.finance.clients.delete', 'Удалить')}
                        >
                            <svg className="w-5 h-5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                        </button>
                    ) : deleteMessage ? (
                        <button
                            type="button"
                            className="p-2.5 sm:p-2 text-[var(--text-muted)] bg-[var(--surface-raised)] rounded-lg cursor-not-allowed opacity-50"
                            disabled
                            title={deleteMessage}
                        >
                            <svg className="w-5 h-5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                        </button>
                    ) : null}
                </div>
            )}
            <ConfirmDialog
                open={confirmDeleteOpen}
                onClose={() => setConfirmDeleteOpen(false)}
                onConfirm={() => {
                    setConfirmDeleteOpen(false);
                    onDelete();
                }}
                title={t('staff.finance.clients.delete', 'Удалить')}
                message={t('staff.finance.clients.confirmDelete', 'Удалить этого клиента?')}
                confirmLabel={t('staff.finance.clients.delete', 'Удалить')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
            />
        </div>
    );
}

/**
 * Оптимизированный компонент элемента клиента
 * Мемоизирован для предотвращения лишних ре-рендеров при изменении других элементов списка
 */
export const ClientItem = memo(ClientItemComponent, (prevProps, nextProps) => {
    // Сравниваем только те пропсы, которые влияют на рендер
    return (
        prevProps.item.id === nextProps.item.id &&
        prevProps.item.clientName === nextProps.item.clientName &&
        prevProps.item.serviceName === nextProps.item.serviceName &&
        prevProps.item.serviceAmount === nextProps.item.serviceAmount &&
        prevProps.item.consumablesAmount === nextProps.item.consumablesAmount &&
        prevProps.item.bookingId === nextProps.item.bookingId &&
        prevProps.item.certificateAmount === nextProps.item.certificateAmount &&
        prevProps.item.createdAt === nextProps.item.createdAt &&
        prevProps.isOpen === nextProps.isOpen &&
        prevProps.isClosed === nextProps.isClosed &&
        prevProps.isReadOnly === nextProps.isReadOnly &&
        prevProps.staffId === nextProps.staffId &&
        prevProps.idx === nextProps.idx
        // onEdit, onDelete и onDuplicate должны быть стабильными функциями из useCallback
    );
});


