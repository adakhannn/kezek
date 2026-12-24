/**
 * Быстрые действия для операторов
 * 
 * Кнопки для подтверждения/отмены/отметки прихода без лишней навигации
 */

'use client';

import { canMarkAttendance as canMarkAttendanceRule, canCancel, canConfirm, type CancelReason } from '@core-domain/booking';
import { isCorrectable } from '@shared-client/bookingCorrection';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { CancelReasonDialog, ConfirmDialog, CorrectStatusDialog, MoveBookingDialog } from '@/components/dashboard';

interface QuickActionsProps {
    bookingId: string;
    status: 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';
    startAt: string;
    /** A visit of the live queue is moved only by the queue. */
    walkIn?: boolean;
    onConfirm: (id: string) => void;
    /** Resolves to true when the booking was cancelled: the reason dialog closes only then. */
    onCancel: (id: string, reason: CancelReason) => Promise<boolean>;
    onMarkAttendance: (id: string, attended: boolean) => void;
    /** The booking was moved to another time or master: the list is read again. */
    onMoved: () => void;
    /** «Выполнено» or «Не пришёл» may be corrected until this time (docs/FINANCE_RULES.md); null when it may not. */
    correctableUntil?: string | null;
    onCorrected: () => void;
    compact?: boolean;
}

