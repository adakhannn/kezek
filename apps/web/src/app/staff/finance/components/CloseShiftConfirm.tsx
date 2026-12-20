'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { formatMoney } from '@/lib/finance/financeFormat';

interface CloseShiftConfirmProps {
    open: boolean;
    /** The owner closes a master's shift: the share is «Мастеру», not «Вам». */
    isOwnerView: boolean;
    clientsCount: number;
    /** Services only; consumables are not part of the turnover. */
    turnover: number;
    masterShare: number;
    onCancel: () => void;
    onConfirm: () => void;
}

/** «Закрыть смену?» with the day's totals: after the close no client can be added. */
export function CloseShiftConfirm({ open, isOwnerView, clientsCount, turnover, masterShare, onCancel, onConfirm }: CloseShiftConfirmProps) {
    const { t, locale } = useLanguage();
    const template = isOwnerView
        ? t('staff.finance.closeConfirm.messageOwner', 'Клиентов: {count} · Выручка {turnover} · Мастеру {share}. После закрытия добавить клиентов нельзя.')
        : t('staff.finance.closeConfirm.messageStaff', 'Клиентов: {count} · Выручка {turnover} · Вам {share}. После закрытия добавить клиентов нельзя.');
    const message = template
        .replace('{count}', String(clientsCount))
        .replace('{turnover}', formatMoney(turnover, locale, t))
        .replace('{share}', formatMoney(masterShare, locale, t));

    return (
        <ConfirmDialog
            open={open}
            onClose={onCancel}
            onConfirm={onConfirm}
            title={t('staff.finance.closeConfirm.title', 'Закрыть смену?')}
            message={message}
            confirmLabel={t('staff.finance.closeConfirm.confirm', 'Закрыть смену')}
            cancelLabel={t('staff.finance.closeConfirm.cancel', 'Не закрывать')}
            confirmVariant="danger"
        />
    );
}
