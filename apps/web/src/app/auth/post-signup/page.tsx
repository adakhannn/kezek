'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { AuthShell } from '../_components/AuthShell';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {logDebug, logError, logWarn} from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

export default function PostSignup() {
    const router = useRouter();
    const { t } = useLanguage();
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [fullName, setFullName] = useState('');

    useEffect(() => {
        let mounted = true;
        
        (async () => {
            setLoading(true);
            
            try {
                // Проверяем, авторизован ли пользователь
                const { data: { user }, error: userError } = await supabase.auth.getUser();
                
                if (userError || !user) {
                    logWarn('PostSignup', 'User not authenticated', userError);
                    if (mounted) {
                        router.replace('/auth/sign-in');
                    }
                    return;
                }

                // Загружаем текущий профиль
                const { data: profile, error: profileError } = await supabase
                    .from('profiles')
                    .select('full_name, phone')
                    .eq('id', user.id)
                    .maybeSingle();

                if (profileError) {
                    logError('PostSignup', 'Error loading profile', profileError);
                }

                if (!mounted) return;

                // Заполняем поля из localStorage или профиля
                const storedName = localStorage.getItem('signup_full_name');
                
                setFullName(profile?.full_name || storedName || user.user_metadata?.full_name || '');

                // Если имя уже есть в профиле, можно сразу завершить (телефон не обязателен)
                if (profile?.full_name?.trim()) {
                    localStorage.removeItem('signup_full_name');
                    localStorage.removeItem('signup_phone');
                    // Небольшая задержка для обновления данных
                    setTimeout(() => {
                        if (mounted) {
                            router.replace('/');
                        }
                    }, 500);
                }
            } catch (error) {
                logError('PostSignup', 'Error in useEffect', error);
            } finally {
                if (mounted) {
                    setLoading(false);
                }
            }
        })();
        
        return () => {
            mounted = false;
        };
    }, [router]);

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        
        // Проверяем, что имя заполнено
        if (!fullName.trim()) {
            setError(t('auth.postSignup.error.nameRequired', 'Пожалуйста, введите ваше имя'));
            return;
        }
        
        setSaving(true);
        setMessage(null);
        setError(null);

        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                throw new Error(t('auth.postSignup.error.notSignedIn', 'Не авторизован'));
            }

            logDebug('PostSignup', 'Saving profile', { fullName: fullName.trim() });

            // Обновляем профиль
            const res = await fetch('/api/profile/update', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    full_name: fullName.trim() || null,
                    // phone больше не требуется, но оставляем для совместимости
                }),
            });

            logDebug('PostSignup', 'Response status', { status: res.status });

            if (!res.ok) {
                const errorData = await res.json().catch(() => ({ message: t('auth.postSignup.error.save', 'Ошибка при сохранении') }));
                throw new Error(errorData.message || errorData.error || t('auth.postSignup.error.save', 'Ошибка при сохранении'));
            }

            const data = await res.json();
            logDebug('PostSignup', 'Response data', data);
            
            if (!data.ok) {
                throw new Error(data.message || data.error || t('auth.postSignup.error.save', 'Ошибка при сохранении'));
            }

            // Очищаем localStorage
            localStorage.removeItem('signup_full_name');
            localStorage.removeItem('signup_phone');

            setMessage(t('auth.postSignup.saved', 'Профиль сохранён'));
            
            // Обновляем страницу, чтобы middleware увидел новое имя, затем редиректим
            router.refresh();
            
            // Небольшая задержка для обновления данных на сервере
            setTimeout(() => {
                // Используем window.location для гарантированного редиректа
                window.location.href = '/';
            }, 500);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            logError('PostSignup', 'Error saving profile', e);
            setError(msg);
            setSaving(false); // Убеждаемся, что состояние сбрасывается при ошибке
        } finally {
            // Дополнительная проверка - сбрасываем состояние через таймаут на случай, если что-то пошло не так
            setTimeout(() => {
                setSaving(false);
            }, 10000); // Максимум 10 секунд
        }
    }

    if (loading) {
        return (
            <div className="flex min-h-[50vh] items-center justify-center gap-3 px-4 text-sm text-[var(--text-secondary)]" role="status">
                <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-fill)] motion-reduce:animate-none" />
                {t('common.loading', 'Загрузка...')}
            </div>
        );
    }

    return (
        <AuthShell
            testId="auth-post-signup"
            title={t('auth.postSignup.title', 'Завершение регистрации')}
            lead={t('auth.postSignup.subtitle', 'Укажите ваше имя для завершения регистрации')}
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                <Input
                    type="text"
                    required
                    autoComplete="name"
                    label={t('auth.postSignup.name.label', 'Имя')}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t('auth.postSignup.name.placeholder', 'Ваше имя')}
                />
                {message ? <AlertBanner variant="success" message={message} compact /> : null}
                {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                <Button type="submit" size="lg" disabled={saving || !fullName.trim()} isLoading={saving} className="w-full">
                    {saving ? t('auth.postSignup.saving', 'Сохранение...') : t('auth.postSignup.submit', 'Завершить регистрацию')}
                </Button>
            </form>
        </AuthShell>
    );
}
