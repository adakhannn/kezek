import {
    RETURN_REMINDER_DAYS_MAX,
    RETURN_REMINDER_DAYS_MIN,
    RETURN_REMINDER_ERROR_CODES,
    RETURN_REMINDER_MODES,
    RETURN_REMINDER_OPT_OUT_SCOPES,
    RETURN_REMINDER_PUSH_TYPE,
    RETURN_REMINDER_TOKEN_PATTERN,
    isReturnReminderDays,
    isReturnReminderErrorCode,
    isReturnReminderPushData,
    isReturnReminderToken,
    isReturnRemindersUnavailable,
} from './returnReminders';

const TOKEN = 'A'.repeat(20) + '-_' + 'b9'.repeat(10) + 'z';

describe('return reminders shared constants (return reminders CONTRACT §4B)', () => {
    test('modes, scopes, bounds and error codes are the contract values', () => {
        expect(RETURN_REMINDER_MODES).toEqual(['business', 'days', 'off']);
        expect(RETURN_REMINDER_OPT_OUT_SCOPES).toEqual(['business', 'all']);
        expect(RETURN_REMINDER_DAYS_MIN).toBe(7);
        expect(RETURN_REMINDER_DAYS_MAX).toBe(365);
        expect(RETURN_REMINDER_PUSH_TYPE).toBe('return_reminder');
        expect(RETURN_REMINDER_ERROR_CODES).toEqual([
            'validation', 'unauthorized', 'forbidden', 'not_found', 'return_reminder_busy', 'service_unavailable', 'internal',
        ]);
    });

    test('the error-code guard accepts only listed codes', () => {
        for (const code of RETURN_REMINDER_ERROR_CODES) expect(isReturnReminderErrorCode(code)).toBe(true);
        expect(isReturnReminderErrorCode('favorite_busy')).toBe(false);
        expect(isReturnReminderErrorCode('RETURN_REMINDER_BUSY')).toBe(false);
        expect(isReturnReminderErrorCode(undefined)).toBe(false);
    });

    test('a term is an integer 7..365', () => {
        expect(isReturnReminderDays(7)).toBe(true);
        expect(isReturnReminderDays(30)).toBe(true);
        expect(isReturnReminderDays(365)).toBe(true);
        expect(isReturnReminderDays(6)).toBe(false);
        expect(isReturnReminderDays(366)).toBe(false);
        expect(isReturnReminderDays(30.5)).toBe(false);
        expect(isReturnReminderDays('30')).toBe(false);
        expect(isReturnReminderDays(null)).toBe(false);
    });

    test('a link token is 43 base64url characters', () => {
        expect(TOKEN).toHaveLength(43);
        expect(RETURN_REMINDER_TOKEN_PATTERN.test(TOKEN)).toBe(true);
        expect(isReturnReminderToken(TOKEN)).toBe(true);
        expect(isReturnReminderToken(TOKEN.slice(1))).toBe(false);
        expect(isReturnReminderToken(TOKEN + 'a')).toBe(false);
        expect(isReturnReminderToken(TOKEN.slice(1) + '=')).toBe(false);
        expect(isReturnReminderToken(TOKEN.slice(1) + '+')).toBe(false);
        expect(isReturnReminderToken(42)).toBe(false);
    });

    test('the feature is hidden on 503 / 404 of a server without it, not on busy or a real not_found', () => {
        expect(isReturnRemindersUnavailable(503, 'service_unavailable')).toBe(true);
        expect(isReturnRemindersUnavailable(503, 'return_reminder_busy')).toBe(false);
        expect(isReturnRemindersUnavailable(404, null)).toBe(true);
        expect(isReturnRemindersUnavailable(404, 'not_found')).toBe(false);
        expect(isReturnRemindersUnavailable(401, 'unauthorized')).toBe(false);
        expect(isReturnRemindersUnavailable(400, 'validation')).toBe(false);
        expect(isReturnRemindersUnavailable(undefined, undefined)).toBe(false);
    });

    test('push data guard accepts only the contract shape', () => {
        const data = {
            type: 'return_reminder',
            token: TOKEN,
            bookingId: '33333333-3333-4333-8333-333333333333',
            bizId: '22222222-2222-4222-8222-222222222222',
        };
        expect(isReturnReminderPushData(data)).toBe(true);
        expect(isReturnReminderPushData({ ...data, type: 'review_request' })).toBe(false);
        expect(isReturnReminderPushData({ ...data, token: 'short' })).toBe(false);
        expect(isReturnReminderPushData({ ...data, bookingId: '' })).toBe(false);
        expect(isReturnReminderPushData({ ...data, bizId: undefined })).toBe(false);
        expect(isReturnReminderPushData(null)).toBe(false);
        expect(isReturnReminderPushData('return_reminder')).toBe(false);
    });
});
