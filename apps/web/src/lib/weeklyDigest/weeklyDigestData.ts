import { readPlanAccess } from '@/lib/billing/planAccess';
import { lockedReportSections, readBusinessReports, type ReportSection, type ReportsResponse } from '@/lib/reports/reportsService';
import { readFinanceOffPeriods } from '@/lib/sections/businessSections';
import { nullableArg, type DbClient } from '@/lib/supabaseTypes';
import type { DigestLapsedClient, DigestMetric, DigestPlanRef, DigestStaffLevel, WeeklyDigestData } from '@/lib/weeklyDigest/weeklyDigestTypes';

/**
 * The numbers of a weekly digest (docs/digest/WEEKLY_DIGEST.md), all from SQL the rest of the product already uses:
 *   turnover, visits, bookings, no-shows, cancellations  public.business_reports through the «Отчёты» service
 *                                                         (readBusinessReports), the same numbers as Reports and Finance;
 *   overdue regulars                                      assistant_lapsed_clients (the «Помощник» tool), 2+ visits;
 *   next week's load per master                           assistant_upcoming_load (the «Помощник» tool), from the build
 *                                                         day to the Sunday after the digest's week.
 * The functions check the actor's role: the business owner is the actor (the digest is the owner's). The plan decides
 * what is in it, as in «Отчёты» (lockedReportSections): money and overdue regulars need full analytics, the per-master
 * rows need staff analytics; a locked part is not read at all and is replaced by the cheapest plan that opens it.
 */

export class DigestBuildError extends Error {
    constructor(readonly code: string) {
        super(code);
        this.name = 'DigestBuildError';
    }
}

type Admin = Pick<DbClient, 'from' | 'rpc'>;

const DAY_MS = 86_400_000;
/** Overdue: no visit for this many days and nothing booked ahead (the assistant tool's lower bound). */
export const DIGEST_LAPSED_MIN_DAYS = 30;
/** «Regular»: at least this many visits. */
export const DIGEST_REGULAR_VISITS = 2;
const LAPSED_SHOWN = 3;
const STAFF_ROWS = 30;

/** The calendar date of `now` in the time zone (YYYY-MM-DD); an unknown zone falls back to Asia/Bishkek. */
export function localDate(now: Date, tz: string): string {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    } catch {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bishkek', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    }
}

/** Days between two calendar dates (to - from). */
export function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** YYYY-MM-DD plus `days` (calendar arithmetic, no time zone involved). */
export function addDays(date: string, days: number): string {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function metric(value: number, previous: number): DigestMetric {
    const v = Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
    const p = Number.isFinite(previous) ? Math.round(previous * 100) / 100 : 0;
    return { value: v, previous: p, change_pct: p > 0 ? Math.round(((v - p) / p) * 100) : null };
}

/** Busy: at or above 70 % of the busiest master's booked minutes; free: at or below 30 % (or nothing booked). */
export function staffLevel(minutes: number, max: number): DigestStaffLevel {
    if (max <= 0 || minutes <= 0) return 'free';
    if (minutes >= max * 0.7) return 'busy';
    if (minutes <= max * 0.3) return 'free';
    return 'normal';
}

/** «Айгуль Б.»: the first name and the surname initial; null without a usable first name (never a phone or e-mail). */
export function clientDisplayName(firstName: unknown, lastInitial: unknown): string | null {
    const first = typeof firstName === 'string' ? firstName.trim() : '';
    if (!first || /[0-9@+]/.test(first)) return null;
    const initial = typeof lastInitial === 'string' ? lastInitial.trim() : '';
    return /^\p{L}$/u.test(initial) ? `${first} ${initial.toUpperCase()}.` : first;
}

type LapsedRow = { firstName?: unknown; lastInitial?: unknown; visits?: unknown; lastVisit?: unknown; daysSinceLastVisit?: unknown };
type LoadDay = { staff?: Array<{ staffId?: unknown; name?: unknown; bookings?: unknown; bookedMinutes?: unknown }> };

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);

