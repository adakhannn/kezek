import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { REQUESTED_BIZ_HEADER } from '@/lib/requestedBusinessHeader';

/**
 * `X-Kezek-Biz-Id`: the business the caller has on screen (the mobile app sends it on every «Помощник» and
 * «Чат-запись» settings call, and «Настройки → Разделы» on every call of the site and the app). The dashboard routes act on the current business (user_current_business), which another
 * tab or device may have switched; when the header is present and names a different business — or is not a uuid — the
 * route answers 409 business_mismatch before any rate limit, quota reserve or model call. No header: unchanged.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The 409 to return, or null when the header is absent or names the resolved business. */
export function businessMismatchResponse(req: Request | undefined, resolvedBizId: string): NextResponse | null {
    const raw = req?.headers.get(REQUESTED_BIZ_HEADER);
    if (raw == null) return null;
    const requested = raw.trim();
    if (UUID.test(requested) && requested.toLowerCase() === resolvedBizId.toLowerCase()) return null;
    return createErrorResponse('business_mismatch', serverCommonRu['server.common.businessMismatch'], undefined, 409);
}
