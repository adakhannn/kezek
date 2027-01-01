'use client';

import { type ClosedDay, closedDayText, closureSentences } from '@shared-client/branchClosures';
import { fillText } from '@shared-client/fillText';
import { formatInTimeZone } from 'date-fns-tz';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { DeskHeader, deskPath } from './DeskHeader';
import { deskServices, deskStatusLabel } from './deskText';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CancelRequestsPanel } from '@/app/dashboard/bookings/components/CancelRequestsPanel';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { StatusChip } from '@/components/ui/StatusChip';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { AdministratorBranch } from '@/lib/administrator/access';
import type { DeskBooking } from '@/lib/administrator/desk';
import { shiftDay } from '@/lib/administrator/deskDay';
import { onActiveAgain, shouldPollNow } from '@/lib/userActivity';

const REFRESH_MS = 60_000;

/** The day of one branch: the masters' requests first, then the bookings in the order of time. Read again every minute while visible and in use. */
export function DeskDayClient({ branches, branch, day, today, bookings, closed = null }: {
    branches: AdministratorBranch[]; branch: AdministratorBranch; day: string; today: string; bookings: DeskBooking[];
    /** The branch is closed on this day: there are no free times to book, and the bookings below still have to be settled. */
    closed?: ClosedDay | null;
}) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    useEffect(() => {
        // A refresh renders the page on the server: only for a visible page in use (audit A4).
        const refresh = () => { if (shouldPollNow()) router.refresh(); };
        const timer = setInterval(refresh, REFRESH_MS);
        document.addEventListener('visibilitychange', refresh);
        const back = onActiveAgain(() => router.refresh());
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); back(); };
    }, [router]);

    const clock = (iso: string) => formatInTimeZone(iso, branch.timeZone, 'HH:mm');
    return (
        <>
            <DeskHeader tab="day" branches={branches} branchId={branch.id} day={day} />
            <CancelRequestsPanel bizId={branch.bizId} timeZone={branch.timeZone} bookingPath="/administrator/booking" />
            <div className="flex flex-wrap items-end gap-2">
                <div className="flex w-full items-end gap-2 sm:w-auto">
                    <Link className={buttonStyles({ variant: 'outline' })} href={deskPath('day', branch.id, shiftDay(day, -1))} aria-label={t('administrator.prevDay')}>←</Link>
                    <Input
                        type="date"
                        containerClassName="min-w-0 flex-1 sm:min-w-44"
                        label={t('administrator.date')}
                        value={day}
                        onChange={(event) => { if (event.target.value) router.push(deskPath('day', branch.id, event.target.value)); }}
                    />
                    <Link className={buttonStyles({ variant: 'outline' })} href={deskPath('day', branch.id, shiftDay(day, 1))} aria-label={t('administrator.nextDay')}>→</Link>
                </div>
                {day !== today ? <Link className={buttonStyles({ variant: 'ghost' })} href={deskPath('day', branch.id)}>{t('administrator.today')}</Link> : null}
            </div>
            {closed ? <div data-testid="desk-branch-closed">
                <AlertBanner variant="warning" compact message={closureSentences(closedDayText(closed, day, today, locale, t), closed.note)} />
            </div> : null}
            {bookings.length === 0 ? <EmptyState compact title={t('administrator.empty')} /> : (
                <ul aria-label={t('administrator.tab.day')} className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)]">
                    {bookings.map((booking) => (
                        <li key={booking.id}>
                            <Link
                                href={`/administrator/booking/${booking.id}`}
                                className="flex min-h-11 items-start justify-between gap-3 px-4 py-3 hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                data-testid="desk-booking"
                            >
                                <span className="min-w-0">
                                    <span className="block break-words text-[15px] font-medium text-[var(--text-primary)]">{clock(booking.start_at)}–{clock(booking.end_at)} · {booking.client_name || t('administrator.client')}</span>
                                    <span className="block break-words text-sm text-[var(--text-secondary)]">{[deskServices(booking.services, locale), booking.staff_name || t('administrator.noMaster')].filter(Boolean).join(' · ')}</span>
                                    {booking.client_phone_masked ? <span className="block text-sm text-[var(--text-secondary)]">{booking.client_phone_masked}</span> : null}
                                    {booking.walk_in ? <span className="block text-sm text-[var(--text-secondary)]">{t('administrator.walkIn')}</span> : null}
                                    {booking.client_note ? <span className="line-clamp-2 break-words text-sm text-[var(--text-primary)]" data-testid="desk-booking-note">{t('booking.note.team')}: {booking.client_note}</span> : null}
                                </span>
                                <StatusChip className="shrink-0" status={booking.status} label={deskStatusLabel(booking.status, t)} />
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
            <p className="text-sm text-[var(--text-secondary)]">{t('administrator.closed')}</p>
            <div className="flex flex-wrap gap-2">
                <Link href={`/administrator/share?branch=${branch.id}`} className={buttonStyles({ variant: 'outline' })}>{t('share.title')}</Link>
                <Link href="/help/administrator" className={buttonStyles({ variant: 'ghost' })}>{t('footer.help')}</Link>
            </div>
            <LeaveRole branch={branch} />
        </>
    );
}

/** The administrator gives the role up themself: the account cannot be deleted while it holds a branch. */
function LeaveRole({ branch }: { branch: AdministratorBranch }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function leave() {
        setBusy(true);
        setError(null);
        try {
            const response = await fetch('/api/administrator/leave', {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ biz_id: branch.bizId }),
            });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
            if (!response.ok || !json?.ok) setError(json?.message || t('administrator.failed'));
            else {
                router.push('/administrator');
                router.refresh();
            }
        } catch {
            setError(t('administrator.failed'));
        } finally {
            setBusy(false);
            setAsking(false);
        }
    }

    return (
        <div className="space-y-2">
            <Button type="button" variant="ghost" onClick={() => setAsking(true)}>{t('administrator.leave')}</Button>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            <ConfirmDialog
                open={asking}
                onClose={() => setAsking(false)}
                onConfirm={() => void leave()}
                title={t('administrator.leaveTitle')}
                description={fillText(t('administrator.leaveText'), { business: branch.bizName })}
                confirmLabel={t('administrator.leaveConfirm')}
                cancelLabel={t('administrator.cancel')}
                confirmVariant="danger"
                isLoading={busy}
            />
        </div>
    );
}
