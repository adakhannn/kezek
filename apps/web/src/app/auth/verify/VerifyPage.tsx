// apps/web/src/app/auth/verify/page.tsx
'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { useState, useCallback, useEffect } from 'react';

import { AuthShell } from '../_components/AuthShell';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import { sanitizeAuthReturnPath } from '@/lib/authReturnUrl';
import { toSafeAuthMessage } from '@/lib/authUserMessages';
import {logWarn} from '@/lib/log';
import { normalizePhoneToE164 } from '@/lib/senders/sms';
import { supabase } from '@/lib/supabaseClient';

type Mode = 'phone' | 'email';

export default function VerifyPage() {
    const sp = useSearchParams();
    const router = useRouter();
    const { t } = useLanguage();

    const mode: Mode = (sp.get('mode') as Mode) || 'phone';
    const phone = sp.get('phone') || '';
    const email = sp.get('email') || '';
    const redirect = sanitizeAuthReturnPath(sp.get('redirect'));
    const isSignUp = redirect.includes('post-signup');

    const [code, setCode] = useState('');
    const [verifying, setVerifying] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [resending, setResending] = useState(false);
    const [resendCooldown, setResendCooldown] = useState(0);
    const [editingContact, setEditingContact] = useState(false);
    const [newContact, setNewContact] = useState(mode === 'phone' ? phone : email);

    const fetchIsSuper = useCallback(async (): Promise<boolean> => {
        const { data, error } = await supabase.rpc('is_super_admin');
        if (error) {
            logWarn('Verify', 'is_super_admin error', { error: error.message });
            return false;
        }
        return !!data;
    }, []);

    const fetchOwnsBusiness = useCallback(async (userId?: string): Promise<boolean> => {
        if (!userId) return false;
        const { count, error } = await supabase
            .from('businesses')
            .select('id', { count: 'exact', head: true })
            .eq('owner_id', userId);
        if (error) {
            logWarn('Verify', 'owner check error', { userId, error: error.message });
            return false;
        }
        return (count ?? 0) > 0;
    }, []);

    const decideAndGo = useCallback(
        async (fallback: string) => {
            const { data } = await supabase.auth.getUser();
            const uid = data.user?.id;

            if (await fetchIsSuper()) {
                router.replace('/admin');
                return;
            }
            if (await fetchOwnsBusiness(uid)) {
                router.replace('/dashboard');
                return;
            }
            router.replace(fallback || '/');
        },
        [fetchIsSuper, fetchOwnsBusiness, router]
    );

    // Таймер для повторной отправки
    useEffect(() => {
        if (resendCooldown > 0) {
            const timer = setTimeout(() => setResendCooldown(resendCooldown - 1), 1000);
            return () => clearTimeout(timer);
        }
    }, [resendCooldown]);

    async function resendCode() {
        setResending(true);
        setError(null);
        try {
            if (mode === 'phone') {
                const phoneToUse = editingContact ? normalizePhoneToE164(newContact.trim()) : phone;
                if (!phoneToUse) {
                    setError(t('phoneField.invalid'));
                    return;
                }
                const { error } = await supabase.auth.signInWithOtp({
                    phone: phoneToUse,
                    options: {
                        channel: 'sms',
                        shouldCreateUser: isSignUp,
                    },
                });
                if (error) throw error;
                if (editingContact) {
                    setEditingContact(false);
                    router.replace(`/auth/verify?mode=phone&phone=${encodeURIComponent(phoneToUse)}&redirect=${encodeURIComponent(redirect)}`);
                    setResendCooldown(60);
                    return;
                }
            } else {
                const emailToUse = editingContact ? newContact.trim() : email;
                if (!emailToUse || !emailToUse.includes('@')) {
                    throw new Error('Некорректный e-mail');
                }
                const { error } = await supabase.auth.signInWithOtp({
                    email: emailToUse,
                    options: {
                        shouldCreateUser: isSignUp,
                        emailRedirectTo: `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/callback?next=${encodeURIComponent(redirect)}`,
                    },
                });
                if (error) throw error;
                if (editingContact) {
                    setEditingContact(false);
                    router.replace(`/auth/verify?mode=email&email=${encodeURIComponent(emailToUse)}&redirect=${encodeURIComponent(redirect)}`);
                    setResendCooldown(60);
                    return;
                }
            }
            setResendCooldown(60); // 60 секунд до следующей отправки
        } catch (err) {
            setError(toSafeAuthMessage(err, t));
        } finally {
            setResending(false);
        }
    }

    function handleChangeContact() {
        if (editingContact) {
            // Сохраняем изменения и отправляем код на новый контакт
            resendCode();
        } else {
            setEditingContact(true);
            setError(null);
        }
    }

    function handleCancelEdit() {
        setEditingContact(false);
        setNewContact(mode === 'phone' ? phone : email);
        setError(null);
    }

    async function verify(e: React.FormEvent) {
        e.preventDefault();
        setVerifying(true);
        setError(null);
        try {
            if (mode === 'phone') {
                if (!phone) throw new Error('Не передан номер телефона');
                const { error } = await supabase.auth.verifyOtp({
                    phone,
                    token: code.trim(),
                    type: 'sms',
                });
                if (error) throw error;
            } else {
                if (!email) throw new Error('Не передан e-mail');
                const { error } = await supabase.auth.verifyOtp({
                    email,
                    token: code.trim(),
                    type: 'email',
                });
                if (error) throw error;
            }

            // Обновляем серверные компоненты перед редиректом
            router.refresh();
            // Решаем редирект по ролям/владению бизнесом
            await decideAndGo(redirect);
        } catch (err) {
            setError(toSafeAuthMessage(err, t));
        } finally {
            setVerifying(false);
        }
    }

    const currentContact = mode === 'phone' ? phone : email;
    const [codeSentBefore, codeSentAfter] = t('auth.verify.codeSentTo', 'Мы отправили код на {contact}').split('{contact}');

    return (
        <AuthShell
            testId="auth-verify"
            title={t('auth.verify.title', 'Подтверждение')}
            lead={
                !editingContact ? (
                    <>
                        {codeSentBefore}
                        <b className="font-semibold text-[var(--text-primary)]">{currentContact}</b>
                        {codeSentAfter}
                    </>
                ) : mode === 'phone' ? (
                    t('auth.verify.newPhone', 'Введите новый номер телефона')
                ) : (
                    t('auth.verify.newEmail', 'Введите новый e-mail')
                )
            }
        >
            {editingContact && (
                <div className="space-y-3">
                    {mode === 'phone' ? (
                        <PhoneField
                            label={t('auth.phone.label', 'Номер телефона')}
                            value={newContact}
                            onChange={setNewContact}
                            required
                        />
                    ) : (
                        <Input
                            type="email"
                            autoComplete="email"
                            placeholder="you@example.com"
                            aria-label={t('auth.verify.newEmail', 'Введите новый e-mail')}
                            value={newContact}
                            onChange={(e) => setNewContact(e.target.value)}
                            required
                        />
                    )}
                    {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" onClick={handleCancelEdit} className="flex-1">
                            {t('common.cancel', 'Отмена')}
                        </Button>
                        <Button
                            type="button"
                            onClick={handleChangeContact}
                            disabled={resending || !newContact.trim()}
                            isLoading={resending}
                            className="flex-1"
                        >
                            {t('auth.verify.sendCode', 'Отправить код')}
                        </Button>
                    </div>
                </div>
            )}

            {!editingContact && (
                <form onSubmit={verify} className="space-y-3">
                    <Input
                        placeholder="000000"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        aria-label={t('auth.verifyOtp.codeLabel', 'Код подтверждения')}
                        required
                        className="kz-tabular text-center text-2xl tracking-widest"
                        maxLength={6}
                    />
                    {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                    <Button type="submit" size="lg" disabled={verifying || !code.trim()} isLoading={verifying} className="w-full">
                        {t('auth.verify.submit', 'Подтвердить')}
                    </Button>
                </form>
            )}

            {!editingContact && (
                <div className="space-y-1 border-t border-[var(--border-subtle)] pt-3">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={resendCode}
                        disabled={resending || resendCooldown > 0}
                        isLoading={resending}
                        className="w-full"
                    >
                        {resendCooldown > 0
                            ? t('auth.verify.resendIn', 'Повторно отправить код ({seconds}с)').replace('{seconds}', String(resendCooldown))
                            : t('auth.verify.resend', 'Повторно отправить код')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={handleChangeContact} className="w-full">
                        {mode === 'phone'
                            ? t('auth.verify.changePhone', 'Изменить номер')
                            : t('auth.verify.changeEmail', 'Изменить e-mail')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => router.push('/auth/sign-in')} className="w-full">
                        {t('auth.verify.back', '← Назад')}
                    </Button>
                </div>
            )}
        </AuthShell>
    );
}
