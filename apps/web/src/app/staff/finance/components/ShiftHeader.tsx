// apps/web/src/app/staff/finance/components/ShiftHeader.tsx


import type { Shift } from '../types';
import { financeDateLabel } from '../utils/calendar';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { formatLocalizedDate } from '@/lib/kyDateFormat';


interface ShiftHeaderProps {
    shiftDate: Date;
    timezone?: string;
    onShiftDateChange: (date: Date) => void;
    shift: Shift | null;
    status: 'open' | 'closed' | 'none';
    staffId?: string;
}

export function ShiftHeader({ timezone, shiftDate, shift, status }: ShiftHeaderProps) {
    const { t, locale } = useLanguage();

    return (
        <div className="flex flex-col sm:shrink-0 sm:flex-row sm:items-center sm:justify-between gap-4 p-4 bg-[var(--surface-raised)] rounded-lg border border-[var(--border-subtle)]">
            <div className="flex items-start gap-4 flex-1 flex-col md:flex-row">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                        <span className="text-sm font-medium text-[var(--text-primary)]">
                            {t('staff.finance.shift.current', 'Текущая смена')}
                        </span>
                    </div>
                    <div className="text-base text-[var(--text-secondary)]">
                        {/* The business time zone decides the day; its raw IANA name is not shown. */}
                        {financeDateLabel(shiftDate)?.split('-').reverse().join('.')}
                    </div>
                    {status === 'open' && shift && (
                        <div className="text-xs text-[var(--text-muted)] mt-1">
                            {t('staff.finance.shift.opened', 'Открыта')}: {shift.opened_at ? formatLocalizedDate(new Date(shift.opened_at), locale, { timeZone: timezone, hour: '2-digit', minute: '2-digit' }) : '—'}
                        </div>
                    )}
                    {status === 'none' && (
                        <div className="text-xs text-[var(--status-warning-text)] mt-1">
                            {t('staff.finance.shift.notCreated', 'Смена не открыта')}
                        </div>
                    )}
                </div>
                <div
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border-2 ${
                        status === 'open'
                            ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)] border-[var(--status-success-border)]'
                            : status === 'closed'
                                ? 'bg-[var(--surface-raised)] text-[var(--text-secondary)] border-[var(--border-default)]'
                                : 'bg-[var(--status-warning-soft)] text-[var(--status-warning-text)] border-[var(--status-warning-border)]'
                    }`}
                >
                    {status === 'open' && (
                        <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[var(--status-success)]" />
                            {t('staff.finance.shift.status.open', 'Открыта')}
                        </span>
                    )}
                    {status === 'closed' && (
                        <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[var(--border-strong)]" />
                            {t('staff.finance.shift.status.closed', 'Закрыта')}
                        </span>
                    )}
                    {status === 'none' && (
                        <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[var(--status-warning)]" />
                            {t('staff.finance.shift.status.notCreated', 'Не открыта')}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}

