'use client';

import { closedDayText, closureSentences } from '@shared-client/branchClosures';
import { formatCalendarDayShort } from '@shared-client/visitFormat';
import { useEffect, useMemo, useState } from 'react';

import { DayPicker } from './DayPicker';
import { DeskBar, useNow } from './DeskBar';
import { PinDialog, type Opened } from './PinDialog';
import { PollNotice, usePollNotice } from './PollNotice';
import type { DeskTarget } from './ReceptionClient';
import { plainFetch } from './deskApi';
import { masterDay } from './lockedDayModel';
import { useDeskPoll } from './useDeskPoll';
import { useNewBookingSound } from './useNewBookingSound';
import { useNextWorkingDay } from './useNextWorkingDay';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import type { DeskReady, LockedDay } from '@/lib/reception/screenTypes';

/** The usual state of the laptop, seen by the clients in the hall: when every master is busy and free. Nothing about who comes and for what. */
export function LockedScreen({ desk, failure: unchecked, notice, reload, onOpen }: {
    /** Why the laptop itself could not be checked the last time: '' without a connection, else the words of the server. */
    failure: string | null;
    desk: DeskReady; notice: string | null; reload: () => Promise<void>; onOpen: (open: Opened & { target: DeskTarget }) => void;
}) {
    const { t, locale } = useLanguage();
    const [chosen, setChosen] = useState<string | null>(null);
    const [target, setTarget] = useState<DeskTarget | null>(null);
    const day = chosen ?? desk.today;
    const now = useNow();
    const poll = useDeskPoll<LockedDay>(plainFetch, `/day?day=${day}`);
    const { data, failure } = poll;
    const old = usePollNotice(poll, desk.time_zone);
    const taken = useMemo(() => data ? data.staff.flatMap(({ name, busy }) => busy.map(({ start_at }) => `${name}|${start_at}`)) : null, [data]);
    useNewBookingSound(day, taken);
    // The laptop itself was refused: the session says why.
    const refused = Boolean(failure && [401, 403].includes(failure.status));
    useEffect(() => { if (refused) void reload(); }, [refused, reload]);

    const nobody = Boolean(data && data.staff.length === 0 && !data.closed);
    const next = useNextWorkingDay(nobody && !old, day, desk.today);
    const closed = data?.closed ? { until: data.closed.to, note: data.closed.note } : null;
    return (
        <div data-testid="reception-locked">
            <DeskBar title={desk.business_name} note={`${desk.branch_name} · ${desk.device_name}`} timeZone={desk.time_zone} />
            <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-5 sm:px-6">
                {notice ? <AlertBanner variant="info" message={notice} /> : null}
                <PollNotice poll={poll} timeZone={desk.time_zone} />
                {unchecked !== null && !old ? <div role="status" data-testid="reception-session-failed"><AlertBanner variant="warning" message={unchecked || t('reception.sessionFailed')} /></div> : null}
                {desk.people.length === 0 ? <AlertBanner variant="warning" message={t('reception.nobody')} /> : (
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <Button type="button" size="lg" onClick={() => setTarget('new')}>{t('reception.book')}</Button>
                        <Button type="button" size="lg" variant="outline" onClick={() => setTarget('day')}>{t('reception.openDay')}</Button>
                        {desk.queue ? <Button type="button" size="lg" variant="outline" onClick={() => setTarget('queue')}>{t('reception.openQueue')}</Button> : null}
                    </div>
                )}
                <DayPicker day={day} today={desk.today} onDay={setChosen} />
                {closed ? <div data-testid="reception-branch-closed"><AlertBanner variant="warning" message={closureSentences(closedDayText(closed, day, desk.today, locale, t), closed.note)} /></div> : null}
                {!data && !old ? <p role="status" className="text-[15px] text-[var(--text-secondary)]">{t('reception.loading')}</p> : null}
                {nobody ? (
                    <EmptyState
                        compact
                        title={t('reception.nobodyWorks')}
                        action={next ? <Button type="button" variant="outline" onClick={() => setChosen(next)} data-testid="reception-next-day">{t('reception.nextWorkingDay').replace('{date}', formatCalendarDayShort(next, locale))}</Button> : undefined}
                    />
                ) : null}
                {data ? (
                    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {data.staff.map((master, index) => {
                            const spans = masterDay(master, day, desk.time_zone, now);
                            return (
                                <li key={`${master.name}:${index}`} className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4" data-testid="reception-master">
                                    <div>
                                        <h2 className="break-words text-[17px] font-semibold text-[var(--text-primary)]">{master.name || t('administrator.noMaster')}</h2>
                                        <p className="text-sm text-[var(--text-secondary)]">{master.hours.map(({ start, end }) => `${start.slice(0, 5)}–${end.slice(0, 5)}`).join(', ') || t('reception.dayOff')}</p>
                                        {master.waiting > 0 ? <p className="text-sm text-[var(--text-secondary)]">{t('reception.waiting').replace('{count}', String(master.waiting))}</p> : null}
                                    </div>
                                    {spans.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">{t('reception.dayOver')}</p> : (
                                        <ul className="space-y-1">
                                            {spans.map(({ kind, from, to }) => (
                                                <li
                                                    key={`${kind}:${from}`}
                                                    className={`flex min-h-9 items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 text-[15px] tabular-nums ${kind === 'busy' ? 'bg-[var(--surface-raised)] text-[var(--text-secondary)]' : 'border border-[var(--border-default)] text-[var(--text-primary)]'}`}
                                                >
                                                    <span>{from}–{to}</span><span>{t(`reception.${kind}`)}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                ) : null}
            </div>
            {target ? <PinDialog people={desk.people} timeZone={desk.time_zone} onClose={() => { setTarget(null); void reload(); }} onOpen={(open) => onOpen({ ...open, target })} /> : null}
        </div>
    );
}
