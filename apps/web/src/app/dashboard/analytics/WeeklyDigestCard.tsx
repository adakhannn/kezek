'use client';

import { useEffect, useState } from 'react';

import { useReportFormat } from './ReportsSections';

import { useFinanceOffText } from '@/app/_components/sections/FinanceOffNote';
import Link from '@/components/ui/IntentLink';
import { planDisplayName } from '@/lib/billing/billingFormat';
import { bizHeaders } from '@/lib/requestedBusinessHeader';
import type { DigestMetric, DigestPlanRef, WeeklyDigest, WeeklyDigestState } from '@/lib/weeklyDigest/weeklyDigestTypes';

/**
 * «Итоги недели» (docs/digest/WEEKLY_DIGEST.md): the latest weekly digest from GET /api/dashboard/weekly-digest. The full
 * card heads «Отчёты»; the compact one sits on the dashboard home and links there. The app shows the same card
 * (apps/mobile ManageWeeklyDigestScreen). Nothing is shown when the route fails on the home page, nor anywhere when the
 * digest is not available to this person or this database (403, 404, 503: the migration is not applied yet).
 */

/** The digest does not exist for this caller (no access, or the database has no digest functions yet): hide it. */
export const DIGEST_HIDDEN_STATUSES = new Set([403, 404, 503]);

type Format = ReturnType<typeof useReportFormat>;

export function useWeeklyDigest(bizId?: string) {
    const [state, setState] = useState<WeeklyDigestState | null>(null);
    const [failed, setFailed] = useState(false);
    const [hidden, setHidden] = useState(false);
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const response = await fetch('/api/dashboard/weekly-digest', { cache: 'no-store', headers: bizHeaders(bizId) });
                const json = (await response.json().catch(() => null)) as (WeeklyDigestState & { ok?: boolean }) | null;
                if (cancelled) return;
                if (response.ok && json?.ok) {
                    setState({ email_enabled: json.email_enabled !== false, push_enabled: json.push_enabled !== false, can_edit: json.can_edit === true, digest: json.digest ?? null });
                } else if (DIGEST_HIDDEN_STATUSES.has(response.status)) setHidden(true);
                else setFailed(true);
            } catch {
                if (!cancelled) setFailed(true);
            }
        })();
        return () => { cancelled = true; };
    }, [bizId]);
    return { state, failed, hidden, setState };
}

/** The arrow against the previous week; none when that week had 0 (the «за неделю до этого: 0» line is enough). */
function change(metric: DigestMetric): { text: string; tone: string } | null {
    const pct = metric.change_pct;
    if (pct === null) return null;
    if (pct > 0) return { text: `↑ ${pct}%`, tone: 'text-[var(--status-success-text,var(--text-primary))]' };
    if (pct < 0) return { text: `↓ ${Math.abs(pct)}%`, tone: 'text-[var(--status-danger-text,var(--text-primary))]' };
    return { text: '→ 0%', tone: 'text-[var(--text-secondary)]' };
}

export function bookedTime(f: Format, minutes: number): string {
    const total = Math.max(0, Math.round(minutes));
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (hours && rest) return f.fill(f.t('reports.digest.hoursMinutes'), { hours, minutes: rest });
    if (hours) return f.fill(f.t('reports.digest.hours'), { hours });
    return f.fill(f.t('reports.digest.minutes'), { minutes: rest });
}

function weekRange(f: Format, digest: WeeklyDigest): string {
    return `${f.day(digest.week_start)} – ${f.day(digest.week_end)}`;
}

function Metric({ f, label, metric, money, testId }: { f: Format; label: string; metric: DigestMetric; money?: boolean; testId: string }) {
    const value = money ? f.money(metric.value) : f.count(metric.value);
    const previous = money ? f.money(metric.previous) : f.count(metric.previous);
    const delta = change(metric);
    return (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-3" data-testid={testId}>
            <p className="type-caption text-[var(--text-secondary)]">{label}</p>
            <p className="type-section-title mt-1 text-[var(--text-primary)]">
                {value}{delta ? <> <span className={`type-caption ${delta.tone}`}>{delta.text}</span></> : null}
            </p>
            <p className="type-caption text-[var(--text-muted)]">{f.fill(f.t('reports.digest.previous'), { value: previous })}</p>
        </div>
    );
}

