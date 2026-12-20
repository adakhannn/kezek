import { salonToday } from '@shared-client/salonToday';

describe('salonToday (audit A19)', () => {
    const lateEvening = Date.parse('2026-12-21T20:30:00Z'); // 02:30 on the 22nd in Bishkek

    test('the business zone decides the day', () => {
        expect(salonToday('Asia/Bishkek', lateEvening)).toBe('2026-12-22');
        expect(salonToday('UTC', lateEvening)).toBe('2026-12-21');
    });

    test('a missing or unknown zone means Bishkek, not UTC', () => {
        expect(salonToday(null, lateEvening)).toBe('2026-12-22');
        expect(salonToday('Not/AZone', new Date(lateEvening))).toBe('2026-12-22');
    });
});