/** The cheapest public plan with the feature, for the «… — в тарифе …» lines. */
async function planWith(admin: Admin, feature: 'analytics_full' | 'branch_analytics'): Promise<DigestPlanRef | null> {
    const { data, error } = await admin.from('billing_plans')
        .select('code,name_ru,name_ky,name_en,features,is_public,sort,price_month_som');
    if (error || !Array.isArray(data)) return null;
    const plans = (data as Array<{ code: string; name_ru: string; name_ky: string | null; name_en: string | null;
        features: string[] | null; is_public: boolean | null; sort: number | null; price_month_som: number | null }>)
        .filter((plan) => plan.is_public !== false && (plan.features ?? []).includes(feature))
        .sort((a, b) => (a.price_month_som ?? 0) - (b.price_month_som ?? 0) || (a.sort ?? 0) - (b.sort ?? 0));
    const plan = plans[0];
    return plan ? { code: plan.code, name_ru: plan.name_ru, name_ky: plan.name_ky, name_en: plan.name_en } : null;
}

async function weekReport(admin: Admin, scope: { bizId: string; ownerId: string; from: string; to: string; locked: ReportSection[] }): Promise<ReportsResponse> {
    const result = await readBusinessReports(admin, { ...scope, actorId: scope.ownerId, locale: 'ru' });
    if (!result.ok) throw new DigestBuildError(result.status === 403 ? 'report_forbidden' : 'report_failed');
    return result.data;
}

/** today: the build day in the business time zone (the next-week load runs from it to the Sunday after the week). */
export type DigestBuildInput = { bizId: string; ownerId: string; weekStart: string; today?: string };

export type DigestBuildResult = { data: WeeklyDigestData; empty: boolean };

