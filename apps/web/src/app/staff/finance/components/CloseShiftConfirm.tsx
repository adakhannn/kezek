'use client';

import { NOTHING_AHEAD, type StaffDayAhead } from '@shared-client/queueBoard';
import { formatInTimeZone } from 'date-fns-tz';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { formatMoney } from '@/lib/finance/financeFormat';

interface CloseShiftConfirmProps {
    open: boolean;
    /** The owner closes a master's shift: the share is «Мастеру», not «Вам». */
    isOwnerView: boolean;
    clientsCount: number;
    /** Services only; consumables are not part of the turnover. */
    turnover: number;
    masterShare: number;
    /** The shift of today: with it the online booking for today and the live queue end. */
    closesToday: boolean;
    /** Who is still ahead of this master today. Null while it is being read. */
    ahead?: StaffDayAhead | null;
    timezone?: string;
    onCancel: () => void;
    onConfirm: () => void;
}

/** «Закрыть смену?» with the day's totals and what closing means for the clients who are still ahead. */
export function CloseShiftConfirm({
    open, isOwnerView, clientsCount, turnover, masterShare, closesToday, ahead = NOTHING_AHEAD, timezone = 'Asia/Bishkek', onCancel, onConfirm,
}: CloseShiftConfirmProps) {
    const { t, locale } = useLanguage();
    const template = isOwnerView
        ? t('staff.finance.closeConfirm.messageOwner', 'Клиентов: {count} · Выручка {turnover} · Мастеру {share}. После закрытия добавить клиентов нельзя.')
        : t('staff.finance.closeConfirm.messageStaff', 'Клиентов: {count} · Выручка {turnover} · Вам {share}. После закрытия добавить клиентов нельзя.');
    const counted = (who: 'queue' | 'booked', count: number) =>
        t(`staff.finance.closeConfirm.${who}.${bookingCountForm(count, locale)}`).replace('{count}', String(count));
    const notes = closesToday ? [
        ahead?.serving ? t('staff.finance.closeConfirm.serving') : null,
        t(isOwnerView ? 'staff.finance.closeConfirm.onlineOwner' : 'staff.finance.closeConfirm.onlineStaff'),
        ahead?.unknown ? t('staff.finance.closeConfirm.unknown') : null,
        ahead?.waiting ? counted('queue', ahead.waiting) : null,
        ahead?.nextAt ? counted('booked', ahead.booked).replace('{time}', formatInTimeZone(ahead.nextAt, timezone, 'HH:mm')) : null,
    ] : [];
    const totals = template
        .replace('{count}', String(clientsCount))
        .replace('{turnover}', formatMoney(turnover, locale, t))
        .replace('{share}', formatMoney(masterShare, locale, t));

    return (
        <ConfirmDialog
            open={open}
            onClose={onCancel}
            onConfirm={onConfirm}
            title={t('staff.finance.closeConfirm.title', 'Закрыть смену?')}
            message={(
                <div className="type-body space-y-2 text-[var(--text-secondary)]">
                    {[totals, ...notes].filter(Boolean).map((line) => <p key={line}>{line}</p>)}
                </div>
            )}
            confirmLabel={t('staff.finance.closeConfirm.confirm', 'Закрыть смену')}
            cancelLabel={t('staff.finance.closeConfirm.cancel', 'Не закрывать')}
            confirmVariant="danger"
            isLoading={ahead === null}
        />
    );
}
