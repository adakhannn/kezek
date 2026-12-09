'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { TelegramAccountSwitchHelp } from '@/components/auth/TelegramAccountSwitchHelp';
import { clearTelegramAuthFragment } from '@/lib/clearTelegramAuthFragment';
import {logError} from '@/lib/log';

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

interface TelegramLinkWidgetProps {
    onSuccess?: () => void;
    onError?: (error: string) => void;
    size?: 'large' | 'medium' | 'small';
}

type TelegramCallback = (user: TelegramUser) => void | Promise<void>;

/**
 * Компонент для связывания Telegram аккаунта с текущим пользователем
 * Использует Telegram Login Widget, но вызывает /api/auth/telegram/link вместо /api/auth/telegram/login
 */
export function TelegramLinkWidget({
    onSuccess,
    onError,
    size = 'medium',
}: TelegramLinkWidgetProps) {
    const router = useRouter();
    const { t } = useLanguage();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [loading, setLoading] = useState(false);
    const [widgetReloadKey, setWidgetReloadKey] = useState(0);
    
    // Храним последние версии callback'ов и переводчика в ref, чтобы не перезапускать useEffect
    const onSuccessRef = useRef(onSuccess);
    const onErrorRef = useRef(onError);
    const tRef = useRef(t);
    
    useEffect(() => {
        onSuccessRef.current = onSuccess;
        onErrorRef.current = onError;
        tRef.current = t;
    }, [onSuccess, onError, t]);

    useEffect(() => {
        if (!containerRef.current) return;

        // Уникальное имя callback'а для этого маунта
        const callbackName = `onTelegramLink_${Math.random().toString(36).slice(2)}`;

        // Чистим контейнер перед инициализацией
        containerRef.current.innerHTML = '';

        // Регистрируем callback в window
        const w = window as typeof window & Record<string, TelegramCallback>;
        w[callbackName] = async (user: TelegramUser) => {
            const t = tRef.current;
            clearTelegramAuthFragment();
            setLoading(true);
            try {
                // Отправляем данные Telegram на API для связывания
                const resp = await fetch('/api/auth/telegram/link', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(user),
                });

                const data = await resp.json();

                if (!resp.ok || data?.ok !== true) {
                    const message = typeof data?.message === 'string'
                        ? data.message
                        : t('cabinet.telegramWidget.linkError', 'Ошибка привязки Telegram');
                    // Expected API rejections belong in the profile notice, not the dev error overlay.
                    if (resp.status >= 400 && resp.status < 500 && data?.ok === false
                        && ['auth', 'forbidden', 'validation', 'conflict', 'rate_limit'].includes(data.error)) {
                        onErrorRef.current?.(message);
                        return;
                    }
                    throw new Error(message);
                }

                // Обновляем страницу, чтобы показать обновленный профиль
                router.refresh();
                await new Promise((resolve) => setTimeout(resolve, 100));

                onSuccessRef.current?.();
            } catch (e) {
                const msg = e instanceof Error ? e.message : t('cabinet.telegramWidget.unknownError', 'Неизвестная ошибка');
                logError('TelegramLinkWidget', 'Error linking Telegram', e);
                onErrorRef.current?.(msg);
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
        script.setAttribute('data-request-access', 'write');
        script.async = true;

        const container = containerRef.current;
        container.appendChild(script);

        return () => {
            container.innerHTML = '';
            delete w[callbackName];
        };
    }, [size, router, widgetReloadKey]); // Убрали onSuccess и onError из зависимостей

    return (
        <div className="relative min-w-[240px]">
            {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-[color:color-mix(in_srgb,var(--surface-card)_80%,transparent)] rounded-[var(--radius-card)] z-10">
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
                        <span>{t('cabinet.telegramWidget.linking', 'Привязка...')}</span>
                    </div>
                </div>
            )}
            <div ref={containerRef} className="flex min-h-10 justify-center" />
            <TelegramAccountSwitchHelp
                context="link"
                onRefresh={() => setWidgetReloadKey((current) => current + 1)}
            />
        </div>
    );
}

