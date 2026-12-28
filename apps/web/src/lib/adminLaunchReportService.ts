import { logError } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/** «Запуск»: the super admin's launch report (SQL admin_launch_report, 20261229110000). */
export const ADMIN_LAUNCH_PERIODS = [7, 30] as const;
export type AdminLaunchPeriod = (typeof ADMIN_LAUNCH_PERIODS)[number];

export type AdminLaunchDay = {
    date: string;
    applications: number;
    clientAccounts: number;
    bookingsCreated: number;
    online: number;
    staffMade: number;
    done: number;
    noShow: number;
};

export type AdminLaunchQuietBusiness = {
    id: string;
    name: string;
    slug: string | null;
    approvedAt: string | null;
};

/** The visits of each week at every approved business (SQL admin_bookings_by_week, 20261231850000). */
export type AdminWeeklyBookings = {
    /** The Monday of each week in Bishkek, the current week first. */
    weeks: string[];
    businesses: Array<{
        id: string;
        name: string;
        /** false: the page opens only by its link. */
        inCatalog: boolean;
        /** The same order as the weeks: every visit but the cancelled ones, and those the client booked themselves. */
        weeks: Array<{ total: number; online: number }>;
    }>;
};

/** The current week and the five before it: the last four full weeks and one more to compare with. */
const WEEKS_SHOWN = 6;
/** A business that really keeps its bookings here: so many visits a week, with those its staff entered. */
export const LIVE_VISITS_A_WEEK = 10;

/** How many businesses were live last week, and in each of the last four full weeks. */
export function countLiveBusinesses({ businesses }: AdminWeeklyBookings): { lastWeek: number; fourWeeks: number } {
    const live = (weeks: Array<{ total: number }>) => weeks.every((week) => week.total >= LIVE_VISITS_A_WEEK);
    return {
        lastWeek: businesses.filter((business) => live(business.weeks.slice(1, 2))).length,
        fourWeeks: businesses.filter((business) => live(business.weeks.slice(1, 5))).length,
    };
}

export type AdminLaunchReport = {
    period: { from: string; to: string; tz: string; days: AdminLaunchPeriod };
    applications: { total: number; pending: number; approved: number; rejected: number };
    clientAccounts: number;
    bookings: { created: number; online: number; staffMade: number; done: number; noShow: number };
    businesses: { approved: number; active: number; quietTotal: number; quiet: AdminLaunchQuietBusiness[] };
    byDay: AdminLaunchDay[];
    health: { outboxStuck: number; outboxFailed24h: number; cronFailed24h: number; api5xx24h: number };
    /** null: not read, the other numbers are shown without it. */
    weekly: AdminWeeklyBookings | null;
};

type Raw = Record<string, unknown>;

const obj = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const num = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Newest week first, the businesses with the most visits last week first. null: the answer has no weeks. */
export function normalizeAdminWeeklyBookings(raw: unknown): AdminWeeklyBookings | null {
    const root = obj(raw);
    const mondays = (Array.isArray(root.weeks) ? root.weeks : []).map(str).filter((day): day is string => Boolean(day));
    if (!mondays.length) return null;
    const businesses = (Array.isArray(root.businesses) ? root.businesses : []).map((item) => {
        const row = obj(item);
        const weeks = Array.isArray(row.weeks) ? row.weeks.map(obj) : [];
        return {
            id: str(row.id) ?? '',
            name: str(row.name) ?? '',
            inCatalog: row.inCatalog !== false,
            weeks: mondays.map((_, index) => ({ total: num(weeks[index]?.total), online: num(weeks[index]?.online) })).reverse(),
        };
    }).filter((row) => row.id);
    const visits = (business: { weeks: Array<{ total: number }> }, week: number) => business.weeks[week]?.total ?? 0;
    businesses.sort((a, b) => visits(b, 1) - visits(a, 1) || visits(b, 0) - visits(a, 0) || a.name.localeCompare(b.name, 'ru'));
    return { weeks: mondays.reverse(), businesses };
}

/** Normalises the jsonb answer: numbers are numbers, lists are lists, a missing field is 0 / empty. */
export function normalizeAdminLaunchReport(raw: unknown, days: AdminLaunchPeriod, weekly: unknown = null): AdminLaunchReport {
    const root = obj(raw);
    const period = obj(root.period);
    const applications = obj(root.applications);
    const bookings = obj(root.bookings);
    const businesses = obj(root.businesses);
    const health = obj(root.health);
    return {
        period: { from: str(period.from) ?? '', to: str(period.to) ?? '', tz: str(period.tz) ?? 'Asia/Bishkek', days },
        applications: {
            total: num(applications.total),
            pending: num(applications.pending),
            approved: num(applications.approved),
            rejected: num(applications.rejected),
        },
        clientAccounts: num(root.clientAccounts),
        bookings: {
            created: num(bookings.created),
            online: num(bookings.online),
            staffMade: num(bookings.staffMade),
            done: num(bookings.done),
            noShow: num(bookings.noShow),
        },
        businesses: {
            approved: num(businesses.approved),
            active: num(businesses.active),
            quietTotal: num(businesses.quietTotal),
            quiet: (Array.isArray(businesses.quiet) ? businesses.quiet : []).map((item) => {
                const row = obj(item);
                return { id: str(row.id) ?? '', name: str(row.name) ?? '', slug: str(row.slug), approvedAt: str(row.approvedAt) };
            }).filter((row) => row.id),
        },
        byDay: (Array.isArray(root.byDay) ? root.byDay : []).map((item) => {
            const row = obj(item);
            return {
                date: str(row.date) ?? '',
                applications: num(row.applications),
                clientAccounts: num(row.clientAccounts),
                bookingsCreated: num(row.bookingsCreated),
                online: num(row.online),
                staffMade: num(row.staffMade),
                done: num(row.done),
                noShow: num(row.noShow),
            };
        }),
        health: {
            outboxStuck: num(health.outboxStuck),
            outboxFailed24h: num(health.outboxFailed24h),
            cronFailed24h: num(health.cronFailed24h),
            api5xx24h: num(health.api5xx24h),
        },
        weekly: normalizeAdminWeeklyBookings(weekly),
    };
}

export type AdminLaunchReportResult =
    | { ok: true; data: AdminLaunchReport }
    | { ok: false; error: { message: string; code?: string } };

/** Service client only (the functions are granted to service_role); the caller checks the super admin. */
export async function readAdminLaunchReport(admin: DbRpcClient, days: AdminLaunchPeriod): Promise<AdminLaunchReportResult> {
    const [{ data, error }, weekly] = await Promise.all([
        admin.rpc('admin_launch_report', { p_days: days }),
        admin.rpc('admin_bookings_by_week', { p_weeks: WEEKS_SHOWN }),
    ]);
    if (error) return { ok: false, error: { message: error.message, code: error.code } };
    if (weekly.error) logError('AdminLaunchReport', 'admin_bookings_by_week failed', weekly.error);
    return { ok: true, data: normalizeAdminLaunchReport(data, days, weekly.error ? null : weekly.data) };
}
