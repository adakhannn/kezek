import { serverReportsEn } from '@/app/_components/i18n/dictionaries/serverReports.en';
import { serverReportsKy } from '@/app/_components/i18n/dictionaries/serverReports.ky';
import { serverReportsRu } from '@/app/_components/i18n/dictionaries/serverReports.ru';
import type { PlanAccess } from '@/lib/billing/planAccess';
import { logError } from '@/lib/log';
import type { ReportSection, ReportsLocale, ReportsResponse } from '@/lib/reports/reportsTypes';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';

export type { ReportSection, ReportsLocale, ReportsResponse } from '@/lib/reports/reportsTypes';

// Owner «Отчёты» (docs/analytics/REPORTS.md): one live read of public.business_reports plus the tariff split.

/** The sections a plan does not open (docs/billing/TARIFFS.md §2). Unknown access (null) or a plan before launch: none. */
export function lockedReportSections(access: PlanAccess | null): ReportSection[] {
    if (!access || !access.launched) return [];
    const features = new Set(access.features);
    const locked: ReportSection[] = [];
    if (!features.has('analytics_full')) locked.push('money', 'clients', 'services');
    if (!features.has('branch_analytics')) locked.push('staff', 'load', 'filters');
    return locked;
}

const UNTITLED: Record<ReportsLocale, string> = {
    ru: serverReportsRu['server.reports.untitledService'],
    ky: serverReportsKy['server.reports.untitledService'],
    en: serverReportsEn['server.reports.untitledService'],
};

type Failure = { ok: false; status: 400 | 403 | 500; error: 'validation' | 'forbidden' | 'internal'; message: string };

/** The SQL refusals as fixed public messages; the database text is only logged. */
function mapReportsError(error: { code?: string; message?: string }): Failure {
    const message = error.message ?? '';
    if (message.includes('REPORTS_RANGE_INVALID')) return { ok: false, status: 400, error: 'validation', message: serverReportsRu['server.reports.rangeInvalid'] };
    if (message.includes('REPORTS_SCOPE_INVALID')) return { ok: false, status: 400, error: 'validation', message: serverReportsRu['server.reports.scopeInvalid'] };
    // Only the report's own refusal: any other 42501 (a missing grant) is a server fault, logged as a 500.
    if (message.includes('REPORTS_FORBIDDEN')) {
        return { ok: false, status: 403, error: 'forbidden', message: serverReportsRu['server.reports.forbidden'] };
    }
    return { ok: false, status: 500, error: 'internal', message: serverReportsRu['server.reports.failed'] };
}

type RawReport = Omit<ReportsResponse, 'locked'>;

function isRawReport(value: unknown): value is RawReport {
    const report = value as RawReport | null;
    return !!report && typeof report === 'object' && !!report.period && typeof report.period.from === 'string'
        && !!report.bookings && Array.isArray(report.bookings.byDay) && !!report.filters;
}

export async function readBusinessReports(client: DbRpcClient, scope: {
    bizId: string; actorId: string; from: string; to: string;
    branchId?: string | null; staffId?: string | null; locale: ReportsLocale; locked: ReportSection[];
}): Promise<{ ok: true; data: ReportsResponse } | Failure> {
    const filtersLocked = scope.locked.includes('filters');
    const sections = (['money', 'clients', 'services', 'staff', 'load'] as const).filter((section) => !scope.locked.includes(section));
    const { data, error } = await client.rpc('business_reports', {
        p_biz_id: scope.bizId,
        p_actor_id: scope.actorId,
        p_from: scope.from,
        p_to: scope.to,
        p_branch_id: nullableArg(filtersLocked ? null : scope.branchId),
        p_staff_id: nullableArg(filtersLocked ? null : scope.staffId),
        p_locale: scope.locale,
        p_sections: sections,
    });
    if (error) {
        const failure = mapReportsError(error);
        if (failure.status === 500) logError('BusinessReports', 'business_reports failed', error);
        return failure;
    }
    if (!isRawReport(data)) {
        logError('BusinessReports', 'business_reports returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverReportsRu['server.reports.failed'] };
    }
    const report = data;
    return {
        ok: true,
        data: {
            period: report.period,
            filters: report.filters,
            locked: scope.locked,
            bookings: report.bookings,
            money: report.money ?? null,
            clients: report.clients ?? null,
            services: report.services
                ? report.services.map((service) => ({ ...service, name: service.name || UNTITLED[scope.locale] }))
                : null,
            staff: report.staff ?? null,
            load: report.load ?? null,
        },
    };
}
