'use client';

import type { CancelReason } from '@core-domain/booking';
import { isCorrectable } from '@shared-client/bookingCorrection';
import { requestReasonLabel } from '@shared-client/bookingHistory';
import type { BookingHistoryDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CancelReasonDialog } from '@/components/dashboard/CancelReasonDialog';
import { CorrectStatusDialog } from '@/components/dashboard/CorrectStatusDialog';
import { MoveBookingDialog } from '@/components/dashboard/MoveBookingDialog';
import { buttonStyles } from '@/components/ui/Button';

type Asking = 'request' | 'accept' | 'cancel';

const DANGER = 'inline-flex min-h-11 w-full items-center justify-center rounded-[var(--radius-control)] px-4 text-[15px] font-medium text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60';
const CARD = 'space-y-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4';

/**
 * What the team may do about a visit that will not happen (docs/BOOKING_CANCELLATION.md): a master says «Не смогу
 * принять» or takes it back, a manager decides or moves it, whoever may cancel cancels with a reason. The server sends what the
 * reader may do now (`actions`), so a server of before the requests shows nothing here. A finished visit has none of it: its owner
 * corrects a wrong «Выполнено» or «Не пришёл» for a day (docs/FINANCE_RULES.md), the others read who can and until when.
 */
export function BookingTeamActions({ bookingId, history, startAt, timeZone }: { bookingId: string; history: BookingHistoryDto; startAt: string; timeZone: string }) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [asking, setAsking] = useState<Asking | null>(null);
    const [moving, setMoving] = useState(false);
    const [correcting, setCorrecting] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { request, actions } = history;
    const correction = isCorrectable(history.correction?.until) ? history.correction ?? null : null;
    const canMove = actions?.can_move === true;
    const canCancel = actions?.can_cancel === true && actions.can_decide !== true;
    // «/booking/<id>#move» and «#cancel» (the list of a refused schedule change, «Нужно решить»): the step opens at once, and only once.
    useEffect(() => {
        const { hash } = window.location;
        if (!(canMove && hash === '#move') && !(canCancel && hash === '#cancel')) return;
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        if (hash === '#move') setMoving(true);
        else setAsking('cancel');
    }, [canMove, canCancel]);
    // The error outlives the buttons: «уже решили» comes together with a page that has none.
    if (!error && !correction && (!actions || !Object.values(actions).some(Boolean))) return null;

    /** The dialog closes either way: the page shows what is true now, and a refusal is said under the buttons. */
    const send = async (path: 'cancel' | 'cancel-request', body: Record<string, unknown>): Promise<boolean> => {
        const failed = t('booking.cancelRequest.error', 'Не удалось сохранить. Обновите страницу и попробуйте ещё раз.');
        setBusy(true);
        setError(null);
        try {
            const response = await fetch(`/api/bookings/${bookingId}/${path}`, {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
            });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            if (!response.ok || !json?.ok) setError(json?.message || failed);
            router.refresh();
        } catch {
            setError(failed);
        } finally {
            setBusy(false);
        }
        return true;
    };

    const submit = (reason: CancelReason) => asking === 'request'
        ? send('cancel-request', { action: 'request', ...reason })
        : asking === 'accept' && request
            ? send('cancel-request', { action: 'accept', request_id: request.id, ...reason })
            : send('cancel', { ...reason });

    const label = request ? requestReasonLabel(request) : null;
    const reasonText = !label ? '' : label.kind === 'text' ? label.text
        : t(label.kind === 'busy' ? 'booking.cancelRequest.askReason' : `booking.cancelReason.${label.code}`);
    const correctUntil = correction ? formatVisitWhen(correction.until, null, locale, timeZone) : '';
    const reasonLine = reasonText ? (
        <p className="break-words text-[15px] text-[var(--text-primary)]">
            {t('booking.cancelRequest.reason', 'Причина: {reason}').replace('{reason}', () => reasonText)}
        </p>
    ) : null;

    return (
        <section className="space-y-3" data-testid="booking-team-actions">
            {actions?.can_decide && request ? (
                <div className={CARD} data-testid="booking-request-decide">
                    <h2 className="kz-type-title text-[var(--text-primary)]">
                        {request.staff_name
                            ? t('booking.cancelRequest.title', '{name} не сможет принять').replace('{name}', () => request.staff_name ?? '')
                            : t('booking.cancelRequest.titleNoName', 'Мастер не сможет принять')}
                    </h2>
                    {reasonLine}
                    <p className="text-sm text-[var(--text-secondary)]">
                        {t('booking.cancelRequest.decideHint', 'Клиент пока ничего не знает. Если оставите запись, мастер получит сообщение.')}
                    </p>
                    <div className="flex flex-col gap-2">
                        {actions.can_move ? (
                            <button type="button" className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })} disabled={busy} onClick={() => setMoving(true)} data-testid="booking-request-move">
                                {t('booking.move.decide', 'Передать другому или перенести')}
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })}
                            disabled={busy}
                            onClick={() => void send('cancel-request', { action: 'decline', request_id: request.id })}
                            data-testid="booking-request-decline"
                        >
                            {t('booking.cancelRequest.decline', 'Оставить запись')}
                        </button>
                        <button type="button" className={DANGER} disabled={busy} onClick={() => setAsking('accept')} data-testid="booking-request-accept">
                            {t('booking.cancelRequest.accept', 'Отменить запись')}
                        </button>
                    </div>
                </div>
            ) : actions?.can_withdraw && request ? (
                <div className={CARD} data-testid="booking-request-sent">
                    <h2 className="kz-type-title text-[var(--text-primary)]">{t('booking.cancelRequest.sentTitle', 'Вы сообщили, что не сможете принять')}</h2>
                    {reasonLine}
                    <p className="text-sm text-[var(--text-secondary)]">
                        {t('booking.cancelRequest.sentHint', 'Владелец и администраторы получили сообщение. До их ответа запись остаётся, клиент ничего не знает.')}
                    </p>
                    <button
                        type="button"
                        className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })}
                        disabled={busy}
                        onClick={() => void send('cancel-request', { action: 'withdraw' })}
                        data-testid="booking-request-withdraw"
                    >
                        {t('booking.cancelRequest.withdraw', 'Я смогу принять')}
                    </button>
                </div>
            ) : null}
            {actions?.can_request ? (
                <button
                    type="button"
                    className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })}
                    disabled={busy}
                    onClick={() => setAsking('request')}
                    data-testid="booking-request-open"
                >
                    {t('booking.cancelRequest.ask', 'Не смогу принять')}
                </button>
            ) : null}
            {actions?.can_move && !actions.can_decide ? (
                <button type="button" className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} disabled={busy} onClick={() => setMoving(true)} data-testid="booking-team-move">
                    {t('booking.move.open', 'Перенести или сменить мастера')}
                </button>
            ) : null}
            {actions?.can_cancel && !actions.can_decide ? (
                <button type="button" className={DANGER} disabled={busy} onClick={() => setAsking('cancel')} data-testid="booking-team-cancel">
                    {t('booking.visit.cancel', 'Отменить запись')}
                </button>
            ) : null}
            {correction?.allowed ? (
                <div className="space-y-2">
                    <button type="button" className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} disabled={busy} onClick={() => setCorrecting(true)} data-testid="booking-correct">
                        {t('booking.correct.open')}
                    </button>
                    <p className="text-center text-sm text-[var(--text-secondary)]">{t('booking.correct.until').replace('{when}', correctUntil)}</p>
                </div>
            ) : correction ? (
                <p className="text-sm text-[var(--text-secondary)]" data-testid="booking-correct-owner">{t('booking.correct.ownerOnly').replace('{when}', correctUntil)}</p>
            ) : null}
            {error ? <p role="alert" className="text-center text-sm text-[var(--status-danger)]">{error}</p> : null}
            <CancelReasonDialog
                open={asking !== null}
                onClose={() => setAsking(null)}
                onSubmit={submit}
                mode={asking === 'request' ? 'request' : 'cancel'}
                // The master's own words are for the managers, not for the client: only a ready-made reason is carried over.
                initialCode={asking === 'accept' && request && request.reason_code !== 'other' ? request.reason_code : null}
            />
            {moving ? (
                <MoveBookingDialog
                    booking={{ id: bookingId, startAt, timeZone }}
                    request={actions?.can_decide && request ? { id: request.id, reasonCode: request.reason_code !== 'other' ? request.reason_code : null } : null}
                    onClose={() => setMoving(false)}
                    onMoved={() => { setMoving(false); setError(null); router.refresh(); }}
                />
            ) : null}
            {correcting && correction ? (
                <CorrectStatusDialog
                    bookingId={bookingId}
                    to={correction.to}
                    onClose={() => setCorrecting(false)}
                    onCorrected={() => { setCorrecting(false); setError(null); router.refresh(); }}
                />
            ) : null}
        </section>
    );
}
