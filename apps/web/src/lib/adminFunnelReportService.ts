import { adminAnalyticsRu } from '@/app/_components/i18n/dictionaries/adminAnalytics.ru';
import type { DbRpcClient } from '@/lib/supabaseTypes';
import { nullableArg } from '@/lib/supabaseTypes';

/** The booking funnel over funnel_events, aggregated in SQL (admin_funnel_report, 20261229110000). */
export const FUNNEL_STEPS = [
    'business_view',
    'branch_select',
    'service_select',
    'staff_select',
    'slot_select',
    'booking_success',
] as const;
export type FunnelStepKey = (typeof FUNNEL_STEPS)[number];

/** Russian step names: the API answer keeps them for older clients; the page names steps in its language. */
const STEP_NAMES = Object.fromEntries(
    FUNNEL_STEPS.map((step) => [step, adminAnalyticsRu[`admin.funnelAnalytics.step.${step}`]]),
) as Record<FunnelStepKey, string>;

export type FunnelStepRow = {
    step: FunnelStepKey;
    stepName: string;
    uniqueSessions: number;
    totalEvents: number;
    /** Sessions of this step / sessions of the previous step, percent with 2 decimals; 0 for the first step. */
    conversionRate: number;
};

export type AdminFunnelReport = {
    period: { startDate: string; endDate: string; tz: string };
    funnel: FunnelStepRow[];
    summary: { totalViews: number; totalBookings: number; overallConversionRate: number; totalEvents: number };
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const num = (value: unknown) => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
};

export function buildAdminFunnelReport(raw: unknown, startDate: string, endDate: string): AdminFunnelReport {
    const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const rows = Array.isArray(root.steps) ? (root.steps as Array<Record<string, unknown>>) : [];
    const byStep = new Map(rows.map((row) => [String(row.step), row]));
    const counts = FUNNEL_STEPS.map((step) => ({
        step,
        sessions: num(byStep.get(step)?.sessions),
        events: num(byStep.get(step)?.events),
    }));
    const funnel = counts.map((row, index) => {
        const previous = index > 0 ? counts[index - 1].sessions : 0;
        return {
            step: row.step,
            stepName: STEP_NAMES[row.step],
            uniqueSessions: row.sessions,
            totalEvents: row.events,
            conversionRate: index > 0 && previous > 0 ? round2((row.sessions / previous) * 100) : 0,
        };
    });
    const totalViews = counts[0].sessions;
    const totalBookings = counts[counts.length - 1].sessions;
    return {
        period: { startDate, endDate, tz: typeof root.period === 'object' && root.period ? String((root.period as Record<string, unknown>).tz ?? 'Asia/Bishkek') : 'Asia/Bishkek' },
        funnel,
        summary: {
            totalViews,
            totalBookings,
            overallConversionRate: totalViews > 0 ? round2((totalBookings / totalViews) * 100) : 0,
            totalEvents: num(root.totalEvents),
        },
    };
}

export type AdminFunnelReportResult =
    | { ok: true; data: AdminFunnelReport }
    | { ok: false; error: { message: string; code?: string } };

export async function readAdminFunnelReport(
    admin: DbRpcClient,
    params: { startDate: string; endDate: string; bizId?: string | null; source?: 'public' | 'quickdesk' | null },
): Promise<AdminFunnelReportResult> {
    const { data, error } = await admin.rpc('admin_funnel_report', {
        p_from: params.startDate,
        p_to: params.endDate,
        p_biz_id: nullableArg(params.bizId),
        p_source: nullableArg(params.source),
    });
    if (error) return { ok: false, error: { message: error.message, code: error.code } };
    return { ok: true, data: buildAdminFunnelReport(data, params.startDate, params.endDate) };
}
