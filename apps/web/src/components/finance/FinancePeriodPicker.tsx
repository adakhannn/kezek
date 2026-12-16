'use client';

import { useId } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

export type FinancePickerPeriod = 'day' | 'month' | 'year' | 'all';

type Translate = (key: string, fallback?: string) => string;

/** The day anchor moved by whole periods: a day, a month (from its first day) or a year. */
export function stepFinanceAnchor(period: FinancePickerPeriod, anchor: string, step: number): string {
    const [year, month, day] = anchor.slice(0, 10).split('-').map(Number);
    if (!year) return anchor;
    if (period === 'year') return `${year + step}-01-01`;
    const value = period === 'month'
        ? new Date(Date.UTC(year, (month || 1) - 1 + step, 1))
        : new Date(Date.UTC(year, (month || 1) - 1, (day || 1) + step));
    return value.toISOString().slice(0, 10);
}

/** «7 декабря 2026», «декабрь 2026», «2026» in the UI language (Kyrgyz without ICU). */
export function financePeriodTitle(period: FinancePickerPeriod, anchor: string, locale: string): string {
    const day = anchor.slice(0, 10);
    if (!day) return '';
    if (period === 'year') return day.slice(0, 4);
    const date = new Date(`${period === 'month' ? `${day.slice(0, 7)}-01` : day}T12:00:00Z`);
    return formatLocalizedDate(date, locale, period === 'month'
        ? { month: 'long', year: 'numeric', timeZone: 'UTC' }
        : { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }, 'en-GB');
}

function inputValue(period: FinancePickerPeriod, anchor: string): string {
    return period === 'day' ? anchor.slice(0, 10) : period === 'month' ? anchor.slice(0, 7) : anchor.split('-')[0];
}

function anchorFromInput(period: FinancePickerPeriod, value: string): string {
    if (!value) return '';
    return period === 'month' ? `${value}-01` : period === 'year' ? `${value}-01-01` : value;
}

/** The label of a period button; the Russian fallbacks stay inside t() so the i18n gate sees keyed text. */
function periodLabel(period: FinancePickerPeriod, t: (key: string, fallback?: string) => string): string {
    switch (period) {
        case 'day': return t('finance.period.day', 'День');
        case 'month': return t('finance.period.month', 'Месяц');
        case 'year': return t('finance.period.year', 'Год');
        default: return t('finance.period.all', 'Всё время');
    }
}

/**
 * The finance period picker of the site, the same as the app's (FinancePeriodPicker): period tabs,
 * then ‹ the shown day / month / year › with a calendar field and a reload. «Всё время» has no arrows.
 * `maxDate` (business-local YYYY-MM-DD) stops the forward arrow at the current period.
 */
export function FinancePeriodPicker<P extends FinancePickerPeriod>({
    period, periods, anchor, onPeriodChange, onAnchorChange, onRefresh, loading = false, maxDate, t, children, testId = 'finance-period-picker',
}: {
    period: P;
    periods: readonly P[];
    /** The business-local day anchor of the period (YYYY-MM-DD). */
    anchor: string;
    onPeriodChange: (period: P) => void;
    onAnchorChange: (anchor: string) => void;
    onRefresh?: () => void;
    loading?: boolean;
    maxDate?: string;
    t: Translate;
    /** Extra controls next to the reload (the owner's branch choice). */
    children?: React.ReactNode;
    testId?: string;
}) {
    const { locale } = useLanguage();
    const inputId = useId();
    const stepped = period !== 'all';
    const next = stepped && anchor ? stepFinanceAnchor(period, anchor, 1) : '';
    const nextDisabled = loading || !next || (!!maxDate && next > maxDate);
    const arrow = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800';

    return (
        <div className="space-y-3" data-testid={testId}>
            <div className="flex flex-wrap items-center gap-2">
                {periods.map((value) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={period === value}
                        onClick={() => onPeriodChange(value)}
                        className={`min-h-[44px] rounded-lg px-4 text-sm font-medium transition-colors ${
                            period === value
                                ? 'bg-indigo-600 text-white'
                                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                        }`}
                    >
                        {periodLabel(value, t)}
                    </button>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {stepped && (
                    <>
                        <button
                            type="button"
                            className={arrow}
                            disabled={loading || !anchor}
                            onClick={() => onAnchorChange(stepFinanceAnchor(period, anchor, -1))}
                            aria-label={t('finance.period.previous', 'Предыдущий период')}
                        >
                            <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                        </button>
                        <div className="order-1 min-w-0 flex-1 basis-[calc(100%-7rem)] text-center sm:order-none sm:min-w-[10rem] sm:flex-none sm:basis-auto">
                            <div className="text-base font-semibold text-gray-900 dark:text-gray-100" aria-live="polite">{financePeriodTitle(period, anchor, locale)}</div>
                        </div>
                        <button
                            type="button"
                            className={`${arrow} order-2 sm:order-none`}
                            disabled={nextDisabled}
                            onClick={() => onAnchorChange(next)}
                            aria-label={t('finance.period.next', 'Следующий период')}
                        >
                            <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                        </button>
                        <label htmlFor={inputId} className="sr-only">{t('finance.period.pick', 'Выбрать дату')}</label>
                        <input
                            id={inputId}
                            type={period === 'year' ? 'number' : period === 'month' ? 'month' : 'date'}
                            value={inputValue(period, anchor)}
                            max={maxDate ? inputValue(period, maxDate) : undefined}
                            disabled={loading && !anchor}
                            onChange={(event) => onAnchorChange(anchorFromInput(period, event.target.value))}
                            className="order-3 h-11 min-w-36 flex-1 sm:min-w-0 rounded-lg border border-gray-300 bg-white px-3 sm:order-none sm:flex-none text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                        />
                    </>
                )}
                <div className="order-4 ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 sm:order-none">
                    {children}
                    {onRefresh && (
                        <button
                            type="button"
                            onClick={onRefresh}
                            disabled={loading}
                            className="min-h-[44px] whitespace-nowrap rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                        >
                            {loading ? t('finance.loading', 'Загрузка...') : t('finance.update', 'Обновить')}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
