'use client';

// apps/web/src/components/auth/TelegramLoginWidget.tsx

import { useRouter } from 'next/navigation';
import { memo, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { TelegramAccountSwitchHelp } from '@/components/auth/TelegramAccountSwitchHelp';
import { clearTelegramAuthFragment } from '@/lib/clearTelegramAuthFragment';
import {logError} from '@/lib/log';
import type { TelegramAuthData } from '@/lib/telegram/verify';

const TELEGRAM_BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || 'kezek_auth_bot';

type TelegramUser = {
    id: number;
    first_name?: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
    auth_date: number;
    hash: string;
};

interface TelegramLoginWidgetProps {
    redirectTo?: string;
    onSuccess?: () => void;
    onError?: (error: string) => void;
    size?: 'large' | 'medium' | 'small';
    cornerRadius?: number;
    requestAccess?: 'write' | 'read';
}

type TelegramCallback = (user: TelegramUser) => void | Promise<void>;

/**
 * Обёртка над официальным Telegram Login Widget.
 * Документация: https://core.telegram.org/widgets/login
 */
function TelegramLoginWidgetComponent({
    redirectTo = '/',
    onSuccess,
    onError,
    size = 'large',
    cornerRadius,
    requestAccess = 'write',
}: TelegramLoginWidgetProps) {
    const router = useRouter();
    const { t } = useLanguage();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [loading, setLoading] = useState(false);
    const [currentHostname, setCurrentHostname] = useState<string | null>(null);
    const [widgetReloadKey, setWidgetReloadKey] = useState(0);
    // Audit U2: «с другого аккаунта» only after something went wrong; an empty strip collapses when no widget came.
    const [failed, setFailed] = useState(false);
    const [widgetShown, setWidgetShown] = useState<boolean | null>(null);

    useEffect(() => {
        setCurrentHostname(window.location.hostname);
    }, []);
    
    // Храним последние версии callback'ов в ref, чтобы не перезапускать useEffect
    const onSuccessRef = useRef(onSuccess);
    const onErrorRef = useRef(onError);
    const redirectToRef = useRef(redirectTo);
    const tRef = useRef(t);
    
    useEffect(() => {
        onSuccessRef.current = onSuccess;
        onErrorRef.current = onError;
        redirectToRef.current = redirectTo;
        tRef.current = t;
    }, [onSuccess, onError, redirectTo, t]);

    useEffect(() => {
        const isLocalHostname =
            currentHostname === 'localhost' || currentHostname === '127.0.0.1';

        if (!containerRef.current || !currentHostname || isLocalHostname) return;

        // Уникальное имя callback'а для этого маунта
        const callbackName = `onTelegramAuth_${Math.random().toString(36).slice(2)}`;

        // Чистим контейнер перед инициализацией
        containerRef.current.innerHTML = '';

        // Регистрируем callback в window с типом
        const w = window as typeof window & Record<string, TelegramCallback>;
        w[callbackName] = async (user: TelegramUser) => {
            const t = tRef.current;
            clearTelegramAuthFragment();
            setLoading(true);
            try {
                // Отправляем данные Telegram на наш API
                const resp = await fetch('/api/auth/telegram/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(user),
                });

                const data = await resp.json().catch(() => ({}));

                // API-ответы стандартизированы через createSuccessResponse/createErrorResponse:
                // успешный ответ: { ok: true, data: { ...payload }, ...additionalFields }
                // Для этого виджета нам важно корректно вытащить payload:
                type TelegramLoginPayload = TelegramAuthData & {
                    redirect?: string;
                    accessToken?: string;
                    refreshToken?: string;
                };

                const payload: TelegramLoginPayload =
                    data && typeof data === 'object' && 'data' in data && data.data
                        ? (data as { data: TelegramLoginPayload }).data
                        : (data as TelegramLoginPayload);

                if (!data?.ok) {
                    const apiMessage = data?.message || t('auth.telegramWidget.error', 'Ошибка авторизации через Telegram');
                    // The status classifies the failure below in every language; the message is translated.
                    throw Object.assign(new Error(apiMessage), { status: resp.status });
                }

                // Сервер выдаёт короткоживущую сессию проверенного Telegram-пользователя
                // (без смены пароля и без передачи учётных данных).
                if (payload.accessToken && payload.refreshToken) {
                    const { supabase } = await import('@/lib/supabaseClient');
                    const { error: sessionError } = await supabase.auth.setSession({
                        access_token: payload.accessToken,
                        refresh_token: payload.refreshToken,
                    });

                    if (sessionError) {
                        throw new Error(sessionError.message);
                    }

                    // Обновляем серверные компоненты и даём кукам установиться
                    router.refresh();
                    await new Promise((resolve) => setTimeout(resolve, 100));
                } else {
                    throw new Error(t('auth.telegramWidget.sessionError', 'Не удалось подготовить сессию'));
                }

                onSuccessRef.current?.();

                const redirectTo = redirectToRef.current;
                // Для mobile callback всегда приоритизируем redirect из URL страницы входа.
                const forceRedirectTo = typeof redirectTo === 'string' && redirectTo.startsWith('/auth/callback-mobile');
                const targetUrl = forceRedirectTo ? redirectTo : (payload.redirect || redirectTo);

                // Для корректного обновления серверного хедера после входа
                // выполняем полноценную навигацию браузера, чтобы куки и
                // серверные компоненты гарантированно были в актуальном состоянии.
                if (typeof window !== 'undefined') {
                    window.location.assign(targetUrl);
                } else {
                    router.push(targetUrl);
                }
            } catch (e) {
                const msg = e instanceof Error ? e.message : t('auth.telegramWidget.unknownError', 'Неизвестная ошибка');
                // Ожидаемые сообщения не логируем в консоль как ошибку — пользователь видит их на экране
                const status = (e as { status?: unknown } | null)?.status;
                const isExpectedUnavailable = status === 503 || /временно недоступен|обратитесь к администратору/i.test(msg);
                const isRateLimit = status === 429 || /лимит запросов|rate limit/i.test(msg);
                if (!isExpectedUnavailable && !isRateLimit) logError('TelegramLoginWidget', 'Error during login', e);
                // «Bot domain invalid» на проде: домен не добавлен в @BotFather → /setdomain
                const displayMessage = /bot domain invalid|domain invalid/i.test(msg)
                    ? t('auth.telegramWidget.domainInvalid', 'Домен сайта не привязан к боту Telegram. Администратору нужно в @BotFather выполнить /setdomain и указать домен этого сайта.')
                    : msg;
                setFailed(true);
                onErrorRef.current?.(displayMessage);
            } finally {
                setLoading(false);
            }
        };

        // Вставляем официальный скрипт Telegram
        const script = document.createElement('script');
        script.src = 'https://telegram.org/js/telegram-widget.js?22';
        script.setAttribute('data-telegram-login', TELEGRAM_BOT_USERNAME);
        script.setAttribute('data-size', size);
        script.setAttribute('data-onauth', `${callbackName}(user)`);
        script.setAttribute('data-request-access', requestAccess);
        if (cornerRadius !== undefined) {
            script.setAttribute('data-radius', String(cornerRadius));
        }
        script.async = true;
        
        script.onerror = () => {
            const t = tRef.current;
            logError('TelegramLoginWidget', 'Failed to load Telegram widget script');
            setFailed(true);
            setWidgetShown(false);
            onErrorRef.current?.(t('auth.telegramWidget.scriptError', 'Не удалось загрузить виджет Telegram. Проверьте подключение к интернету.'));
        };

        const container = containerRef.current;
        container.appendChild(script);
        setWidgetShown(null);
        // The script puts Telegram's iframe into the container; none after 6 s means it cannot load here.
        const widgetCheck = window.setTimeout(() => setWidgetShown(Boolean(container.querySelector('iframe'))), 6000);

        return () => {
            window.clearTimeout(widgetCheck);
            container.innerHTML = '';
            delete w[callbackName];
        };
    }, [size, cornerRadius, requestAccess, router, currentHostname, widgetReloadKey]); // Убрали onSuccess, onError, redirectTo из зависимостей

    const isLocalhost =
        currentHostname === 'localhost' || currentHostname === '127.0.0.1';

    return (
        <div className="relative w-full">
            {isLocalhost && (
                <p className="mb-2 text-center text-xs text-[var(--text-secondary)]">
                    {t('auth.telegramWidget.localhostHint', 'Telegram не поддерживает {localhost} в @BotFather. Чтобы тестировать вход локально: запустите туннель (ngrok, localhost.run), откройте сайт по выданному URL и добавьте этот домен в @BotFather → {setdomain}. Или проверяйте вход на проде.')
                        .split(/\{(localhost|setdomain)\}/)
                        .map((part, index) => index % 2 === 1
                            ? <code key={index} className="bg-black/5 dark:bg-white/10 px-1 rounded">{part === 'setdomain' ? '/setdomain' : part}</code>
                            : part)}
                </p>
            )}
            {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-[color:color-mix(in_srgb,var(--surface-card)_85%,transparent)] rounded-[var(--radius-control)] z-10">
                    <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                        <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                            <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                            />
                            <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                            />
                        </svg>
                        <span>{t('auth.telegramWidget.authorizing', 'Авторизация...')}</span>
                    </div>
                </div>
            )}
            <div
                ref={containerRef}
                className={widgetShown === false ? 'hidden' : 'flex justify-center min-h-[40px] w-full'}
                style={widgetShown === false ? undefined : { minHeight: size === 'large' ? '48px' : size === 'medium' ? '40px' : '32px' }}
                data-testid="telegram-widget"
            />
            {!isLocalhost && failed ? (
                <TelegramAccountSwitchHelp
                    context="login"
                    onRefresh={() => setWidgetReloadKey((current) => current + 1)}
                />
            ) : null}
        </div>
    );
}

// Мемоизируем компонент, чтобы он не пересоздавался при изменении родительского состояния
export const TelegramLoginWidget = memo(TelegramLoginWidgetComponent);


