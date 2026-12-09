import { DAY_OFF_ERROR_CODES, DAY_OFF_MODES, DAY_OFF_PUSH_EVENTS, isDayOffErrorCode } from './dayOff';

describe('day-off shared constants (day-off CONTRACT §6)', () => {
    test('the error-code guard accepts only listed codes', () => {
        for (const code of DAY_OFF_ERROR_CODES) expect(isDayOffErrorCode(code)).toBe(true);
        expect(isDayOffErrorCode('DAY_OFF_TAKEN')).toBe(false);
        expect(isDayOffErrorCode('forbidden')).toBe(false);
        expect(isDayOffErrorCode(null)).toBe(false);
        expect(isDayOffErrorCode(42)).toBe(false);
    });

    test('modes and push events are the contract values', () => {
        expect(DAY_OFF_MODES).toEqual(['fixed', 'pick']);
        expect(DAY_OFF_PUSH_EVENTS).toEqual([
            'day_freed', 'assigned_by_manager', 'released_by_manager', 'frozen_week_changed', 'weekly_summary',
        ]);
    });
});
