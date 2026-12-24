'use client';

import { buildCancelReason, type CancelReason, type CancelReasonCode } from '@core-domain/booking';
import { useEffect, useState } from 'react';

import { CancelReasonFields } from './CancelReasonFields';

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
    /** The button that changes nothing; without it «Не отменять» / «Не отправлять». */
    keepLabel?: string;
    /** request: a master's «Не смогу принять» to the managers; the client sees nothing of it. */
    mode?: 'cancel' | 'request';
    /** Picked when the dialog opens. */
    initialCode?: CancelReasonCode | null;
};

/**
 * Why the business cancels a client's booking (docs/BOOKING_CANCELLATION.md): one tap on a reason, then the cancel
 * button; only «Другое» needs a text. The client sees the reason, so nothing can be sent without one. The same list asks
 * a master why they cannot take the visit (`mode` request).
 */
export function CancelReasonDialog({ open, onClose, onSubmit, title, submitLabel, keepLabel, mode = 'cancel', initialCode = null }: CancelReasonDialogProps) {
    const { t } = useLanguage();
    const [code, setCode] = useState<CancelReasonCode | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const reason = buildCancelReason(code, text);
    const request = mode === 'request';
    const heading = title ?? (request ? t('booking.cancelRequest.askTitle', 'Почему не сможете принять?') : t('booking.cancelReason.title', 'Почему отменяете запись?'));

    useEffect(() => {
        setCode(open ? initialCode : null);
        setText('');
        // Only on opening: a refreshed page must not undo what was picked.
        // eslint-disable-next-line react-hooks/exhaustive-deps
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
            title={heading}
            description={request
                ? t('booking.cancelRequest.askHint', 'Причину увидят владелец и администраторы: они решат, что делать. До их ответа запись остаётся, клиент ничего не узнает.')
                : t('booking.cancelReason.hint', 'Клиент увидит причину и ссылку, чтобы записаться снова.')}
            size="sm"
            variant="sheet"
            dismissible={!busy}
            footer={
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
                        {keepLabel ?? (request ? t('booking.cancelRequest.askKeep', 'Не отправлять') : t('booking.visit.cancelKeep', 'Не отменять'))}
                    </Button>
                    <Button type="button" variant={request ? 'primary' : 'danger'} onClick={() => void submit()} disabled={!reason || busy} isLoading={busy}>
                        {submitLabel ?? (request ? t('booking.cancelRequest.askSubmit', 'Отправить') : t('booking.visit.cancel', 'Отменить запись'))}
                    </Button>
                </div>
            }
        >
            <CancelReasonFields label={heading} code={code} text={text} onCode={setCode} onText={setText} disabled={busy} request={request} />
        </Dialog>
    );
}
