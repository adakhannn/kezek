import type { Period } from './allStaffFinanceStatsTypes';

/** The state keeps a business-local day anchor; presentation and API use period precision. */
export function financePeriodDate(period: Period, date: string): string {
    return period === 'day' ? date.slice(0, 10) : period === 'month' ? date.slice(0, 7) : date.split('-')[0];
}

export function financeDateAnchor(period: Period, value: string): string {
    if (!value) return '';
    return period === 'month' ? `${value}-01` : period === 'year' ? `${value}-01-01` : value;
}

/** The first and last day of the period around a day anchor, as the finance report reads it. */
export function financePeriodRange(period: Period, date: string): { dateFrom: string; dateTo: string } {
    const day = date.slice(0, 10);
    if (period === 'day') return { dateFrom: day, dateTo: day };
    const [year, month] = day.split('-');
    if (period === 'month') {
        const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
        return { dateFrom: `${year}-${month}-01`, dateTo: `${year}-${month}-${String(lastDay).padStart(2, '0')}` };
    }
    return { dateFrom: `${year}-01-01`, dateTo: `${year}-12-31` };
}
