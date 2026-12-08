'use client';

import { useLanguage } from './i18n/LanguageProvider';

import {logError} from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

export function SignOutButton({ className, onAction, role }: { className?: string; onAction?: () => void; role?: string }) {
    const { t } = useLanguage();
    const handleSignOut = async () => {
        onAction?.();
        
        // Выполняем выход (не ждем завершения)
        supabase.auth.signOut().catch((err) => logError('SignOutButton', 'Error signing out', err));
        
        // Очищаем данные сессии
        try {
            const keysToRemove: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && (key.startsWith('sb-') || key.includes('supabase') || key.includes('auth'))) {
                    keysToRemove.push(key);
                }
            }
            keysToRemove.forEach(key => localStorage.removeItem(key));
        } catch {
            // Игнорируем ошибки
        }

        try {
            sessionStorage.clear();
        } catch {
            // Игнорируем ошибки
        }

        // Редирект на страницу выхода, которая обработает все правильно
        window.location.href = '/auth/sign-out';
    };

    return (
        <button
            type="button"
            role={role}
            className={className ?? 'flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-control)] px-3 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:px-4'}
            onClick={handleSignOut}
            // Below sm the label is hidden and only the icon shows: the button still needs a name (H6).
            aria-label={t('header.signOut', 'Выйти')}
        >
            <svg className="w-4 h-4" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            <span className={role || className ? undefined : 'hidden sm:inline'}>{t('header.signOut', 'Выйти')}</span>
        </button>
    );
}
