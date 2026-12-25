'use client';

import { closedDayText, closureSentences } from '@shared-client/branchClosures';
import { formatStaffName } from '@shared-client/i18n';
import { formatVisitTime } from '@shared-client/visitFormat';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect } from 'react';

import { DeskBar, useNow } from './DeskBar';
import { plainFetch } from './deskApi';
import type { Door } from './door';
import { isQuiet, masterNow, type MasterNow } from './lockedDayModel';
import { useDeskPoll } from './useDeskPoll';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import type { DeskScreen, DoorCode } from '@/lib/reception/doorTypes';
import type { DeskReady, LockedDay } from '@/lib/reception/screenTypes';
import { fill } from '@/lib/walkInQueue/clientQueueModel';

const DAY_MS = 60_000;

/** The usual state of the tablet, read by the whole hall: the QR, what to do with it, and which masters are free now. Nothing about who comes and for what. */
export function DoorScreen({ desk, door, code, moved, offline, failure, closed }: {
    desk: DeskReady; door: Door; code: DoorCode | null; moved: boolean; offline: boolean; failure: string | null;
    /** What has just closed by itself or from the phone. */
    closed: DeskScreen | null;
}) {
    const { t } = useLanguage();
    return (
        <div data-testid="reception-door">
            <DeskBar title={desk.business_name} note={`${desk.branch_name} · ${desk.device_name}`} timeZone={desk.time_zone} />
            <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6">
                {closed ? <div role="status" data-testid="reception-closed"><AlertBanner variant="info" message={t(`reception.closed.${closed}`)} /></div> : null}
                {failure !== null && !offline ? <div role="status" data-testid="reception-session-failed"><AlertBanner variant="warning" message={failure || t('reception.sessionFailed')} /></div> : null}
                {moved ? (
                    <div className="space-y-4" data-testid="reception-moved">
                        <AlertBanner variant="warning" message={t('reception.door.moved')} />
                        <Button type="button" size="lg" onClick={() => door.takeBack()}>{t('reception.door.here')}</Button>
                    </div>
                ) : <Invitation queue={desk.queue} code={code} offline={offline} />}
                <Today desk={desk} door={door} offline={offline} />
            </div>
        </div>
    );
}

/** What to do with the QR. While the live queue is off there is nothing here for clients, and the QR is the entrance of the team only. */
function Invitation({ queue, code, offline }: { queue: boolean; code: DoorCode | null; offline: boolean }) {
    const { t } = useLanguage();
    return (
        <section className="grid items-center gap-8 rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)] p-6 md:grid-cols-[minmax(0,1fr)_auto] md:p-10">
            <div className="space-y-6">
                <h2 className="text-[32px] font-semibold leading-10 text-[var(--text-primary)] md:text-[40px] md:leading-[48px]">{t(queue ? 'queue.client.join' : 'reception.door.staffTitle')}</h2>
                {queue ? (
                    <>
                        <ol className="space-y-4">
                            {(['step1', 'step2', 'step3'] as const).map((step, index) => (
                                <li key={step} className="flex items-start gap-4 text-xl text-[var(--text-primary)]">
                                    <span aria-hidden className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[17px] font-semibold tabular-nums">{index + 1}</span>
                                    <span className="pt-1">{t(`reception.door.${step}`)}</span>
                                </li>
                            ))}
                        </ol>
                        <div className="space-y-1 text-[15px] text-[var(--text-secondary)]">
                            <p>{t('reception.door.booked')}</p>
                            <p>{t('reception.door.noPhone')}</p>
                        </div>
                    </>
                ) : (
                    <div className="space-y-3 text-[17px] text-[var(--text-secondary)]" data-testid="reception-queue-off">
                        <p>{t('reception.door.staffHint')}</p>
                        <p>{t('reception.door.queueOff')}</p>
                    </div>
                )}
            </div>
            <div className="justify-self-center text-center">
                {code ? (
                    <>
                        <div className="rounded-[var(--radius-card)] bg-white p-5" data-testid="reception-qr" data-code={code.code}>
                            <QRCodeSVG value={`${window.location.origin}/q/${code.code}`} size={280} level="M" title={t('reception.door.qr')} className="h-auto w-full max-w-[280px]" />
                        </div>
                        <p className="mt-3 text-[15px] tabular-nums text-[var(--text-secondary)]" data-testid="reception-number">{fill(t('reception.door.staff'), { number: code.number })}</p>
                    </>
                ) : (
                    <p role="status" className="flex h-[280px] w-[280px] max-w-full items-center justify-center rounded-[var(--radius-card)] border border-dashed border-[var(--border-default)] p-6 text-[15px] text-[var(--text-secondary)]" data-testid="reception-no-qr">
                        {t(offline ? 'reception.door.offline' : 'reception.door.loading')}
                    </p>
                )}
            </div>
        </section>
    );
}

function Today({ desk, door, offline }: { desk: DeskReady; door: Door; offline: boolean }) {
    const { t, locale } = useLanguage();
    const now = useNow();
    const { data, at, failure, late } = useDeskPoll<LockedDay>(plainFetch, `/day?day=${desk.today}`, { every: DAY_MS, always: true });
    const quiet = Boolean(data && isQuiet(data, desk.time_zone, now));
    useEffect(() => { door.rest(quiet); }, [door, quiet]);
    if (!data) return null;
    const closed = data.closed ? { until: data.closed.to, note: data.closed.note } : null;
    const masters = data.staff.map((master) => ({ master, state: masterNow(master, data, desk.time_zone, now) })).filter(({ master, state }) => state.kind !== 'off' || master.waiting > 0);
    const words = (state: MasterNow) => state.kind === 'later' ? fill(t('reception.now.later'), { time: state.at })
        : state.kind === 'busy' || state.kind === 'break' ? fill(t(`reception.now.${state.kind}`), { time: state.until })
            : state.kind === 'free' ? (state.until ? fill(t('reception.now.freeUntil'), { time: state.until }) : t('reception.now.free'))
                : t(state.kind === 'over' ? 'reception.dayOver' : 'reception.dayOff');
    return (
        <section className="space-y-3" data-testid="reception-today">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">{t('reception.door.today')}</h2>
            {closed ? <div data-testid="reception-branch-closed"><AlertBanner variant="warning" message={closureSentences(closedDayText(closed, data.day, desk.today, locale, t), closed.note)} /></div> : null}
            {at && (failure || late || offline) ? <p role="status" className="text-sm text-[var(--text-secondary)]">{t('reception.dataAt').replace('{time}', formatVisitTime(new Date(at), desk.time_zone))}</p> : null}
            {masters.length === 0 ? (closed ? null : <p className="text-[15px] text-[var(--text-secondary)]">{t('reception.nobodyWorks')}</p>) : (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {masters.map(({ master, state }, index) => (
                        <li key={`${master.name}:${index}`} className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3" data-testid="reception-master" data-state={state.kind}>
                            <p className="break-words text-[17px] font-semibold text-[var(--text-primary)]">{master.name ? formatStaffName(master.name, locale) : t('administrator.noMaster')}</p>
                            <p className={`text-[15px] tabular-nums ${state.kind === 'free' ? 'text-[var(--status-success)]' : 'text-[var(--text-secondary)]'}`}>{words(state)}</p>
                            {master.waiting > 0 ? <p className="text-sm text-[var(--text-secondary)]">{t('reception.waiting').replace('{count}', String(master.waiting))}</p> : null}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
