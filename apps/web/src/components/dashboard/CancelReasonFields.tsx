'use client';

import { CANCEL_REASON_CODES, CANCEL_REASON_TEXT_MAX, type CancelReasonCode } from '@core-domain/booking';
import { useId } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type CancelReasonFieldsProps = {
    label: string;
    code: CancelReasonCode | null;
    text: string;
    onCode: (code: CancelReasonCode) => void;
    onText: (text: string) => void;
    disabled?: boolean;
    /** A master's «Не смогу принять»: read by the managers, not by the client. */
    request?: boolean;
};

/** The reasons of a cancellation, of a move and of «Не смогу принять»: one list, and a text for «Другое» only. */
export function CancelReasonFields({ label, code, text, onCode, onText, disabled = false, request = false }: CancelReasonFieldsProps) {
    const { t } = useLanguage();
    const id = useId();
    return (
        <>
            <div role="radiogroup" aria-label={label} className="space-y-1">
                {CANCEL_REASON_CODES.map((value) => (
                    <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] px-2 text-[15px] text-[var(--text-primary)] hover:bg-[var(--surface-raised)]">
                        <input type="radio" name={`${id}-reason`} value={value} checked={code === value} disabled={disabled} onChange={() => onCode(value)} className="h-5 w-5 shrink-0" />
                        {t(request && value === 'master_unavailable' ? 'booking.cancelRequest.askReason' : `booking.cancelReason.${value}`)}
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
                        disabled={disabled}
                        placeholder={t('booking.cancelReason.otherLabel', 'Напишите причину')}
                        aria-describedby={`${id}-hint`}
                        onChange={(event) => onText(event.target.value)}
                        className="w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-base text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
                    />
                    <p id={`${id}-hint`} className="type-caption text-[var(--text-muted)]">
                        {request
                            ? t('booking.cancelRequest.askOtherHint', 'Текст увидят владелец и администраторы. Не пишите о здоровье и личных делах. От 5 до 200 символов.')
                            : t('booking.cancelReason.otherHint', 'Клиент увидит этот текст. Не пишите о здоровье и личных делах. От 5 до 200 символов.')}
                    </p>
                </div>
            ) : null}
        </>
    );
}
