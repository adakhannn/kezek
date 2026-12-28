import { onlineManager } from '@tanstack/react-query';

import { getRawErrorMessage, isAccountSuspendedError, isNetworkError } from './errors';
import { isTimeoutError } from './fetchWithTimeout';

const TRANSIENT_HTTP_STATUSES = new Set([408, 425, 429]);

function getErrorStatus(error: unknown): number | undefined {
    if (error && typeof error === 'object' && 'status' in error) {
        const status = (error as { status?: unknown }).status;
        if (typeof status === 'number') return status;
    }

    const match = getRawErrorMessage(error).match(/\b(?:HTTP\s*)?([45]\d{2})\b/i);
    return match ? Number(match[1]) : undefined;
}

export function isTransientQueryError(error: unknown): boolean {
    // A blocked account answers 500 too, but it stays blocked: never retry it.
    if (isAccountSuspendedError(error)) return false;
    if (isNetworkError(error)) return true;

    if (/timeout|timed out|temporarily unavailable/i.test(getRawErrorMessage(error))) {
        return true;
    }

    const status = getErrorStatus(error);
    return status !== undefined && (TRANSIENT_HTTP_STATUSES.has(status) || status >= 500);
}

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
    // Nothing to repeat without a connection: the screen says so at once, and the connection coming back reads it again.
    if (!onlineManager.isOnline()) return false;
    // A timed-out request already waited the full bound (20 s for Supabase): retry it once, not twice.
    if (/timeout|timed out/i.test(getRawErrorMessage(error)) || isTimeoutError(error)) return failureCount < 1;
    return failureCount < 2 && isTransientQueryError(error);
}
