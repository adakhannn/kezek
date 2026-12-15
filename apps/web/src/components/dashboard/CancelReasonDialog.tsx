'use client';

import { buildCancelReason, CANCEL_REASON_CODES, CANCEL_REASON_TEXT_MAX, type CancelReason, type CancelReasonCode } from '@core-domain/booking';
import { useEffect, useId, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

type CancelReasonDialogProps = {
    open: boolean;
    onClose: () => void;
    /** True when it is done: the dialog closes. False keeps it open with what was picked and typed. */
    onSubmit: (reason: CancelReason) => Promise<boolean>;
    title?: string;
    submitLabel?: string;
};

/**
 * Why the business cancels a client's booking (docs/BOOKING_CANCELLATION.md): one tap on a reason, then the cancel
 * button; only «Другое» needs a text. The client sees the reason, so nothing can be sent without one.
 */
export function CancelReasonDialog({ open, onClose, onSubmit, title, submitLabel }: CancelReasonDialogProps) {
    const { t } = useLanguage();
    const id = useId();
    const [code, setCode] = useState<CancelReasonCode | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const reason = buildCancelReason(code, text);

    useEffect(() => {
        if (open) return;
        setCode(null);
        setText('');
    }, [open]);

    const submit = async () => {
        if (!reason || busy) return;
        setBusy(true);
        try {
            if (await onSubmit(reason)) onClose();
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            onClose={() => { if (!busy) onClose(); }}
            title={title ?? t('booking.cancelReason.title', 'Почему отменяете запись?')}
            description={t('booking.cancelReason.hint', 'Клиент увидит причину и ссылку, чтобы записаться снова.')}
            size="sm"
            variant="sheet"
            dismissible={!busy}
            footer={
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('booking.visit.cancelKeep', 'Не отменять')}</Button>
                    <Button type="button" variant="danger" onClick={() => void submit()} disabled={!reason || busy} isLoading={busy}>
                        {submitLabel ?? t('booking.visit.cancel', 'Отменить запись')}
                    </Button>
                </div>
            }
        >
            <div role="radiogroup" aria-label={title ?? t('booking.cancelReason.title', 'Почему отменяете запись?')} className="space-y-1">
                {CANCEL_REASON_CODES.map((value) => (
                    <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] px-2 text-[15px] text-[var(--text-primary)] hover:bg-[var(--surface-raised)]">
                        <input type="radio" name={`${id}-reason`} value={value} checked={code === value} disabled={busy} onChange={() => setCode(value)} className="h-5 w-5 shrink-0" />
                        {t(`booking.cancelReason.${value}`)}
                    </label>
                ))}
            </div>
            {code === 'other' ? (
                <div className="mt-2 space-y-1">
                    <label htmlFor={`${id}-text`} className="sr-only">{t('booking.cancelReason.otherLabel', 'Напишите причину')}</label>
                    <textarea
                        id={`${id}-text`}
                        value={text}
                        rows={3}
                        maxLength={CANCEL_REASON_TEXT_MAX}
                        disabled={busy}
                        placeholder={t('booking.cancelReason.otherLabel', 'Напишите причину')}
                        aria-describedby={`${id}-hint`}
                        onChange={(event) => setText(event.target.value)}
                        className="w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-base text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
                    />
                    <p id={`${id}-hint`} className="type-caption text-[var(--text-muted)]">
                        {t('booking.cancelReason.otherHint', 'Клиент увидит этот текст. Не пишите о здоровье и личных делах. От 5 до 200 символов.')}
                    </p>
                </div>
            ) : null}
        </Dialog>
    );
}
