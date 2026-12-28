/**
 * Sentry — инициализация в браузере. Next.js загружает этот файл сам, в том числе под Turbopack
 * (прежний sentry.client.config.ts подключался только webpack-плагином и под Turbopack не работал).
 * ARCH-04: только ошибки, без трассировки и Session Replay; события очищаются (sentryMonitoring.ts),
 * залогированные ошибки и ErrorBoundary уходят через репортёр логгера.
 */
// By name, never `import * as Sentry`: an object with the whole SDK keeps Session Replay in the script of every page.
import { addBreadcrumb, captureException, captureMessage, flush, getIsolationScope, init, isInitialized, withScope } from '@sentry/nextjs';

import { setMonitoringReporter } from './lib/monitoring';
import { navigationStarted } from './lib/openingPage';
import { createSentryReporter, safeBeforeSend, scrubBreadcrumb } from './lib/sentryMonitoring';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
    init({
        dsn,
        enabled: process.env.NODE_ENV === 'production',
        sendDefaultPii: false,
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        ignoreErrors: [
            /AbortError/,
            /^(TypeError: )?(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/,
        ],
        beforeSend: (event) => safeBeforeSend(event, { dropConsole: false }),
        beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb, { dropConsole: false }),
    });
    setMonitoringReporter(createSentryReporter(
        { addBreadcrumb, captureException, captureMessage, flush, getIsolationScope, isInitialized, withScope },
        { server: false },
    ));
}

/** The router calls it at the start of every navigation, by a link and by code: the line at the top (OpeningLine). */
export const onRouterTransitionStart = navigationStarted;