/** Builds the digest of the week starting `weekStart` (a Monday, business time zone). Throws DigestBuildError. */
export async function buildWeeklyDigestData(admin: Admin, input: DigestBuildInput): Promise<DigestBuildResult> {
    const access = await readPlanAccess(admin, input.bizId);
    if (!access) throw new DigestBuildError('plan_access_unavailable');
    const planLocked = lockedReportSections(access);
    const moneyLocked = planLocked.includes('money');
    const clientsLocked = planLocked.includes('clients');
    const staffLocked = planLocked.includes('staff') || planLocked.includes('load');
    // Only the bookings and money sections are needed: the others are not computed.
    const locked: ReportSection[] = ['clients', 'services', 'staff', 'load', 'filters', ...(moneyLocked ? ['money' as const] : [])];
    const weekEnd = addDays(input.weekStart, 6);
    // From the build day (Monday, or Tuesday on a catch-up) to the Sunday after the digest's week.
    const today = input.today ?? addDays(input.weekStart, 7);
    const loadDays = Math.min(14, Math.max(1, daysBetween(today, addDays(input.weekStart, 14))));
    const skipped = { data: null, error: null };
    const [current, previous, lapsedAnswer, loadAnswer, staffAnswer, analyticsPlan, staffPlan, financeOff] = await Promise.all([
        weekReport(admin, { bizId: input.bizId, ownerId: input.ownerId, from: input.weekStart, to: weekEnd, locked }),
        weekReport(admin, { bizId: input.bizId, ownerId: input.ownerId, from: addDays(input.weekStart, -7), to: addDays(input.weekStart, -1), locked }),
        clientsLocked ? Promise.resolve(skipped)
            : admin.rpc('assistant_lapsed_clients', { p_biz: input.bizId, p_actor: input.ownerId, p_min_days: DIGEST_LAPSED_MIN_DAYS, p_limit: 20 }),
        admin.rpc('assistant_upcoming_load', { p_biz: input.bizId, p_actor: input.ownerId, p_days: loadDays, p_branch_id: nullableArg<string>(null) }),
        staffLocked ? Promise.resolve(skipped)
            : admin.from('staff').select('id,full_name,is_active').eq('biz_id', input.bizId).eq('is_active', true),
        moneyLocked || clientsLocked ? planWith(admin, 'analytics_full') : Promise.resolve(null),
        staffLocked ? planWith(admin, 'branch_analytics') : Promise.resolve(null),
        moneyLocked ? Promise.resolve(undefined)
            : readFinanceOffPeriods(admin, { bizId: input.bizId, actorId: input.ownerId, from: addDays(input.weekStart, -7), to: weekEnd }),
    ]);
    // Unknown days without amounts would make the turnover a guess: the next run reads it again.
    if (financeOff === null || financeOff === 'forbidden') throw new DigestBuildError('finance_off_failed');
    const uncounted = financeOff && financeOff.periods.length > 0 ? financeOff : undefined;
    if (lapsedAnswer.error) throw new DigestBuildError('lapsed_failed');
    if (loadAnswer.error) throw new DigestBuildError('load_failed');
    if (staffAnswer.error) throw new DigestBuildError('staff_failed');

    // Regulars only (the list is ordered by visits, so every regular of the top 20 is here); names without phones.
    const lapsedAll = (lapsedAnswer.data as { regulars?: unknown; clients?: LapsedRow[] } | null) ?? {};
    const lapsedRows = (Array.isArray(lapsedAll.clients) ? lapsedAll.clients : [])
        .filter((row) => num(row.visits) >= DIGEST_REGULAR_VISITS);
    const lapsedClients = lapsedRows
        .map((row) => ({ name: clientDisplayName(row.firstName, row.lastInitial), visits: num(row.visits),
            last_visit: typeof row.lastVisit === 'string' ? row.lastVisit : '', days_since: num(row.daysSinceLastVisit) }))
        .filter((row): row is DigestLapsedClient => row.name !== null)
        .slice(0, LAPSED_SHOWN);
    // The real count from SQL (all overdue regulars, not only the 20 rows read); an older function: the rows read.
    const lapsedTotal = Math.max(typeof lapsedAll.regulars === 'number' ? lapsedAll.regulars : lapsedRows.length, lapsedClients.length);

    // Next week per master: every active master, with or without bookings.
    const load = loadAnswer.data as { from?: string; to?: string; days?: LoadDay[] } | null;
    const perStaff = new Map<string, { staff_id: string; name: string; bookings: number; booked_minutes: number }>();
    for (const row of (staffAnswer.data ?? []) as Array<{ id: string; full_name: string | null }>) {
        perStaff.set(row.id, { staff_id: row.id, name: row.full_name?.trim() || '—', bookings: 0, booked_minutes: 0 });
    }
    let upcomingBookings = 0;
    let upcomingMinutes = 0;
    for (const day of Array.isArray(load?.days) ? load.days : []) {
        for (const cell of Array.isArray(day.staff) ? day.staff : []) {
            if (typeof cell.staffId !== 'string') continue;
            upcomingBookings += num(cell.bookings);
            upcomingMinutes += num(cell.bookedMinutes);
            if (staffLocked) continue;
            const entry = perStaff.get(cell.staffId)
                ?? { staff_id: cell.staffId, name: typeof cell.name === 'string' && cell.name.trim() ? cell.name.trim() : '—', bookings: 0, booked_minutes: 0 };
            entry.bookings += num(cell.bookings);
            entry.booked_minutes += num(cell.bookedMinutes);
            perStaff.set(cell.staffId, entry);
        }
    }
    const staffRows = [...perStaff.values()].sort((a, b) => b.booked_minutes - a.booked_minutes || a.name.localeCompare(b.name));
    const max = staffRows[0]?.booked_minutes ?? 0;

    const data: WeeklyDigestData = {
        version: 1,
        tz: current.period.tz,
        ...(uncounted ? { finance_off: uncounted } : {}),
        money: moneyLocked || uncounted || !current.money || !previous.money
            ? { locked: true, required_plan: moneyLocked ? analyticsPlan : null }
            : { locked: false, turnover: metric(current.money.turnover, previous.money.turnover), visits: metric(current.money.visits, previous.money.visits) },
        bookings: {
            total: metric(current.bookings.total, previous.bookings.total),
            no_show: metric(current.bookings.noShow, previous.bookings.noShow),
            cancelled: metric(current.bookings.cancelled, previous.bookings.cancelled),
        },
        lapsed: clientsLocked
            ? { locked: true, required_plan: analyticsPlan }
            : { locked: false, total: lapsedTotal, clients: lapsedClients },
        upcoming: {
            from: load?.from ?? today,
            to: load?.to ?? addDays(input.weekStart, 13),
            bookings: upcomingBookings,
            booked_minutes: upcomingMinutes,
            staff: staffLocked
                ? { locked: true, required_plan: staffPlan }
                : { locked: false, rows: staffRows.slice(0, STAFF_ROWS).map((row) => ({ ...row, level: staffLevel(row.booked_minutes, max) })) },
        },
    };
    // A business with nothing in either week and nothing booked gets no digest (no letter about zeros).
    const empty = current.bookings.total === 0 && previous.bookings.total === 0 && upcomingBookings === 0;
    return { data, empty };
}