/** The upsell line of a part the plan does not open (as in «Отчёты»): the cheapest plan with it, or the generic line. */
function lockedLine(f: Format, withPlan: string, noPlan: string, plan: DigestPlanRef | null): string {
    return plan
        ? f.fill(f.t(withPlan), { plan: planDisplayName({ ...plan, name_ky: plan.name_ky ?? undefined, name_en: plan.name_en ?? undefined }, f.locale) })
        : f.t(noPlan);
}

function Metrics({ f, digest }: { f: Format; digest: WeeklyDigest }) {
    const financeOffText = useFinanceOffText();
    const lockedNote = digest.finance_off ? financeOffText(digest.finance_off).join(' ') : digest.money.locked
        ? lockedLine(f, 'reports.digest.moneyLocked', 'reports.digest.moneyLockedNoPlan', digest.money.required_plan)
        : null;
    return (
        <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {!digest.money.locked ? (
                    <>
                        <Metric f={f} label={f.t('reports.digest.turnover')} metric={digest.money.turnover} money testId="weekly-digest-turnover" />
                        <Metric f={f} label={f.t('reports.digest.visits')} metric={digest.money.visits} testId="weekly-digest-visits" />
                    </>
                ) : null}
                <Metric f={f} label={f.t('reports.digest.bookings')} metric={digest.bookings.total} testId="weekly-digest-bookings" />
                <Metric f={f} label={f.t('reports.digest.noShow')} metric={digest.bookings.no_show} testId="weekly-digest-no-show" />
                <Metric f={f} label={f.t('reports.digest.cancelled')} metric={digest.bookings.cancelled} testId="weekly-digest-cancelled" />
            </div>
            {lockedNote ? <p className="type-caption text-[var(--text-secondary)]" data-testid="weekly-digest-money-locked">{lockedNote}</p> : null}
        </>
    );
}

function Advice({ f, advice }: { f: Format; advice: string }) {
    return (
        <div className="rounded-[var(--radius-md)] bg-[var(--surface-muted,var(--surface-card))] p-3" data-testid="weekly-digest-advice">
            <p className="type-label text-[var(--text-primary)]">{f.t('reports.digest.adviceTitle')}</p>
            <p className="type-body mt-1 text-[var(--text-primary)]">{advice}</p>
            <p className="type-caption mt-1 text-[var(--text-muted)]">{f.t('reports.digest.adviceNote')}</p>
        </div>
    );
}

