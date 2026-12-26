import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';

import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { getLocalAuthPublicOrigin } from '@/lib/localAuthPublicOrigin';
import { logError } from '@/lib/log';
import { routeRateLimit, withRateLimit } from '@/lib/rateLimit';
import { withLocalizedMessages } from '@/lib/serverMessages';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { createAccountForNewTelegram } from '@/lib/telegramLoginService';
import { createWebLogin, readWebLogin, transitionWebLogin, WEB_LOGIN_TOKEN, webLoginSecret } from '@/lib/telegramWebLoginService';

export const WEB_LOGIN_COOKIE = '__Host-kezek-telegram-login';
const reply = (data: object, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
const fail = (message: string, status = 400) => reply({ ok: false, message }, status);

// Every answer, the checks before the rate limit included, in the language of the request (FE-10).
export const runTelegramWebLoginHttp = withLocalizedMessages(async function runTelegramWebLoginHttp(req: NextRequest): Promise<Response> {
    if (process.env.NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED !== 'true') return fail('Вход через бота ещё не включён.', 503);
    const origin = getLocalAuthPublicOrigin(req.url);
    if (!origin.startsWith('https://') || req.headers.get('origin') !== origin) return fail('Недопустимый источник запроса.', 403);
    const body = await req.json().catch(() => null);
    if (!body || !['create', 'status', 'cancel', 'finish'].includes(body.action)) return fail('Некорректный запрос.');
    const browser = req.cookies.get(WEB_LOGIN_COOKIE)?.value;
    if (body.action !== 'create' && (!WEB_LOGIN_TOKEN.test(body.token || '') || !browser || !WEB_LOGIN_TOKEN.test(browser))) return fail('Начните вход заново в этом браузере.', 401);
    // Several people sign in at once behind the Wi-Fi of a salon: a new attempt is counted per address, like the other ways in, the rest per browser. The page
    // asks «status» by itself every few seconds, so that is counted in memory.
    const limit = routeRateLimit(`telegram-web-login/${body.action}`, body.action === 'create'
        ? { maxRequests: 20, windowMs: 15 * 60_000 }
        : { maxRequests: body.action === 'status' ? 40 : 10, windowMs: 60_000, credential: browser, inMemory: body.action === 'status' });
    return withRateLimit(req, limit, async () => {
        try {
            if (body.action === 'create' || body.action === 'finish') {
                const auth = await createSupabaseServerClient();
                const { data: { user } } = await auth.auth.getUser();
                if (user) return fail('Вы уже вошли в Kelchi. Для смены аккаунта сначала выйдите.', 409);
            }
            if (body.action === 'create') {
                const bot = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.replace(/^@/, '') || '';
                if (!/^[A-Za-z0-9_]+$/.test(bot) || !process.env.TELEGRAM_WEBHOOK_SECRET?.trim()) {
                    logError('TelegramWebLogin', 'Bot login is enabled but the bot is not configured');
                    return fail('Вход через бота не настроен.', 503);
                }
                const secret = webLoginSecret();
                const attempt = await createWebLogin(secret, bot);
                const response = reply({ ok: true, data: attempt });
                response.cookies.set(WEB_LOGIN_COOKIE, secret, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 300 });
                return response;
            }
            if (body.action === 'status') {
                const data = await readWebLogin(body.token, browser!);
                return data ? reply({ ok: true, data }) : fail('Этот запрос недоступен в данном браузере. Начните заново.', 404);
            }
            if (body.action === 'finish' && (!Number.isSafeInteger(body.telegramId) || body.telegramId <= 0)) return fail('Сначала подтвердите аккаунт.');
            let result = await transitionWebLogin(body.token, body.action, browser, body.telegramId);
            if (result.error === 'not_linked' && body.action === 'finish') {
                // A Telegram new to Kelchi gets an account, as with the legacy widget. Only for the account the bot
                // approved in this browser; the attempt is still open, the second transition consumes it.
                const attempt = await readWebLogin(body.token, browser!);
                if (attempt?.status === 'approved' && Number(attempt.account?.id) === body.telegramId
                    && await createAccountForNewTelegram(getServiceClient(), body.telegramId, attempt.account?.name ?? null)) {
                    result = await transitionWebLogin(body.token, body.action, browser, body.telegramId);
                }
            }
            if (result.error) return fail(result.error === 'not_linked'
                ? 'Этот Telegram ещё не подключён к профилю Kelchi. Войдите другим способом и подключите Telegram в личном кабинете.'
                : 'Запрос истёк, отменён или уже использован. Начните вход заново.', 409);
            if (body.action === 'cancel') return reply({ ok: true, data: { status: 'cancelled' } });
            if (!result.user_id) return fail('Не удалось определить профиль.', 409);
            // The database has atomically consumed this attempt. A failure below
            // requires a fresh attempt: never replay a session or reset passwords.
            const admin = getServiceClient();
            const { data: target, error: targetError } = await admin.auth.admin.getUserById(result.user_id);
            if (targetError || !target.user?.email) return fail('Вход недоступен для этого профиля. Войдите другим способом.', 409);
            const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: target.user.email });
            if (linkError || link.user?.id !== result.user_id || !link.properties?.hashed_token) throw new Error('Session preparation failed');
            const pendingCookies: { name: string; value: string; options: CookieOptions }[] = [];
            const session = createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
                cookies: { getAll: () => req.cookies.getAll(), setAll: (cookies: typeof pendingCookies) => { pendingCookies.push(...cookies); } },
            });
            // generateLink returns a token, it does not send an email.
            const { data: verified, error: verifyError } = await session.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
            if (verifyError || !verified.session || verified.user?.id !== result.user_id) throw new Error('Session verification failed');
            const response = reply({ ok: true, data: { status: 'signed_in' } });
            for (const cookie of pendingCookies) response.cookies.set(cookie.name, cookie.value, cookie.options);
            response.cookies.set(WEB_LOGIN_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 0 });
            return response;
        } catch (error) {
            logError('TelegramWebLogin', 'Web login step failed', { action: body.action, error });
            return fail('Не удалось завершить вход. Создайте новый запрос или войдите другим способом.', 503);
        }
    }, "/api/auth/telegram/web-login");
});
