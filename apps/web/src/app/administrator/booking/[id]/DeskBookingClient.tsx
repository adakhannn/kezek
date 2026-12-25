'use client';

import { formatVisitWhen } from '@shared-client/visitFormat';
import { formatInTimeZone } from 'date-fns-tz';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { deskPath } from '@/app/administrator/DeskHeader';
import { deskServices, deskStatusLabel } from '@/app/administrator/deskText';
import { BookingHistoryBlock } from '@/app/booking/[id]/BookingHistoryBlock';
import { BookingTeamActions } from '@/app/booking/[id]/BookingTeamActions';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusChip } from '@/components/ui/StatusChip';
import type { DeskBookingCard } from '@/lib/administrator/desk';

/** The booking as the administrator works with it: who, when, what to do next. No sums; the number is shown one at a time. */
export function DeskBookingClient({ booking }: { booking: DeskBookingCard }) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [phone, setPhone] = useState<string | null>(null);

    async function send(key: string, path: 'confirm' | 'attendance' | 'phone', body: object = {}): Promise<Record<string, unknown> | null> {
        setBusy(key);
        setError(null);
        try {
            const response = await fetch(`/api/administrator/bookings/${booking.id}/${path}`, {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
            });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string; data?: Record<string, unknown> } | null;
            if (response.ok && json?.ok) return json.data ?? {};
            setError(json?.message || t('administrator.failed'));
        } catch {
            setError(t('administrator.failed'));
        } finally {
            setBusy(null);
        }
        return null;
    }
    /** The page shows what is true after it, also when the command was refused. */
    const act = async (key: string, path: 'confirm' | 'attendance', body?: object) => { await send(key, path, body); router.refresh(); };

    const day = formatInTimeZone(booking.start_at, booking.time_zone, 'yyyy-MM-dd');
    const active = booking.status === 'hold' || booking.status === 'confirmed';
    const row = 'flex flex-col gap-0.5 px-4 py-3';
    const term = 'text-sm text-[var(--text-secondary)]';
    const value = 'break-words text-[15px] text-[var(--text-primary)]';
    return (
        <div className="mx-auto max-w-xl space-y-6" data-testid="desk-booking-card">
            <Link className="inline-flex min-h-11 items-center text-[15px] font-medium text-[var(--accent-text)]" href={deskPath('day', booking.branch_id, day)}>← {t('administrator.back')}</Link>
            <PageHeader
                title={formatVisitWhen(booking.start_at, booking.end_at, locale, booking.time_zone)}
                description={`${booking.business_name} · ${booking.branch_name}`}
                meta={<StatusChip status={booking.status} label={deskStatusLabel(booking.status, t)} />}
            />
            <dl className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                <div className={row}><dt className={term}>{t('administrator.client')}</dt><dd className={value}>{booking.client_name || t('administrators.noName')}</dd></div>
                <div className={row}>
                    <dt className={term}>{t('administrator.phone')}</dt>
                    <dd className={value} data-testid="desk-phone">
                        {phone ? <a className="underline" href={`tel:${phone}`}>{phone}</a> : booking.client_phone_masked ?? t('administrator.phoneNone')}
                    </dd>
                    {booking.client_phone_masked && !phone ? (
                        <dd className="mt-2 space-y-1">
                            <Button
                                type="button"
                                variant="outline"
                                isLoading={busy === 'phone'}
                                disabled={busy !== null}
                                onClick={async () => {
                                    const data = await send('phone', 'phone');
                                    if (typeof data?.phone === 'string') setPhone(data.phone);
                                }}
                            >
                                {t('administrator.phoneShow')}
                            </Button>
                            <p className={term}>{t('administrator.phoneHint')}</p>
                        </dd>
                    ) : null}
                </div>
                <div className={row}><dt className={term}>{t('administrator.service')}</dt><dd className={value}>{deskServices(booking.services, locale)}</dd></div>
                <div className={row}><dt className={term}>{t('administrator.master')}</dt><dd className={value}>{booking.staff_name || t('administrator.noMaster')}</dd></div>
                {booking.client_note ? <div className={row} data-testid="desk-booking-note"><dt className={term}>{t('booking.note.team')}</dt><dd className={value}>{booking.client_note}</dd></div> : null}
            </dl>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            <div className="flex flex-col gap-2">
                {booking.can_confirm ? <Button type="button" size="lg" fullWidth isLoading={busy === 'confirm'} disabled={busy !== null} onClick={() => void act('confirm', 'confirm')}>{t('administrator.confirm')}</Button> : null}
                {booking.can_attend ? (
                    <>
                        <Button type="button" size="lg" fullWidth isLoading={busy === 'attended'} disabled={busy !== null} onClick={() => void act('attended', 'attendance', { attended: true })}>{t('administrator.attended')}</Button>
                        {booking.can_no_show ? <Button type="button" size="lg" fullWidth variant="outline" isLoading={busy === 'noShow'} disabled={busy !== null} onClick={() => void act('noShow', 'attendance', { attended: false })}>{t('administrator.noShow')}</Button> : null}
                    </>
                ) : active ? <p className={term}>{booking.walk_in ? t('administrator.queueBooking') : t('administrator.attendLater')}</p> : null}
            </div>
            <BookingTeamActions bookingId={booking.id} history={booking.history} startAt={booking.start_at} timeZone={booking.time_zone} />
            <BookingHistoryBlock history={booking.history} timeZone={booking.time_zone} />
        </div>
    );
}
