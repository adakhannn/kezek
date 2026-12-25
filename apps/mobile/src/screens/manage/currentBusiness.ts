import { apiRequest } from '../../lib/api';

/**
 * The web cabinet's API acts on the user's current business (user_current_business, the same row
 * the website's /select-business writes). Before a management screen reads or writes, the business
 * chosen in the app is made current with POST /api/me/current-business; one request per business
 * per app run, shared by every caller.
 */
const pending = new Map<string, Promise<void>>();
/** The last choice sent: the next one waits for it, so the server ends on the business chosen last, not on the slower request. */
let lastSent: Promise<unknown> = Promise.resolve();

export function ensureCurrentBusiness(bizId: string): Promise<void> {
    let request = pending.get(bizId);
    if (!request) {
        // Another business chosen meanwhile: the previous choice is stale.
        pending.clear();
        const send = () => apiRequest<{ ok?: boolean }>('/me/current-business', {
            method: 'POST',
            body: JSON.stringify({ bizId }),
        });
        request = lastSent.then(send, send).then((response) => {
            if (!response?.ok) throw new Error('Current business was not selected');
        });
        lastSent = request;
        request.catch(() => pending.delete(bizId));
        pending.set(bizId, request);
    }
    return request;
}

/** Resolves when the last choice sent is answered, accepted or not: a read right after a switch does not overtake it. */
export const lastChoiceAnswered = (): Promise<void> => lastSent.then(() => undefined, () => undefined);

/** Forget the cached choice (sign-out, or the website may have switched the business). */
export function resetCurrentBusiness(): void {
    pending.clear();
}

/**
 * Sends the choice again, past the cache: before a step that acts on the business (a «Помощник» question, «Записать»),
 * since the website or another device may have switched the current business since this app run chose it.
 */
export function refreshCurrentBusiness(bizId: string): Promise<void> {
    pending.clear();
    return ensureCurrentBusiness(bizId);
}
