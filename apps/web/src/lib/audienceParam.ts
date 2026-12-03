import { isClientAudience, type ClientAudience } from '@shared-client/audience';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';

/** The error code of a wrong `audience` value (docs/AUDIENCE_SPLIT.md). */
export const INVALID_AUDIENCE_CODE = 'invalid_audience';

/** Its message; withErrorHandler answers it in the request's language. */
export const INVALID_AUDIENCE_MESSAGE = serverCommonRu['server.common.audienceInvalid'];

/** The `audience` query parameter of a catalog API: absent or empty = no filter; women | men; else invalid. */
export function parseAudienceParam(value: string | null | undefined):
    | { ok: true; audience: ClientAudience | null }
    | { ok: false } {
    const raw = (value ?? '').trim();
    if (!raw) return { ok: true, audience: null };
    return isClientAudience(raw) ? { ok: true, audience: raw } : { ok: false };
}

/** 400 invalid_audience. */
export function invalidAudienceResponse() {
    return createErrorResponse(INVALID_AUDIENCE_CODE, INVALID_AUDIENCE_MESSAGE, undefined, 400);
}
