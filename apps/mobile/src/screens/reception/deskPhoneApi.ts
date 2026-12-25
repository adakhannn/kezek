import type { DeskScreen, PhoneState } from '@shared-client/reception';
import type { PhonePress, PhoneRefusal } from '@shared-client/receptionPhone';

import type { MobileI18nKey, Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { getApiErrorCode } from '../../lib/errors';

const ROUTE = '/api/queue/desk';
const GIVE_UP_MS = 15_000;

type Envelope<T> = { ok?: boolean; data?: T };

/** The shared rules of the reception name their texts by key; the app keeps them under the same keys (dictionaries/reception.*.ts). */
export const receptionWords = (t: Translate) => (key: string): string => t(key as MobileI18nKey);

/** What the tablet and the server say about whoever has read the code; null: no answer. Without an account it says only which salon this is. */
export async function readDeskPhone(code: string): Promise<PhoneState | null> {
    try {
        const answer = await apiRequest<Envelope<PhoneState>>(`${ROUTE}?code=${encodeURIComponent(code)}`, { timeoutMs: GIVE_UP_MS });
        return answer.ok ? answer.data ?? null : null;
    } catch {
        return null;
    }
}

async function command(options: { method: 'POST' | 'DELETE'; body?: string }): Promise<PhoneRefusal | null> {
    try {
        const answer = await apiRequest<Envelope<{ opened?: DeskScreen; closed?: boolean }>>(ROUTE, { ...options, timeoutMs: GIVE_UP_MS });
        return answer.ok ? null : { code: null, message: null };
    } catch (error) {
        const code = getApiErrorCode(error) ?? null;
        const said = (error as { details?: { message?: unknown } | null } | null)?.details?.message;
        return { code, message: code && typeof said === 'string' ? said : null };
    }
}

/** «Продолжить на планшете», or the number on the tablet for the work screen; null: the tablet is opening. */
export const openDesk = (code: string, press: PhonePress) => command({ method: 'POST', body: JSON.stringify({ code, ...press }) });
/** «Закрыть рабочий экран», whatever this person has open on any tablet; null: closed. */
export const closeDesk = () => command({ method: 'DELETE' });
