'use client';

import { formatVisitTime } from '@shared-client/visitFormat';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DayPicker } from './DayPicker';
import { DeskBar } from './DeskBar';
import { OpenBooking } from './OpenBooking';
import { OpenNewBooking } from './OpenNewBooking';
import type { DeskTarget } from './ReceptionClient';
import { deskGet, openDesk } from './deskApi';
import { useAutoLock } from './useAutoLock';
import { useDeskPoll } from './useDeskPoll';
import { useNewBookingSound } from './useNewBookingSound';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { deskServices, deskStatusLabel } from '@/app/administrator/deskText';
import { WalkInQueuePanel } from '@/app/dashboard/bookings/components/WalkInQueuePanel';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusChip } from '@/components/ui/StatusChip';
import type { DeskBooking, DeskOptions } from '@/lib/administrator/desk';
import type { DeskReady } from '@/lib/reception/screenTypes';

/** The branch of the laptop, for the parts that were made for an account with several; the server is never told one. */
const LAPTOP_BRANCH = 'laptop';
const LOCK_KEY = 'F9';

/** The desk of the person who entered the PIN. It is thrown away as a whole when it closes, with everything typed into it. */
export function OpenScreen({ unlock, name, missed, target, desk, onClosed }: {
    unlock: string; name: string | null; missed: number; target: DeskTarget; desk: DeskReady; onClosed: (code: string | null) => void;
}) {
    const { t } = useLanguage();
    const [tab, setTab] = useState<DeskTarget>(target);
    const [booking, setBooking] = useState<string | null>(null);
    const [day, setDay] = useState(desk.today);
    const { request, lock } = useMemo(() => openDesk(unlock, onClosed), [unlock, onClosed]);

    const close = useCallback((code: string | null) => {
        lock();
        onClosed(code);
    }, [lock, onClosed]);
    const left = useAutoLock(request, useCallback(() => close('desk_locked'), [close]));
    useEffect(() => {
        const key = (event: KeyboardEvent) => { if (event.key === LOCK_KEY) { event.preventDefault(); close(null); } };
        window.addEventListener('keydown', key);
        // A page kept by the browser for «Back» is closed too, so it must not stay open on the screen.
        const leave = () => close(null);
        window.addEventListener('pagehide', leave);
        return () => { window.removeEventListener('keydown', key); window.removeEventListener('pagehide', leave); };
    }, [close]);

    const options = useOptions(request);
    const show = (next: DeskTarget) => { setBooking(null); setTab(next); };
    const tabs: DeskTarget[] = desk.queue ? ['day', 'new', 'queue'] : ['day', 'new'];
    return (
        <div data-testid="reception-open">
            <DeskBar title={t('reception.openedBy').replace('{name}', () => name ?? t('administrators.noName'))} note={`${desk.business_name} · ${desk.branch_name}`} timeZone={desk.time_zone}>
                <Button type="button" variant="outline" onClick={() => close(null)} data-testid="reception-close">{t('reception.close')} · {LOCK_KEY}</Button>
            </DeskBar>
            <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-5 sm:px-6">
                {left !== null ? <div role="status"><AlertBanner variant="warning" compact message={t('reception.closing').replace('{seconds}', String(left))} /></div> : null}
                {missed > 0 ? <div role="status" data-testid="reception-missed"><AlertBanner variant="warning" message={t('reception.missed').replace('{count}', String(missed))} /></div> : null}
                <nav className="flex gap-2 overflow-x-auto" aria-label={t('reception.title')}>
                    {tabs.map((item) => (
                        <Button key={item} type="button" className="shrink-0" variant={tab === item && !booking ? 'primary' : 'outline'} aria-current={tab === item && !booking ? 'page' : undefined} onClick={() => show(item)}>
                            {t(`administrator.tab.${item}`)}
                        </Button>
                    ))}
                </nav>
                {booking ? <OpenBooking key={booking} id={booking} request={request} onBack={() => { setBooking(null); setTab('day'); }} />
                    : tab === 'day' ? <OpenDay request={request} desk={desk} day={day} onDay={setDay} onBooking={setBooking} />
                        : options.error ? (
                            <div className="space-y-3"><AlertBanner variant="danger" message={options.error} /><Button type="button" onClick={options.retry}>{t('reception.retry')}</Button></div>
                        ) : !options.data ? <p role="status" className="text-[15px] text-[var(--text-secondary)]">{t('reception.loading')}</p>
                            : tab === 'new' ? <OpenNewBooking request={request} desk={desk} options={options.data} day={day < desk.today ? desk.today : day} onBooked={setBooking} />
                                : (
                                    <WalkInQueuePanel
                                        desk
                                        laptop={request}
                                        branches={[{ id: LAPTOP_BRANCH, name: desk.branch_name }]}
                                        services={options.data.services.map((service) => ({ ...service, branch_id: LAPTOP_BRANCH }))}
                                        timezone={desk.time_zone}
                                    />
                                )}
            </div>
        </div>
    );
}

