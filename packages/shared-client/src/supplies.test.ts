import {
    SUPPLY_ERROR_CODES,
    SUPPLY_ITEM_STATUSES,
    SUPPLY_PUSH_EVENTS,
    SUPPLY_ROUND_STATUSES,
    SUPPLY_SETTABLE_STATUSES,
    SUPPLY_URGENCIES,
    isSupplyErrorCode,
} from './supplies';

describe('supplies shared constants (supplies CONTRACT §4)', () => {
    test('the error-code guard accepts only listed codes', () => {
        for (const code of SUPPLY_ERROR_CODES) expect(isSupplyErrorCode(code)).toBe(true);
        expect(isSupplyErrorCode('SUPPLY_DUPLICATE')).toBe(false);
        expect(isSupplyErrorCode('forbidden')).toBe(false);
        expect(isSupplyErrorCode(null)).toBe(false);
        expect(isSupplyErrorCode(42)).toBe(false);
    });

    test('statuses, urgencies and push events are the contract values', () => {
        expect(SUPPLY_URGENCIES).toEqual(['out', 'low', 'none']);
        expect(SUPPLY_ITEM_STATUSES).toEqual(['pending', 'bought', 'not_found', 'removed', 'carried']);
        expect(SUPPLY_SETTABLE_STATUSES).toEqual(['pending', 'bought', 'not_found', 'removed']);
        expect(SUPPLY_ROUND_STATUSES).toEqual(['open', 'shopping', 'done']);
        expect(SUPPLY_PUSH_EVENTS).toEqual(['items_out', 'reminder_staff', 'reminder_managers', 'overdue']);
    });
});
