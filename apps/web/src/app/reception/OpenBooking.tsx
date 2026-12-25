'use client';

import type { CancelReason } from '@core-domain/booking';
import { formatVisitWhen } from '@shared-client/visitFormat';
import { useMemo, useState } from 'react';

import { PollNotice } from './PollNotice';
import { deskPost, isUnknown } from './deskApi';
import { useDeskPoll } from './useDeskPoll';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { deskServices, deskStatusLabel } from '@/app/administrator/deskText';
import { BookingHistoryBlock } from '@/app/booking/[id]/BookingHistoryBlock';
import { CancelReasonDialog } from '@/components/dashboard/CancelReasonDialog';
import { MoveBookingDialog } from '@/components/dashboard/MoveBookingDialog';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import type { ReceptionBookingCard } from '@/lib/reception/screenTypes';

/** One booking at the open desk: who, when, what to do next. No sums; the number of the client is opened one at a time and counted. */
export function OpenBooking({ id, request, timeZone, onBack }: { id: string; request: typeof fetch; timeZone: string; onBack: () => void }) {
    const { t, locale } = useLanguage();
    const poll = useDeskPoll<ReceptionBookingCard>(request, `/bookings/${id}`);
    const { data: booking, reload } = poll;
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [phone, setPhone] = useState<string | null>(null);
    const [dialog, setDialog] = useState<'cancel' | 'move' | null>(null);
    const moveApi = useMemo(() => ({ base: '/api/reception/bookings', request }), [request]);

    /**
     * The page shows what is true after the command, also when it was refused. Without an answer the command may have been done: the card is read
     * again, and pressing once more is safe, because marking and cancelling twice leave the booking as once.
     */
    async function send<T>(key: string, path: string, body: object = {}, reread = true): Promise<T | null> {
        setBusy(key);
        const answer = await deskPost<T>(request, `/bookings/${id}/${path}`, body);
        if (reread) await reload();
        setError(answer.ok ? null : isUnknown(answer) ? t(key === 'phone' ? 'reception.unknown.phone' : 'reception.unknown.booking') : answer.message ?? t('administrator.failed'));
        setBusy(null);
        return answer.ok ? answer.data : null;
    }

    const back = <Button type="button" variant="ghost" onClick={onBack}>← {t('administrator.back')}</Button>;
    const connection = <PollNotice poll={poll} timeZone={timeZone} retry={() => void reload()} />;
    if (!booking) return <div className="space-y-4">{back}{poll.failure ? connection : <p role="status" className="text-[15px] text-[var(--text-secondary)]">{t('reception.loading')}</p>}</div>;
    const active = booking.status === 'hold' || booking.status === 'confirmed';
    const actions = booking.history.actions;
    const row = 'flex flex-col gap-0.5 px-4 py-3';
    const term = 'text-sm text-[var(--text-secondary)]';
    const value = 'break-words text-[15px] text-[var(--text-primary)]';
    return (
        <div className="mx-auto max-w-[40rem] space-y-5" data-testid="reception-booking-card">
            {back}
            {connection}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="type-section-title text-[var(--text-primary)]">{formatVisitWhen(booking.start_at, booking.end_at, locale, booking.time_zone)}</h2>
                <StatusChip status={booking.status} label={deskStatusLabel(booking.status, t)} />
            </div>
            <dl className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                <div className={row}><dt className={term}>{t('administrator.client')}</dt><dd className={value}>{booking.client_name || t('administrators.noName')}</dd></div>
                <div className={row}>
                    <dt className={term}>{t('administrator.phone')}</dt>
                    <dd className={value} data-testid="reception-phone">{phone ? <a className="underline" href={`tel:${phone}`}>{phone}</a> : booking.client_phone_masked ?? t('administrator.phoneNone')}</dd>
                    {booking.client_phone_masked && !phone ? (
                        <dd className="mt-2 space-y-1">
                            <Button
                                type="button"
                                variant="outline"
                                isLoading={busy === 'phone'}
                                disabled={busy !== null}
                                onClick={async () => setPhone((await send<{ phone: string }>('phone', 'phone', {}, false))?.phone ?? null)}
                            >
                                {t('administrator.phoneShow')}
                            </Button>
                            <p className={term}>{t('administrator.phoneHint')}</p>
                        </dd>
                    ) : null}
                </div>
                <div className={row}><dt className={term}>{t('administrator.service')}</dt><dd className={value}>{deskServices(booking.services, locale)}</dd></div>
                <div className={row}><dt className={term}>{t('administrator.master')}</dt><dd className={value}>{booking.staff_name || t('administrator.noMaster')}</dd></div>
                {booking.client_note ? <div className={row}><dt className={term}>{t('booking.note.team')}</dt><dd className={value}>{booking.client_note}</dd></div> : null}
            </dl>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            <div className="flex flex-col gap-2">
                {booking.can_attend ? (
                    <>
                        <Button type="button" size="lg" fullWidth isLoading={busy === 'attended'} disabled={busy !== null} onClick={() => void send('attended', 'attendance', { attended: true })}>{t('administrator.attended')}</Button>
                        {booking.can_no_show ? <Button type="button" size="lg" fullWidth variant="outline" isLoading={busy === 'noShow'} disabled={busy !== null} onClick={() => void send('noShow', 'attendance', { attended: false })}>{t('administrator.noShow')}</Button> : null}
                    </>
                ) : booking.in_shift ? <p className={term}>{t('reception.inShift')}</p>
                    : active ? <p className={term}>{booking.walk_in ? t('administrator.queueBooking') : t('administrator.attendLater')}</p> : null}
                {actions?.can_move ? <Button type="button" size="lg" fullWidth variant="outline" disabled={busy !== null} onClick={() => setDialog('move')}>{t('booking.move.open')}</Button> : null}
                {actions?.can_cancel ? <Button type="button" size="lg" fullWidth variant="ghost" disabled={busy !== null} onClick={() => setDialog('cancel')}>{t('booking.visit.cancel')}</Button> : null}
            </div>
            <BookingHistoryBlock history={booking.history} timeZone={booking.time_zone} />
            <CancelReasonDialog open={dialog === 'cancel'} onClose={() => setDialog(null)} onSubmit={async (reason: CancelReason) => { await send('cancel', 'cancel', reason); return true; }} />
            {dialog === 'move' ? (
                <MoveBookingDialog
                    booking={{ id, startAt: booking.start_at, timeZone: booking.time_zone }}
                    api={moveApi}
                    onClose={() => { setDialog(null); void reload(); }}
                    onMoved={() => { setDialog(null); setError(null); void reload(); }}
                />
            ) : null}
        </div>
    );
}
