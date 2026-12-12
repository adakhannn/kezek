import type { ReportsResponse } from '../../../screens/manage/analytics/reportsData';

/** A full GET /api/dashboard/reports `data` (contract in docs/analytics/REPORTS.md); override per test. */
export function reportsFixture(overrides: Partial<ReportsResponse> = {}): ReportsResponse {
    return {
        period: { from: '2026-11-14', to: '2026-12-13', today: '2026-12-13', tz: 'Asia/Bishkek' },
        filters: { branchId: null, staffId: null },
        locked: [],
        bookings: {
            total: 20, done: 12, cancelled: 3, noShow: 2, upcoming: 2, notClosed: 1, noShowRate: 2 / 14,
            online: 8, staffMade: 10,
            byDay: [
                { date: '2026-12-12', total: 9, done: 6, cancelled: 1, noShow: 1 },
                { date: '2026-12-13', total: 11, done: 6, cancelled: 2, noShow: 1 },
            ],
        },
        money: {
            turnover: 15000, visits: 13, avgCheck: 1153.85,
            byDay: [
                { date: '2026-12-12', turnover: 7000, visits: 6 },
                { date: '2026-12-13', turnover: 8000, visits: 7 },
            ],
        },
        clients: {
            served: 10, new: 4, returning: 6, returningRate: 0.6,
            lapsed: [{ key: 'p:+996555123456', name: 'Айгерим', lastVisit: '2026-09-01', visits: 5 }],
        },
        services: [{ serviceId: 'svc-1', name: 'Стрижка', visits: 9, turnover: 9000 }],
        staff: [{ staffId: 'st-1', name: 'Азамат', visits: 13, turnover: 15000, avgCheck: 1153.85, noShow: 2, noShowRate: 0.13, returningRate: 0.6 }],
        load: { hourFrom: 10, hourTo: 12, cells: [{ weekday: 1, hour: 10, visits: 4 }, { weekday: 3, hour: 11, visits: 2 }] },
        ...overrides,
    };
}
