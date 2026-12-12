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

export type AdminLaunchReport = {
    period: { from: string; to: string; tz: string; days: AdminLaunchPeriod };
    applications: { total: number; pending: number; approved: number; rejected: number };
    clientAccounts: number;
    bookings: { created: number; online: number; staffMade: number; done: number; noShow: number };
    businesses: { approved: number; active: number; quietTotal: number; quiet: AdminLaunchQuietBusiness[] };
    byDay: AdminLaunchDay[];
    health: { outboxStuck: number; outboxFailed24h: number; cronFailed24h: number; api5xx24h: number };
};

type Raw = Record<string, unknown>;

const obj = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const num = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Normalises the jsonb answer: numbers are numbers, lists are lists, a missing field is 0 / empty. */
export function normalizeAdminLaunchReport(raw: unknown, days: AdminLaunchPeriod): AdminLaunchReport {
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
    };
}

export type AdminLaunchReportResult =
    | { ok: true; data: AdminLaunchReport }
    | { ok: false; error: { message: string; code?: string } };

/** Service client only (the function is granted to service_role); the caller checks the super admin. */
export async function readAdminLaunchReport(admin: DbRpcClient, days: AdminLaunchPeriod): Promise<AdminLaunchReportResult> {
    const { data, error } = await admin.rpc('admin_launch_report', { p_days: days });
    if (error) return { ok: false, error: { message: error.message, code: error.code } };
    return { ok: true, data: normalizeAdminLaunchReport(data, days) };
}