function useOptions(request: typeof fetch) {
    const { t } = useLanguage();
    const [state, setState] = useState<{ data: DeskOptions | null; error: string | null }>({ data: null, error: null });
    const load = useCallback(async () => {
        setState({ data: null, error: null });
        const answer = await deskGet<DeskOptions>(request, '/options');
        setState(answer.ok ? { data: answer.data, error: null } : { data: null, error: answer.message ?? t('reception.noConnection') });
    }, [request, t]);
    useEffect(() => {
        const first = setTimeout(() => void load(), 0);
        return () => clearTimeout(first);
    }, [load]);
    return { ...state, retry: () => void load() };
}

function OpenDay({ request, desk, day, onDay, onBooking }: { request: typeof fetch; desk: DeskReady; day: string; onDay: (day: string) => void; onBooking: (id: string) => void }) {
    const { t, locale } = useLanguage();
    const { data, at, failure, reload } = useDeskPoll<{ bookings: DeskBooking[] }>(request, `/bookings?day=${day}`);
    useNewBookingSound(day, useMemo(() => data?.bookings.map(({ id }) => id) ?? null, [data]));
    return (
        <>
            <DayPicker day={day} today={desk.today} onDay={onDay} />
            {failure ? (
                <div className="space-y-2">
                    <AlertBanner variant="warning" message={failure.message ?? (at ? t('reception.offlineAt').replace('{time}', formatVisitTime(new Date(at), desk.time_zone)) : t('reception.noConnection'))} />
                    {data ? null : <Button type="button" onClick={() => void reload()}>{t('reception.retry')}</Button>}
                </div>
            ) : null}
            {!data ? (failure ? null : <p role="status" className="text-[15px] text-[var(--text-secondary)]">{t('reception.loading')}</p>)
                : data.bookings.length === 0 ? <EmptyState compact title={t('administrator.empty')} /> : (
                    <ul aria-label={t('administrator.tab.day')} className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)]">
                        {data.bookings.map((booking) => (
                            <li key={booking.id}>
                                <button
                                    type="button"
                                    className="flex min-h-11 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                    onClick={() => onBooking(booking.id)}
                                    data-testid="reception-booking"
                                >
                                    <span className="min-w-0">
                                        <span className="block break-words text-[15px] font-medium text-[var(--text-primary)]">{formatVisitTime(booking.start_at, desk.time_zone)}–{formatVisitTime(booking.end_at, desk.time_zone)} · {booking.client_name || t('administrator.client')}</span>
                                        <span className="block break-words text-sm text-[var(--text-secondary)]">{[deskServices(booking.services, locale), booking.staff_name || t('administrator.noMaster')].filter(Boolean).join(' · ')}</span>
                                        {booking.client_phone_masked ? <span className="block text-sm text-[var(--text-secondary)]">{booking.client_phone_masked}</span> : null}
                                        {booking.walk_in ? <span className="block text-sm text-[var(--text-secondary)]">{t('administrator.walkIn')}</span> : null}
                                    </span>
                                    <StatusChip className="shrink-0" status={booking.status} label={deskStatusLabel(booking.status, t)} />
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
        </>
    );
}
