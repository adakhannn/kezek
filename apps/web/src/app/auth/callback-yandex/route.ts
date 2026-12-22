export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runYandexAuthCallbackHttp } from '@/lib/yandexAuthCallbackHttpService';

/**
 * The address registered at Yandex. A server redirect, not a page: the chain of redirects from the tap at
 * Yandex stays unbroken, so the browser may open the app at its end (audit U3), and the one-time code
 * never stands in the history (the page left it there). A refusal at Yandex consumes the state too.
 */
export async function GET(req: Request) {
    return withErrorHandler('YandexAuth', () => runYandexAuthCallbackHttp(req));
}
