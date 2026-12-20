/**
 * Утилиты для экспорта данных финансовых операций
 */

import { addMoney } from '@core-domain/finance/money';
import { formatInTimeZone } from 'date-fns-tz';

import type { ShiftItem, Shift } from '../types';

import { financeDateLabel } from './calendar';
import { shiftSummaryAmounts } from './summaryAmounts';

import { downloadCsvRows } from '@/lib/csvDownload';
import { formatMoneyPlain } from '@/lib/finance/financeFormat';
import { DEFAULT_BUSINESS_TIME_ZONE } from '@/lib/time';

type Translate = (key: string, fallback: string) => string;
/** Without the UI translator the Russian headers stay (FE-10). */
const keepRussian: Translate = (_key, fallback) => fallback;

/**
 * Экспортирует список клиентов в CSV формат
 */
export function exportClientsToCSV(
    items: ShiftItem[],
    shift: Shift | null,
    shiftDate: Date,
    staffName?: string,
    t: Translate = keepRussian,
    /** The business time zone of the creation times (ARCH-11). */
    timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): void {
    // Заголовки CSV
    const headers = [
        t('staff.finance.export.date', 'Дата'),
        t('staff.finance.export.staff', 'Сотрудник'),
        t('staff.finance.export.client', 'Клиент'),
        t('staff.finance.export.service', 'Услуга'),
        t('staff.finance.export.serviceAmount', 'Сумма услуги (сом)'),
        t('staff.finance.export.consumables', 'Расходники (сом)'),
        t('staff.finance.export.total', 'Итого (сом)'),
        t('staff.finance.export.createdAt', 'Время создания'),
    ];

    // Данные
    const rows = items.map((item) => {
        const total = addMoney(item.serviceAmount, item.consumablesAmount);
        const createdAt = item.createdAt
            ? formatInTimeZone(new Date(item.createdAt), timeZone, 'dd.MM.yyyy HH:mm')
            : '-';

        return [
            financeDateLabel(shiftDate)!.split('-').reverse().join('.'),
            staffName || '-',
            item.clientName || '-',
            item.serviceName || '-',
            formatMoneyPlain(item.serviceAmount),
            formatMoneyPlain(item.consumablesAmount),
            formatMoneyPlain(total),
            createdAt,
        ];
    });

    downloadCsvRows(`clients_${financeDateLabel(shiftDate)}.csv`, [headers, ...rows]);
}

/**
 * Экспортирует сводку по смене в CSV формат
 */
export function exportShiftSummaryToCSV(
    shift: Shift | null,
    calculations: {
        displayTotalAmount: number;
        masterShare: number;
        salonShare: number;
        totalConsumables: number;
    },
    items: ShiftItem[],
    shiftDate: Date,
    staffName?: string,
    t: Translate = keepRussian,
    /** The master's own export leaves out the salon's share (docs/FINANCE_RULES.md glossary); the owner's keeps it. */
    audience: 'owner' | 'master' = 'owner',
): void {
    const headers = [t('staff.finance.export.parameter', 'Параметр'), t('staff.finance.export.value', 'Значение')];
    const owner = audience === 'owner';
    const revenue = shiftSummaryAmounts(calculations);
    
    const rows = [
        [t('staff.finance.export.shiftDate', 'Дата смены'), financeDateLabel(shiftDate)!.split('-').reverse().join('.')],
        [t('staff.finance.export.staff', 'Сотрудник'), staffName || '-'],
        [t('staff.finance.export.status', 'Статус'), shift?.status === 'closed' ? t('staff.finance.export.statusClosed', 'Закрыта') : shift?.status === 'open' ? t('staff.finance.export.statusOpen', 'Открыта') : t('staff.finance.export.statusNone', 'Не создана')],
        ['', ''],
        [t('staff.finance.export.revenueSection', 'ОБОРОТ'), ''],
        // «Выручка» is the services only; consumables are paid on top (docs/FINANCE_RULES.md).
        [t('staff.finance.export.servicesAmount', 'Выручка (сом)'), formatMoneyPlain(revenue.services)],
        [t('staff.finance.export.consumables', 'Расходники (сом)'), formatMoneyPlain(revenue.consumables)],
        [t('staff.finance.export.revenueTotal', 'Итого с расходниками (сом)'), formatMoneyPlain(revenue.total)],
        ['', ''],
        [t('staff.finance.export.shareSection', 'РАСПРЕДЕЛЕНИЕ'), ''],
        owner
            ? [t('staff.finance.export.staffShare', 'Мастеру (сом)'), formatMoneyPlain(calculations.masterShare)]
            : [t('staff.finance.export.yourEarnings', 'Ваш заработок (сом)'), formatMoneyPlain(calculations.masterShare)],
        ...(owner ? [[t('staff.finance.export.businessShare', 'Бизнесу (сом)'), formatMoneyPlain(calculations.salonShare)]] : []),
        ['', ''],
        [t('staff.finance.export.detailsSection', 'ДЕТАЛИ'), ''],
        [t('staff.finance.export.clientCount', 'Количество клиентов'), items.length.toString()],
        [t('staff.finance.export.hoursWorked', 'Часы работы'), shift?.hours_worked ? shift.hours_worked.toFixed(2) : '-'],
        [t('staff.finance.export.hourlyRate', 'Почасовая ставка'), shift?.hourly_rate ? t('staff.finance.export.perHour', '{amount} сом/час').replace('{amount}', formatMoneyPlain(shift.hourly_rate)) : '-'],
        [t('staff.finance.export.guaranteed', 'Гарантированная оплата'), shift?.guaranteed_amount ? t('finance.money', '{amount} сом').replace('{amount}', formatMoneyPlain(shift.guaranteed_amount)) : '-'],
        [t('staff.finance.export.topup', 'Доплата'), shift?.topup_amount ? t('finance.money', '{amount} сом').replace('{amount}', formatMoneyPlain(shift.topup_amount)) : '-'],
    ];

    downloadCsvRows(`shift_summary_${financeDateLabel(shiftDate)}.csv`, [headers, ...rows]);
}