export function QuickActions({
    bookingId,
    status,
    startAt,
    walkIn = false,
    onConfirm,
    onCancel,
    onMarkAttendance,
    onMoved,
    correctableUntil,
    onCorrected,
    compact = false,
}: QuickActionsProps) {
    const { t } = useLanguage();
    const timeZone = useBusinessTimeZone();
    const [moving, setMoving] = useState(false);
    const [correcting, setCorrecting] = useState(false);
    const [confirmDialog, setConfirmDialog] = useState<'confirm' | 'cancel' | 'attended' | 'noShow' | null>(null);

    const showMarkAttendance = canMarkAttendanceRule(status, { bookingStartAt: startAt });
    const showConfirm = canConfirm(status);
    const showCancel = canCancel(status);
    const showMove = !walkIn && status === 'confirmed' && new Date(startAt) > new Date();
    const showCorrect = (status === 'paid' || status === 'no_show') && isCorrectable(correctableUntil);

    const handleConfirm = () => {
        setConfirmDialog('confirm');
    };

    const handleCancel = () => {
        setConfirmDialog('cancel');
    };

    const handleAttended = () => {
        setConfirmDialog('attended');
    };

    const handleNoShow = () => {
        setConfirmDialog('noShow');
    };

    const executeAction = () => {
        if (!confirmDialog) return;

        switch (confirmDialog) {
            case 'confirm':
                onConfirm(bookingId);
                break;
            case 'attended':
                onMarkAttendance(bookingId, true);
                break;
            case 'noShow':
                onMarkAttendance(bookingId, false);
                break;
        }
        setConfirmDialog(null);
    };

    const asked = confirmDialog === 'cancel' ? null : confirmDialog;
    const dialogs = (
        <>
            <ConfirmDialog
                isOpen={asked !== null}
                title={
                    asked === 'confirm'
                        ? t('bookings.actions.confirmTitle', 'Подтвердить запись')
                        : asked === 'attended'
                        ? t('bookings.actions.attendedTitle', 'Отметить приход')
                        : t('bookings.actions.noShowTitle', 'Отметить неявку')
                }
                message={
                    asked === 'confirm'
                        ? t('bookings.actions.confirmMessage', 'Подтвердить эту запись?')
                        : asked === 'attended'
                        ? t('bookings.actions.attendedMessage', 'Отметить клиента как пришедшего?')
                        : t('bookings.actions.noShowMessage', 'Отметить клиента как не пришедшего?')
                }
                confirmLabel={t('bookings.actions.confirm', 'Подтвердить')}
                cancelLabel={t('bookings.actions.cancel', 'Отмена')}
                variant={asked === 'noShow' ? 'danger' : 'info'}
                onConfirm={executeAction}
                onCancel={() => setConfirmDialog(null)}
            />
            <CancelReasonDialog
                open={confirmDialog === 'cancel'}
                onClose={() => setConfirmDialog(null)}
                onSubmit={(reason) => onCancel(bookingId, reason)}
            />
            {moving ? (
                <MoveBookingDialog
                    booking={{ id: bookingId, startAt, timeZone }}
                    onClose={() => setMoving(false)}
                    onMoved={() => { setMoving(false); onMoved(); }}
                />
            ) : null}
            {correcting ? (
                <CorrectStatusDialog
                    bookingId={bookingId}
                    to={status === 'paid' ? 'no_show' : 'paid'}
                    onClose={() => setCorrecting(false)}
                    onCorrected={() => { setCorrecting(false); onCorrected(); }}
                />
            ) : null}
        </>
    );

    if (compact) {
        return (
            <>
                <div className="flex items-center gap-1">
                    {showConfirm && (
                        <button
                            onClick={handleConfirm}
                            className="p-1.5 text-[var(--status-info-text)] hover:bg-[var(--status-info-soft)] rounded transition-colors"
                            title={t('bookings.actions.confirm', 'Подтвердить')}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                            </svg>
                        </button>
                    )}
                    {showMove && (
                        <button
                            onClick={() => setMoving(true)}
                            className="p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] rounded transition-colors"
                            title={t('booking.move.open', 'Перенести или сменить мастера')}
                            aria-label={t('booking.move.open', 'Перенести или сменить мастера')}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8h13m0 0l-3-3m3 3l-3 3M20 16H7m0 0l3-3m-3 3l3 3" />
                            </svg>
                        </button>
                    )}
                    {showCancel && (
                        <button
                            onClick={handleCancel}
                            className="p-1.5 text-[var(--status-danger-text)] hover:bg-[var(--status-danger-soft)] rounded transition-colors"
                            title={t('bookings.actions.cancel', 'Отменить')}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    )}
                    {showMarkAttendance && (
                        <>
                            <button
                                onClick={handleAttended}
                                className="p-1.5 text-[var(--status-success-text)] hover:bg-[var(--status-success-soft)] rounded transition-colors"
                                title={t('bookings.actions.attended', 'Пришел')}
                            >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                            </button>
                            <button
                                onClick={handleNoShow}
                                className="p-1.5 text-[var(--status-warning-text)] hover:bg-[var(--status-warning-soft)] rounded transition-colors"
                                title={t('bookings.actions.noShow', 'Не пришел')}
                            >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </>
                    )}
                    {showCorrect && (
                        <button
                            onClick={() => setCorrecting(true)}
                            className="p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] rounded transition-colors"
                            title={t('booking.correct.open')}
                            aria-label={t('booking.correct.open')}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16.5 4.5l3 3L8 19H5v-3L16.5 4.5z" />
                            </svg>
                        </button>
                    )}
                </div>
                {dialogs}
            </>
        );
    }

    return (
        <>
            <div className="flex flex-wrap gap-2">
                {showConfirm && (
                    <button
                        onClick={handleConfirm}
                        className="px-3 py-2 text-xs sm:text-sm font-medium bg-[var(--status-info)] text-[var(--text-inverse)] rounded-lg hover:bg-[var(--status-info)] active:bg-[var(--status-info)] transition-colors shadow-sm hover:shadow"
                    >
                        {t('bookings.actions.confirm', 'Подтвердить')}
                    </button>
                )}
                {showMove && (
                    <button
                        onClick={() => setMoving(true)}
                        className="px-3 py-2 text-xs sm:text-sm font-medium border border-[var(--border-default)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--surface-raised)] transition-colors"
                        data-testid="booking-move"
                    >
                        {t('booking.move.short', 'Перенести')}
                    </button>
                )}
                {showCancel && (
                    <button
                        onClick={handleCancel}
                        className="px-3 py-2 text-xs sm:text-sm font-medium bg-[var(--status-danger)] text-[var(--text-inverse)] rounded-lg hover:bg-[var(--status-danger)] active:bg-[var(--status-danger)] transition-colors shadow-sm hover:shadow"
                    >
                        {t('bookings.actions.cancel', 'Отменить')}
                    </button>
                )}
                {showMarkAttendance && (
                    <>
                        <button
                            onClick={handleAttended}
                            className="px-3 py-2 text-xs sm:text-sm font-medium bg-[var(--status-success)] text-[var(--text-inverse)] rounded-lg hover:bg-[var(--status-success)] active:bg-[var(--status-success)] transition-colors shadow-sm hover:shadow"
                        >
                            {t('bookings.actions.attended', 'Пришел')}
                        </button>
                        <button
                            onClick={handleNoShow}
                            className="px-3 py-2 text-xs sm:text-sm font-medium bg-[var(--status-warning)] text-white rounded-lg hover:bg-[var(--status-warning)] active:bg-[var(--status-warning)] transition-colors shadow-sm hover:shadow"
                        >
                            {t('bookings.actions.noShow', 'Не пришел')}
                        </button>
                    </>
                )}
                {showCorrect && (
                    <button
                        onClick={() => setCorrecting(true)}
                        className="px-3 py-2 text-xs sm:text-sm font-medium border border-[var(--border-default)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--surface-raised)] transition-colors"
                        data-testid="booking-correct"
                    >
                        {t('booking.correct.open')}
                    </button>
                )}
            </div>
            {dialogs}
        </>
    );
}

