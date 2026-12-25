'use client';

import { formatStaffName } from '@shared-client/i18n';
import {
    claimLines, dayScale, dayTotals, hadDay, masterCounts, masterFree, masterNow, masterRibbon, masterShift, masterWays, receptionDuration,
    type DayScale, type DeskDay, type DeskDayMaster, type MasterNow, type Ribbon,
} from '@shared-client/reception';
import { formatVisitTime } from '@shared-client/visitFormat';
import { clsx } from 'clsx';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import Link from '@/components/ui/IntentLink';

const CARD = 'rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]';
const NOTE = 'break-words text-sm text-[var(--text-secondary)]';
const NAME = 'break-words text-[15px] font-medium text-[var(--text-primary)]';
const TITLE = 'type-section-title text-[var(--text-primary)]';
/** Next to the words, never instead of them. */
const DOT: Record<MasterNow['tone'], string> = {
    busy: 'bg-[var(--ink-fill)]', free: 'border-2 border-[var(--ink-fill)] bg-transparent', away: 'bg-[var(--border-strong)]',
};

/** One day of one branch: what does not agree, who is with whom now, and how the day of every master went. */
export function DayView({ day, late }: { day: DeskDay; late: boolean }) {
    const { t, locale } = useLanguage();
    const nameOf = (name: string | null) => formatStaffName(name, locale) || t('administrators.noName');
    const present = day.staff.flatMap((master) => { const now = masterNow(master, day, t); return now ? [{ master, now }] : []; });
    // Those at work first, in their usual order: a name does not wander when its state changes.
    const rows = [...present.filter(({ now }) => now.tone !== 'away'), ...present.filter(({ now }) => now.tone === 'away')];
    const masters = day.staff.filter(hadDay);
    const totals = dayTotals(day);
    const scale = dayScale(day);
    const at = formatVisitTime(day.at, day.time_zone);
    return (
        <div className="space-y-6">
            {late ? <AlertBanner variant="warning" compact message={t('receptionDay.late').replace('{time}', at)} /> : null}
            {day.queue ? null : (
                <p className={NOTE}>{t('receptionDay.queueOff')} <Link className="underline" href="/dashboard/settings">{t('receptionDay.queueOffAction')}</Link></p>
            )}
            {day.claims.length > 0 ? (
                <section className="space-y-2" aria-labelledby="reception-claims" data-testid="reception-claims">
                    <h2 id="reception-claims" className={TITLE}>{t('receptionDay.claims')}</h2>
                    <ul className={`${CARD} divide-y divide-[var(--border-subtle)] border-[var(--status-warning)]`}>
                        {day.claims.map((claim) => {
                            const { who, what } = claimLines(claim, day.time_zone, t, locale);
                            return <li key={claim.entry_id} className="px-4 py-3"><p className={NAME}>{who}</p><p className={NOTE}>{what}</p></li>;
                        })}
                    </ul>
                    <p className={NOTE}>{t('receptionDay.claimsHint')}</p>
                </section>
            ) : null}
            {rows.length > 0 ? (
                <section className="space-y-2" aria-labelledby="reception-now" data-testid="reception-now">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 id="reception-now" className={TITLE}>{t('receptionDay.now')}</h2>
                        <p className={NOTE}>{t('receptionDay.at').replace('{time}', at)}</p>
                    </div>
                    <ul className={`${CARD} divide-y divide-[var(--border-subtle)]`}>
                        {rows.map(({ master, now }) => (
                            <li key={master.id} className="flex items-start gap-3 px-4 py-3" data-tone={now.tone}>
                                <span aria-hidden="true" className={clsx('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', DOT[now.tone])} />
                                <div className="min-w-0 sm:flex sm:flex-1 sm:items-baseline sm:justify-between sm:gap-4">
                                    <p className={NAME}>{nameOf(master.name)}</p>
                                    <p className={clsx('break-words text-sm sm:text-right', now.tone === 'away' ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]')}>
                                        {[now.text, now.more, now.noShift ? t('receptionDay.noShift') : null].filter(Boolean).join(' · ')}
                                    </p>
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}
            {masters.length === 0 ? <p className={NOTE}>{t(day.day === day.today ? 'receptionDay.nobodyToday' : 'receptionDay.nobodyDay')}</p> : (
                <section className="space-y-3" aria-labelledby="reception-masters" data-testid="reception-masters">
                    <h2 id="reception-masters" className={TITLE}>{t('receptionDay.day')}</h2>
                    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {([['served', String(totals.served)], ['tablet', String(totals.tablet)], ['missed', String(totals.missed)], ['free', receptionDuration(totals.free_min, t)]] as const).map(([key, value]) => (
                            <div key={key} className={`${CARD} flex flex-col-reverse justify-end px-4 py-3`}>
                                <dt className={NOTE}>{t(`receptionDay.total.${key}`)}</dt>
                                <dd className="text-xl font-semibold text-[var(--text-primary)]">{value}</dd>
                            </div>
                        ))}
                    </dl>
                    <p className={NOTE}>{t('receptionDay.dayHint')}</p>
                    <ul className="grid gap-3 lg:grid-cols-2">
                        {masters.map((master) => <MasterDay key={master.id} master={master} name={nameOf(master.name)} day={day} scale={scale} />)}
                    </ul>
                </section>
            )}
        </div>
    );
}

function MasterDay({ master, name, day, scale }: { master: DeskDayMaster; name: string; day: DeskDay; scale: DayScale | null }) {
    const { t } = useLanguage();
    const [shift, ways, free] = [masterShift(master, day, t), masterWays(master.counts, t), masterFree(master, day.time_zone, t)];
    const ribbon = masterRibbon(master, day, scale);
    return (
        <li className={`${CARD} space-y-2 p-4`} data-testid="reception-master">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <h3 className={NAME}>{name}</h3>
                {shift ? <p className={NOTE}>{shift}</p> : null}
            </div>
            {scale && ribbon ? <DayLine ribbon={ribbon} scale={scale} timeZone={day.time_zone} /> : null}
            <p className="break-words text-sm text-[var(--text-primary)]">{masterCounts(master.counts, t).map(({ text }) => text).join(' · ')}</p>
            {ways ? <p className={NOTE}>{ways}</p> : null}
            {free ? <p className={NOTE}>{free}</p> : null}
        </li>
    );
}

/** The day as a line: thick with a client, thin without, so that it reads in both themes and without colours. The same is said in words below it, so it is not read aloud. */
function DayLine({ ribbon: { work, visits }, scale, timeZone }: { ribbon: Ribbon; scale: DayScale; timeZone: string }) {
    const place = ({ left, width }: { left: number; width: number }) => ({ left: `${left}%`, width: `${width}%` });
    return (
        <div aria-hidden="true" data-testid="reception-ribbon">
            <div className="relative h-3">
                {work.map((part, index) => <span key={`w${index}`} className="absolute inset-y-1 rounded-full bg-[var(--border-strong)]" style={place(part)} />)}
                {/* The border in the colour of the card keeps two visits in a row apart. */}
                {visits.map((part, index) => (
                    <span key={`v${index}`} title={part.text} className="absolute inset-y-0 min-w-[4px] rounded border-x border-[var(--surface-card)] bg-[var(--ink-fill)]" style={place(part)} />
                ))}
            </div>
            <div className="mt-0.5 flex justify-between text-[11px] tabular-nums text-[var(--text-secondary)]">
                <span>{formatVisitTime(new Date(scale.start), timeZone)}</span>
                <span>{formatVisitTime(new Date(scale.end), timeZone)}</span>
            </div>
        </div>
    );
}
