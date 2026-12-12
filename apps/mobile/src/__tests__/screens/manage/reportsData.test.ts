import { apiRequest } from '../../../lib/api';
import {
    fetchReports,
    isEmptyReport,
    loadGrid,
    parseReports,
    presetQueryRange,
    presetRange,
    reportsPath,
    ReportsShapeError,
    unknownSourceCount,
} from '../../../screens/manage/analytics/reportsData';
import { reportsFixture } from './reportsFixture';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

describe('reports presets', () => {
    test('30 days is the server default; other presets wait for the server today', () => {
        expect(presetQueryRange('30', null)).toBeNull();
        expect(presetQueryRange('30', '2026-12-13')).toBeNull();
        expect(presetQueryRange('7', null)).toBe('wait');
        expect(presetQueryRange('7', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    });

    test('7 and 30 days end today and include both ends', () => {
        expect(presetRange('7', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
        expect(presetRange('30', '2026-12-13')).toEqual({ from: '2026-11-14', to: '2026-12-13' });
    });

    test('this month runs to today, last month is the whole previous month (across a year)', () => {
        expect(presetRange('month', '2026-12-13')).toEqual({ from: '2026-12-01', to: '2026-12-13' });
        expect(presetRange('lastMonth', '2026-12-13')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
        expect(presetRange('lastMonth', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
        expect(presetRange('lastMonth', '2028-03-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    });
});

describe('reports response guard', () => {
    test('a full answer passes unchanged', () => {
        const data = reportsFixture();
        expect(parseReports(JSON.parse(JSON.stringify(data)))).toEqual(data);
    });

    test('locked sections are null; unknown lock names are dropped', () => {
        const parsed = parseReports({
            ...reportsFixture(),
            money: null, clients: null, services: null, staff: null, load: null,
            locked: ['money', 'clients', 'services', 'staff', 'load', 'filters', 'future'],
        });
        expect(parsed.money).toBeNull();
        expect(parsed.staff).toBeNull();
        expect(parsed.locked).toEqual(['money', 'clients', 'services', 'staff', 'load', 'filters']);
    });

    test('a wrong shape is an error, never zeros', () => {
        expect(() => parseReports(null)).toThrow(ReportsShapeError);
        expect(() => parseReports({ ...reportsFixture(), bookings: { ...reportsFixture().bookings, total: '20' } })).toThrow(/bookings.total/);
        expect(() => parseReports({ ...reportsFixture(), money: { turnover: 1 } })).toThrow(/money.visits/);
        expect(() => parseReports({ ...reportsFixture(), staff: {} })).toThrow(ReportsShapeError);
        expect(() => parseReports({ ...reportsFixture(), period: { from: 'x', to: '2026-12-13', today: '2026-12-13', tz: 'UTC' } })).toThrow(/period|from/);
    });
});

describe('reports shaping', () => {
    test('the load grid is scaled by the busiest cell, Mon..Sun × hourFrom..hourTo', () => {
        const grid = loadGrid({ hourFrom: 10, hourTo: 12, cells: [
            { weekday: 1, hour: 10, visits: 4 },
            { weekday: 3, hour: 11, visits: 2 },
            { weekday: 3, hour: 11, visits: 1 },
        ] });
        expect(grid.hours).toEqual([10, 11, 12]);
        expect(grid.rows).toHaveLength(7);
        expect(grid.max).toBe(4);
        expect(grid.rows[0].cells[0]).toEqual({ hour: 10, visits: 4, share: 1 });
        expect(grid.rows[2].cells[1]).toEqual({ hour: 11, visits: 3, share: 0.75 });
        expect(grid.rows[6].cells[2]).toEqual({ hour: 12, visits: 0, share: 0 });
    });

    test('the full grid of the server (zeros included) keeps the same scale', () => {
        const cells = [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [9, 10].map((hour) => ({ weekday, hour, visits: weekday === 2 && hour === 10 ? 5 : 0 })));
        const grid = loadGrid({ hourFrom: 9, hourTo: 10, cells });
        expect(grid.max).toBe(5);
        expect(grid.rows[1].cells[1]).toEqual({ hour: 10, visits: 5, share: 1 });
        expect(grid.rows[0].cells[0]).toEqual({ hour: 9, visits: 0, share: 0 });
    });

    test('an empty load grid is all zeros (no division by zero)', () => {
        const grid = loadGrid({ hourFrom: 9, hourTo: 21, cells: [] });
        expect(grid.hours).toHaveLength(13);
        expect(grid.max).toBe(0);
        expect(grid.rows.every((row) => row.cells.every((cell) => cell.share === 0))).toBe(true);
    });

    test('empty report, unknown sources', () => {
        const report = reportsFixture();
        expect(isEmptyReport(report)).toBe(false);
        const none = { ...report.bookings, total: 0, done: 0, online: 0, staffMade: 0 };
        expect(isEmptyReport({ ...report, bookings: none, money: { ...report.money!, visits: 0 } })).toBe(true);
        // A walk-in on a shift line is still a visit.
        expect(isEmptyReport({ ...report, bookings: none })).toBe(false);
        expect(isEmptyReport({ ...report, bookings: none, money: null })).toBe(true);
        expect(unknownSourceCount(report.bookings)).toBe(2);
        expect(unknownSourceCount({ ...report.bookings, online: 15, staffMade: 10 })).toBe(0);
    });
});

describe('reports request', () => {
    test('the path carries the period, the filters and the locale', () => {
        expect(reportsPath({ range: { from: '2026-11-01', to: '2026-11-30' }, branchId: null, staffId: null, locale: 'ky' }))
            .toBe('/api/dashboard/reports?from=2026-11-01&to=2026-11-30&locale=ky');
        expect(reportsPath({ range: { from: '2026-11-01', to: '2026-11-30' }, branchId: 'br 1', staffId: 'st-1', locale: 'ru' }))
            .toBe('/api/dashboard/reports?from=2026-11-01&to=2026-11-30&branchId=br%201&staffId=st-1&locale=ru');
        // No range: the server's default period (30 days up to the business's today).
        expect(reportsPath({ range: null, branchId: null, staffId: null, locale: 'en' })).toBe('/api/dashboard/reports?locale=en');
    });

    test('ok answers are parsed; a failed one throws', async () => {
        api.mockResolvedValueOnce({ ok: true, data: reportsFixture() });
        await expect(fetchReports({ range: null, branchId: null, staffId: null, locale: 'ru' })).resolves.toEqual(reportsFixture());
        api.mockResolvedValueOnce({ ok: false, message: 'nope' });
        await expect(fetchReports({ range: null, branchId: null, staffId: null, locale: 'ru' })).rejects.toThrow('nope');
    });
});
