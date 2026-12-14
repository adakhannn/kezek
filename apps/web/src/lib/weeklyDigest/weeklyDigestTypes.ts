/**
 * The weekly owner digest «Итоги недели» (docs/digest/WEEKLY_DIGEST.md): the shape stored in public.weekly_digests.data
 * and returned by GET /api/dashboard/weekly-digest. The website and the app share it: do not change it without the app
 * (apps/mobile/src/screens/manage/analytics/weeklyDigestData.ts).
 */

/** A number of the past week against the week before. change_pct is rounded; null when the week before had 0. */
export type DigestMetric = { value: number; previous: number; change_pct: number | null };

export type DigestPlanRef = { code: string; name_ru: string; name_ky: string | null; name_en: string | null };

export type DigestStaffLevel = 'busy' | 'normal' | 'free';

export type WeeklyDigestData = {
    version: 1;
    tz: string;
    /** Turnover and visits are the «Отчёты» / Finance numbers; a plan without full analytics gets the locked line. */
    money: { locked: false; turnover: DigestMetric; visits: DigestMetric } | { locked: true; required_plan: DigestPlanRef | null };
    bookings: { total: DigestMetric; no_show: DigestMetric; cancelled: DigestMetric };
    /** Regular clients (2+ visits) overdue 30+ days with nothing booked; at most 3, first name and surname initial only. */
    lapsed: { total: number; clients: Array<{ name: string; visits: number; last_visit: string; days_since: number }> };
    /** The coming Monday..Sunday from the morning the digest is built. */
    upcoming: {
        from: string; to: string; bookings: number; booked_minutes: number;
        staff: Array<{ staff_id: string; name: string; bookings: number; booked_minutes: number; level: DigestStaffLevel }>;
    };
};

export type WeeklyDigest = WeeklyDigestData & {
    id: string;
    week_start: string;
    week_end: string;
    created_at: string;
    advice: string | null;
};

/** GET/PUT /api/dashboard/weekly-digest (top-level fields, as /api/dashboard/client-assistant). */
export type WeeklyDigestState = { email_enabled: boolean; can_edit: boolean; digest: WeeklyDigest | null };
