import {
    readTimeOffRequest, readTimeOffRequestList, timeOffRequestDays, timeOffRequestProblem, timeOffRequestStatus, TIME_OFF_REQUEST_MAX_DAYS,
} from './timeOffRequests';

const TODAY = '2099-01-07';
const row = (extra: Record<string, unknown> = {}) => ({
    id: 'r1', staffId: 's1', staffName: ' Айгуль ', from: '2099-01-10', to: '2099-01-12', comment: '', status: 'pending',
    createdAt: '2099-01-01T10:00:00Z', decidedAt: null, note: null, ...extra,
});

describe('timeOffRequests', () => {
    test('days are counted with both ends', () => {
        expect(timeOffRequestDays('2099-01-10', '2099-01-10')).toBe(1);
        expect(timeOffRequestDays('2099-01-30', '2099-02-02')).toBe(4);
    });

    test('the form refuses past days, a reversed period, more than 93 days and a long comment', () => {
        expect(timeOffRequestProblem({ from: TODAY, to: TODAY }, TODAY)).toBeNull();
        expect(timeOffRequestProblem({ from: '2099-01-06', to: TODAY }, TODAY)).toBe('past');
        expect(timeOffRequestProblem({ from: '', to: TODAY }, TODAY)).toBe('past');
        expect(timeOffRequestProblem({ from: '2099-01-09', to: '2099-01-08' }, TODAY)).toBe('order');
        expect(timeOffRequestProblem({ from: TODAY, to: '2099-04-09' }, TODAY)).toBeNull();
        expect(timeOffRequestDays(TODAY, '2099-04-09')).toBe(TIME_OFF_REQUEST_MAX_DAYS);
        expect(timeOffRequestProblem({ from: TODAY, to: '2099-04-10' }, TODAY)).toBe('long');
        expect(timeOffRequestProblem({ from: TODAY, to: TODAY, comment: 'x'.repeat(241) }, TODAY)).toBe('text');
    });

    test('a pending request whose last day passed is expired; an unknown status reads as cancelled', () => {
        expect(timeOffRequestStatus('pending', TODAY, TODAY)).toBe('pending');
        expect(timeOffRequestStatus('pending', '2099-01-06', TODAY)).toBe('expired');
        expect(timeOffRequestStatus('approved', '2099-01-06', TODAY)).toBe('approved');
        expect(timeOffRequestStatus('weird', TODAY, TODAY)).toBe('cancelled');
    });

    test('reads an answer; malformed rows are dropped, a malformed list is null', () => {
        expect(readTimeOffRequest(row())).toEqual({ ...row(), staffName: 'Айгуль', comment: null });
        expect(readTimeOffRequest(row({ from: '10.01.2099' }))).toBeNull();
        expect(readTimeOffRequest(row({ status: 'maybe' }))).toBeNull();
        expect(readTimeOffRequestList({ today: TODAY, items: [row(), { id: 1 }] })?.items).toHaveLength(1);
        expect(readTimeOffRequestList({ items: [] })).toBeNull();
        expect(readTimeOffRequestList(null)).toBeNull();
    });
});
