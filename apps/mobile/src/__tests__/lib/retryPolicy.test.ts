import { onlineManager } from '@tanstack/react-query';

import { shouldRetryQuery } from '../../lib/retryPolicy';

describe('query retry policy', () => {
    test('nothing is repeated without a connection', () => {
        onlineManager.setOnline(false);
        try {
            expect(shouldRetryQuery(0, new TypeError('Network request failed'))).toBe(false);
        } finally {
            onlineManager.setOnline(true);
        }
    });

    test.each([
        new TypeError('Network request failed'),
        Object.assign(new Error('HTTP 408'), { status: 408 }),
        Object.assign(new Error('HTTP 429'), { status: 429 }),
        Object.assign(new Error('HTTP 503'), { status: 503 }),
    ])('retries transient failures', (error) => {
        expect(shouldRetryQuery(0, error)).toBe(true);
        expect(shouldRetryQuery(1, error)).toBe(true);
        expect(shouldRetryQuery(2, error)).toBe(false);
    });

    test.each([new Error('Request timed out'), new Error('Supabase request timed out')])(
        'retries a timed-out request once: it already waited the full bound',
        (error) => {
            expect(shouldRetryQuery(0, error)).toBe(true);
            expect(shouldRetryQuery(1, error)).toBe(false);
        },
    );

    test.each([
        Object.assign(new Error('HTTP 400'), { status: 400 }),
        Object.assign(new Error('Unauthorized'), { status: 401 }),
        Object.assign(new Error('Forbidden'), { status: 403 }),
        Object.assign(new Error('Not found'), { status: 404 }),
        Object.assign(new Error('Validation failed'), { status: 422 }),
        new Error('Business rule rejected'),
    ])('does not retry permanent or domain failures', (error) => {
        expect(shouldRetryQuery(0, error)).toBe(false);
    });

    test('a blocked account answering 500 is never retried (KEZEK-MOBILE-2)', () => {
        const error = Object.assign(new Error('Database error granting user'), { status: 500 });
        expect(shouldRetryQuery(0, error)).toBe(false);
        expect(shouldRetryQuery(0, Object.assign(new Error('Internal error'), { status: 500 }))).toBe(true);
    });
});
