/**
 * GET /api/dashboard/reports (docs/analytics/REPORTS.md, 20261229100000_business_reports.sql). The shape is the
 * contract the website and the app share: do not change it without the app.
 */
export type ReportSection = 'money' | 'clients' | 'services' | 'staff' | 'load' | 'filters';
export type ReportsLocale = 'ru' | 'ky' | 'en';

export type ReportsResponse = {
    period: { from: string; to: string; today: string; tz: string };
    filters: { branchId: string | null; staffId: string | null };
    locked: ReportSection[];
    bookings: {
        total: number; done: number; cancelled: number; noShow: number; upcoming: number; notClosed: number;
        noShowRate: number | null; online: number; staffMade: number;
        byDay: Array<{ date: string; total: number; done: number; cancelled: number; noShow: number }>;
    };
    money: null | {
        turnover: number; visits: number; avgCheck: number | null;
        byDay: Array<{ date: string; turnover: number; visits: number }>;
    };
    clients: null | {
        served: number; new: number; returning: number; returningRate: number | null;
        lapsed: Array<{ key: string; name: string | null; lastVisit: string; visits: number }>;
    };
    services: null | Array<{ serviceId: string | null; name: string; visits: number; turnover: number }>;
    staff: null | Array<{
        staffId: string; name: string; visits: number; turnover: number; avgCheck: number | null;
        noShow: number; noShowRate: number | null; returningRate: number | null;
    }>;
    load: null | { hourFrom: number; hourTo: number; cells: Array<{ weekday: number; hour: number; visits: number }> };
};
