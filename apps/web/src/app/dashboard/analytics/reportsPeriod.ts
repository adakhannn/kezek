/**
 * Periods of «Отчёты» as calendar labels of the business (YYYY-MM-DD, docs/analytics/REPORTS.md): computed from the
 * business's today the API returns, never from the browser clock.
 */
export type ReportsPreset = '7' | '30' | 'month' | 'lastMonth' | 'custom';
export const REPORTS_PRESETS: ReadonlyArray<Exclude<ReportsPreset, 'custom'>> = ['7', '30', 'month', 'lastMonth'];
export const MAX_REPORT_DAYS = 366;

function isDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function shiftDays(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/** The inclusive period of a preset ending on (or containing) `today`. */
export function presetRange(preset: Exclude<ReportsPreset, 'custom'>, today: string): { from: string; to: string } {
    if (preset === '7') return { from: shiftDays(today, -6), to: today };
    if (preset === '30') return { from: shiftDays(today, -29), to: today };
    const monthStart = `${today.slice(0, 7)}-01`;
    if (preset === 'month') return { from: monthStart, to: today };
    const lastMonthEnd = shiftDays(monthStart, -1);
    return { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd };
}

/** The dictionary key of what is wrong with a custom period, or null. */
export function rangeError(from: string, to: string): string | null {
    if (!from || !to || !isDate(from) || !isDate(to)) return 'reports.range.required';
    if (from > to) return 'reports.range.order';
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    return days > MAX_REPORT_DAYS ? 'reports.range.tooLong' : null;
}
