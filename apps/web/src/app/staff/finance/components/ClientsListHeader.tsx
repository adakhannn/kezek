// apps/web/src/app/staff/finance/components/ClientsListHeader.tsx


import type { ShiftItem, Shift } from '../types';
import { financeDateLabel } from '../utils/calendar';
import { exportClientsToCSV } from '../utils/export';
import { checkPermissions, getPermissionMessage, type PermissionContext } from '../utils/permissions';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { Button } from '@/components/ui/Button';


interface ClientsListHeaderProps {
    shiftDate: Date;
    timezone?: string;
    onShiftDateChange: (date: Date) => void;
    isOpen: boolean;
    isClosed: boolean;
    isReadOnly?: boolean;
    savingItems: boolean;
    saving: boolean;
    staffId?: string;
    onAddClient: () => void;
    items: ShiftItem[];
    shift: Shift | null;
    /** Есть несохранённые изменения списка клиентов (показываем индикатор) */
    hasUnsavedChanges?: boolean;
    /** Явное сохранение всех изменений по требованию пользователя */
    onSaveNow?: () => void;
}

export function ClientsListHeader({
    shiftDate,
    timezone: _timezone,
    isOpen,
    isClosed,
    isReadOnly = false,
    savingItems,
    saving,
    staffId,
    onAddClient,
    items,
    shift,
    hasUnsavedChanges = false,
    onSaveNow,
}: ClientsListHeaderProps) {
    const { t } = useLanguage();
    const tz = useBusinessTimeZone();
    
    // Проверяем права доступа
    const permissionContext: PermissionContext = {
        staffId,
        isOpen,
        isClosed,
        isReadOnly
    };
    const permissions = checkPermissions(permissionContext);
    const canAdd = permissions.canAdd;
    const addMessage = getPermissionMessage('add', permissionContext, t);

    const handleExport = () => {
        exportClientsToCSV(items, shift, shiftDate, undefined, t, tz);
    };

    return (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-3 sm:p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700 min-w-0">
            <div className="flex items-center gap-4 min-w-0">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                            {t('staff.finance.clients.title', 'Клиенты за смену')}
                        </span>
                        {hasUnsavedChanges && !savingItems && (
                            <span className="text-xs text-amber-600 dark:text-amber-400 font-medium" title={t('staff.finance.clients.unsavedHint', 'Будет сохранено автоматически через несколько секунд')}>
                                {t('staff.finance.clients.unsaved', 'Изменения не сохранены')}
                            </span>
                        )}
                    </div>
                    <div className="text-sm sm:text-base text-gray-600 dark:text-gray-400">
                        {/* The business time zone decides the day; its raw IANA name is not shown. */}
                        {financeDateLabel(shiftDate)?.split('-').reverse().join('.')}
                    </div>
                </div>
            </div>
            {/* Показываем кнопки действий */}
            <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                {hasUnsavedChanges && (
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={saving || savingItems || !onSaveNow}
                        onClick={onSaveNow}
                        className="text-xs px-2 py-1 h-7 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                    >
                        {t('staff.finance.clients.saveNow', 'Сохранить сейчас')}
                    </Button>
                )}

                {/* Кнопка экспорта */}
                {items.length > 0 && (
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={handleExport}
                        disabled={saving || savingItems}
                        title={t('staff.finance.clients.export', 'Экспорт в CSV')}
                    >
                        <svg className="mr-2 inline h-4 w-4 align-text-bottom" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        {t('staff.finance.clients.export', 'Экспорт')}
                    </Button>
                )}
                
                {/* Показываем кнопку добавления клиента, если есть права или для показа сообщения */}
                {(canAdd || addMessage) && (
                    <>
                        {savingItems && (
                            <span className="text-xs text-gray-500 dark:text-gray-400">
                                {t('staff.finance.clients.saving', 'Сохранение...')}
                            </span>
                        )}
                        {canAdd ? (
                            <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={onAddClient}
                                disabled={saving || savingItems}
                                title={t('staff.finance.clients.add', 'Добавить клиента')}
                            >
                                <svg className="mr-2 inline h-4 w-4 align-text-bottom" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                                {t('staff.finance.clients.add', 'Добавить клиента')}
                            </Button>
                        ) : addMessage ? (
                            <Button
                                variant="primary"
                                size="sm"
                                disabled
                                title={addMessage}
                                className="opacity-50 cursor-not-allowed"
                            >
                                <svg className="mr-2 inline h-4 w-4 align-text-bottom" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                                {t('staff.finance.clients.add', 'Добавить клиента')}
                            </Button>
                        ) : null}
                    </>
                )}
            </div>
        </div>
    );
}

