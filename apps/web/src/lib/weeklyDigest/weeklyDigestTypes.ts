/**
 * The weekly owner digest «Итоги недели» (docs/digest/WEEKLY_DIGEST.md): the shape stored in public.weekly_digests.data
 * and returned by GET /api/dashboard/weekly-digest. The website and the app share it: do not change it without the app
 * (apps/mobile/src/screens/manage/analytics/weeklyDigestData.ts).
 */

import type { FinanceOffPeriods } from '@shared-client/sections';

/** A number of the past week against the week before. change_pct is rounded; null when the week before had 0. */
export type DigestMetric = { value: number; previous: number; change_pct: number | null };

export type DigestPlanRef = { code: string; name_ru: string; name_ky: string | null; name_en: string | null };

export type DigestStaffLevel = 'busy' | 'normal' | 'free';

export type DigestLapsedClient = { name: string; visits: number; last_visit: string; days_since: number };

export type DigestStaffRow = { staff_id: string; name: string; bookings: number; booked_minutes: number; level: DigestStaffLevel };

export type WeeklyDigestData = {
    version: 1;
    tz: string;
    /** Turnover and visits are the «Отчёты» / Finance numbers; a plan without full analytics gets the locked line. */
    money: { locked: false; turnover: DigestMetric; visits: DigestMetric } | { locked: true; required_plan: DigestPlanRef | null };
    /**
     * Present when «Финансы» were off on some day of the week or of the week before (docs/BUSINESS_SECTIONS.md): money is
     * then locked without a plan, because neither the sum nor the comparison would be true, and these days are named instead.
     */
    finance_off?: FinanceOffPeriods;
    bookings: { total: DigestMetric; no_show: DigestMetric; cancelled: DigestMetric };
    /**
     * Regular clients (2+ visits) overdue 30+ days with nothing booked: total is the real count, at most 3 named (first
     * name and surname initial only; the list is emptied after 30 days and for a client deleting the account). Locked
     * where «Отчёты» lock the clients section (no full analytics).
     */
    lapsed: { locked: false; total: number; clients: DigestLapsedClient[] } | { locked: true; required_plan: DigestPlanRef | null };
    /**
     * From the build day to the Sunday after the digest's week. The totals are in every plan; the per-master rows are
     * locked where «Отчёты» lock the staff and load sections (no staff analytics).
     */
    upcoming: {
        from: string; to: string; bookings: number; booked_minutes: number;
        staff: { locked: false; rows: DigestStaffRow[] } | { locked: true; required_plan: DigestPlanRef | null };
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
export type WeeklyDigestState = { email_enabled: boolean; push_enabled: boolean; can_edit: boolean; digest: WeeklyDigest | null };