/** The full card at the top of «Отчёты». */
export function WeeklyDigestPanel() {
    const f = useReportFormat();
    const { state, failed, hidden } = useWeeklyDigest();
    if (hidden || (!state && !failed)) return null;
    const digest = state?.digest ?? null;
    return (
        <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5" data-testid="weekly-digest-panel">
            <header>
                <h2 className="type-section-title text-[var(--text-primary)]">{f.t('reports.digest.title')}</h2>
                {digest ? <p className="type-caption mt-1 text-[var(--text-secondary)]">{f.fill(f.t('reports.digest.week'), { range: weekRange(f, digest) })}</p> : null}
            </header>
            {failed ? <p role="alert" className="type-caption text-[var(--text-secondary)]">{f.t('reports.digest.loadError')}</p> : null}
            {state && !digest ? <p className="type-caption text-[var(--text-secondary)]" data-testid="weekly-digest-empty">{f.t('reports.digest.empty')}</p> : null}
            {digest ? (
                <>
                    <Metrics f={f} digest={digest} />
                    <div className="grid gap-4 md:grid-cols-2">
                        <div data-testid="weekly-digest-lapsed">
                            <h3 className="type-label text-[var(--text-primary)]">{f.t('reports.digest.lapsedTitle')}</h3>
                            {digest.lapsed.locked ? (
                                <p className="type-caption mt-1 text-[var(--text-secondary)]" data-testid="weekly-digest-lapsed-locked">
                                    {lockedLine(f, 'reports.digest.lapsedLocked', 'reports.digest.lapsedLockedNoPlan', digest.lapsed.required_plan)}
                                </p>
                            ) : (
                                <>
                                    {digest.lapsed.clients.length ? (
                                        <ul className="type-body mt-1 list-disc space-y-1 pl-5 text-[var(--text-primary)]">
                                            {digest.lapsed.clients.map((client) => (
                                                <li key={`${client.name}-${client.last_visit}`}>
                                                    {f.fill(f.t('reports.digest.lapsedLine'), { name: client.name, visits: client.visits, date: f.day(client.last_visit) })}
                                                </li>
                                            ))}
                                        </ul>
                                    ) : digest.lapsed.total === 0 ? <p className="type-caption mt-1 text-[var(--text-secondary)]">{f.t('reports.digest.lapsedNone')}</p> : null}
                                    {digest.lapsed.total > digest.lapsed.clients.length ? (
                                        <p className="type-caption mt-1 text-[var(--text-secondary)]">{f.fill(f.t('reports.digest.lapsedMore'), { count: digest.lapsed.total })}</p>
                                    ) : null}
                                </>
                            )}
                        </div>
                        <div data-testid="weekly-digest-next-week">
                            <h3 className="type-label text-[var(--text-primary)]">{f.fill(f.t('reports.digest.nextWeekTitle'), { range: `${f.day(digest.upcoming.from)} – ${f.day(digest.upcoming.to)}` })}</h3>
                            <p className="type-caption mt-1 text-[var(--text-secondary)]">
                                {f.fill(f.t('reports.digest.nextWeekTotal'), { count: digest.upcoming.bookings, time: bookedTime(f, digest.upcoming.booked_minutes) })}
                            </p>
                            {digest.upcoming.staff.locked ? (
                                <p className="type-caption mt-1 text-[var(--text-secondary)]" data-testid="weekly-digest-staff-locked">
                                    {lockedLine(f, 'reports.digest.staffLocked', 'reports.digest.staffLockedNoPlan', digest.upcoming.staff.required_plan)}
                                </p>
                            ) : null}
                            <ul className="type-body mt-1 space-y-1 text-[var(--text-primary)]">
                                {(digest.upcoming.staff.locked ? [] : digest.upcoming.staff.rows).map((row) => (
                                    <li key={row.staff_id}>
                                        {f.fill(f.t('reports.digest.staffLine'), { name: row.name, count: row.bookings, time: bookedTime(f, row.booked_minutes) })}
                                        {row.level === 'busy' ? <span className="type-caption text-[var(--text-secondary)]"> · {f.t('reports.digest.staffBusy')}</span> : null}
                                        {row.level === 'free' ? <span className="type-caption text-[var(--text-secondary)]"> · {f.t('reports.digest.staffFree')}</span> : null}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                    {digest.advice ? <Advice f={f} advice={digest.advice} /> : null}
                </>
            ) : null}
        </section>
    );
}

/** The compact card on the dashboard home: the numbers and the advice, a link to «Отчёты». Hidden until a digest exists. */
export function WeeklyDigestHomeCard() {
    const f = useReportFormat();
    const { state } = useWeeklyDigest();
    const digest = state?.digest;
    if (!digest) return null;
    return (
        <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5" data-testid="weekly-digest-home">
            <header className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                    <h2 className="type-section-title text-[var(--text-primary)]">{f.t('reports.digest.title')}</h2>
                    <p className="type-caption mt-1 text-[var(--text-secondary)]">{f.fill(f.t('reports.digest.week'), { range: weekRange(f, digest) })}</p>
                </div>
                <Link href="/dashboard/analytics" className="type-label text-[var(--accent-primary)] underline" data-testid="weekly-digest-more">
                    {f.t('reports.digest.more')}
                </Link>
            </header>
            <Metrics f={f} digest={digest} />
            {digest.advice ? <Advice f={f} advice={digest.advice} /> : null}
        </section>
    );
}
