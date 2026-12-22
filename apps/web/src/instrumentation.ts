/**
 * Next.js Instrumentation: регистрация Sentry для сервера и edge.
 * Клиентская инициализация — в instrumentation-client.ts (Next.js загружает его сам, также под Turbopack).
 */
import * as Sentry from '@sentry/nextjs';

export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs') {
        await import('./sentry.server.config');
    }
    if (process.env.NEXT_RUNTIME === 'edge') {
        await import('./sentry.edge.config');
    }
}

/**
 * Errors of pages and routes that nobody caught. A person without a business who opened the cabinet is not one: the
 * layout answers with «Нет доступа», while the page under it still throws the same refusal.
 */
export const onRequestError: typeof Sentry.captureRequestError = (error, request, context) => {
    const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
    if (name === 'BizAccessError' && (code === 'NO_BIZ_ACCESS' || code === 'NOT_AUTHENTICATED')) return;
    Sentry.captureRequestError(error, request, context);
};
