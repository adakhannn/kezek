// apps/web/src/app/auth/verify-otp/page.tsx
'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { AuthShell } from '../_components/AuthShell';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

export default function VerifyOtpPage() {
    const router = useRouter();
    const sp = useSearchParams();
    const { t } = useLanguage();
    const phone = useMemo(() => sp.get('phone') ?? '', [sp]);
    const fromWhatsApp = useMemo(() => sp.get('from') === 'whatsapp-setup', [sp]);
    const [token, setToken] = useState('');
    const [loading, setLoading] = useState(false);
    const toast = useToast();

    useEffect(() => {
        if (!phone) {
            location.replace('/auth/sign-in');
        }
    }, [phone]);

    async function verify() {
        if (!token.trim()) {
            toast.showError(t('auth.verifyOtp.codeRequired', 'Введите код из SMS'));
            return;
        }
        setLoading(true);
        try {
            const { error } = await supabase.auth.verifyOtp({
                phone,
                token,
                type: 'sms',
            });
            if (error) throw error;

            router.refresh();

            if (fromWhatsApp) {
                try {
                    const {
                        data: { user },
                    } = await supabase.auth.getUser();
                    if (user) {
                        await fetch('/api/user/update-phone', {
                            method: 'POST',
                            headers: { 'content-type': 'application/json' },
                            credentials: 'include',
                            body: JSON.stringify({ phone }),
                        });
                    }
                } catch (e) {
                    logWarn('VerifyOtp', 'Failed to update phone after OTP verification', e);
                }
            }

            router.push('/');
        } catch (e) {
            toast.showError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }

    const [sentToBefore, sentToAfter] = t('auth.verifyOtp.sentTo', 'Мы отправили SMS на: {phone}').split('{phone}');

    return (
        <>
            <AuthShell
                testId="auth-verify-otp"
                title={t('auth.verifyOtp.title', 'Подтверждение телефона')}
                lead={
                    <>
                        {sentToBefore}
                        <span className="font-semibold text-[var(--text-primary)]">{phone}</span>
                        {sentToAfter}
                    </>
                }
            >
                <div>
                    <label htmlFor="verify-otp-code" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
                        {t('auth.verifyOtp.codeLabel', 'Код подтверждения')}
                    </label>
                    <Input
                        id="verify-otp-code"
                        className="kz-tabular text-center text-2xl tracking-widest"
                        placeholder="000000"
                        value={token}
                        onChange={(e) => setToken(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        autoFocus
                        aria-describedby="verify-otp-hint"
                    />
                    <p id="verify-otp-hint" className="mt-2 text-center text-xs text-[var(--text-secondary)]">
                        {t('auth.verifyOtp.codeHint', 'Введите 6-значный код из SMS')}
                    </p>
                </div>

                <Button
                    size="lg"
                    className="w-full"
                    onClick={verify}
                    disabled={loading || token.length !== 6}
                    isLoading={loading}
                >
                    {loading ? t('auth.verifyOtp.verifying', 'Проверяю...') : t('auth.verifyOtp.submit', 'Подтвердить')}
                </Button>
            </AuthShell>
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </>
    );
}
