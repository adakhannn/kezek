'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

import { AuthShell } from '../_components/AuthShell';
import { useSignInRedirectDecision } from '../sign-in/useSignInRedirectDecision';

import {
  exchangeWhatsAppWebSession,
  startWhatsAppWebAuth,
  verifyWhatsAppWebOtp,
  type VerifyResponseData,
} from './whatsAppWebAuthClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import { createAuthProof } from '@/lib/authPkceClient';
import { sanitizeAuthReturnPath } from '@/lib/authReturnUrl';
import { supabase } from '@/lib/supabaseClient';

type Step = 'phone' | 'otp';

function WhatsAppAuthContent() {
  const router = useRouter();
  const sp = useSearchParams();
  const { t, locale } = useLanguage();
  const redirect = sanitizeAuthReturnPath(sp.get('redirect'));
  const { decideAndGo } = useSignInRedirectDecision({ router });

  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [codeVerifier, setCodeVerifier] = useState<string | null>(null);
  const [maskedDestination, setMaskedDestination] = useState<string | null>(null);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  async function handleSendOtp(e?: React.FormEvent) {
    e?.preventDefault();
    setSending(true);
    setError(null);

    try {
      const proof = await createAuthProof();
      const payload = await startWhatsAppWebAuth(fetch, phone, proof.codeChallenge, t, locale);
      setCodeVerifier(proof.codeVerifier);
      setAttemptId(payload.attemptId);
      setMaskedDestination(payload.maskedDestination ?? null);
      setStep('otp');
      setCountdown(60);
      setOtp('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setVerifying(true);
    setError(null);

    try {
      if (!attemptId || !codeVerifier) {
        throw new Error(t('auth.whatsapp.error.noSession', 'Сессия подтверждения не найдена. Запросите код заново.'));
      }
      if (otp.trim().length !== 6) {
        throw new Error(t('auth.whatsapp.error.codeLength', 'Введите 6-значный код.'));
      }

      const payload: VerifyResponseData = await verifyWhatsAppWebOtp(fetch, {
        attemptId,
        phone,
        code: otp,
      }, t);
      if (payload.status !== 'approved' || !payload.exchangeCode) {
        throw new Error(t('auth.whatsapp.error.notApproved', 'Проверка не завершена. Попробуйте снова.'));
      }
      const exchangeData = await exchangeWhatsAppWebSession(fetch, payload.exchangeCode, codeVerifier, t);
      setCodeVerifier(null);

      const { data: session, error: sessionError } = await supabase.auth.setSession({
        access_token: exchangeData.accessToken,
        refresh_token: exchangeData.refreshToken,
      });
      if (sessionError || !session.user) {
        throw new Error(t('auth.whatsapp.error.session', 'Не удалось установить сессию: {error}').replace('{error}', () => sessionError?.message ?? ''));
      }

      await decideAndGo(redirect, session.user.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  }

  async function handleResendOtp() {
    if (countdown > 0 || sending) return;
    await handleSendOtp();
  }

  return (
    <AuthShell
      testId="auth-whatsapp"
      title={t('auth.whatsapp.title', 'Вход через WhatsApp')}
      lead={
        step === 'phone'
          ? t('auth.whatsapp.phoneHint', 'Введите номер телефона, на него придёт код в WhatsApp.')
          : t('auth.whatsapp.codeHint', 'Введите код, который пришёл вам в WhatsApp.')
      }
      footer={
        <div className="text-center">
          <Button type="button" variant="ghost" onClick={() => router.push('/auth/sign-in')}>
            {t('auth.whatsapp.back', 'Вернуться к другим способам входа')}
          </Button>
        </div>
      }
    >
      {error ? <AlertBanner variant="danger" message={error} compact /> : null}

      {step === 'phone' ? (
        <form onSubmit={handleSendOtp} className="space-y-4">
          <PhoneField
            id="phone"
            required
            forCode
            label={t('auth.phone.label', 'Номер телефона')}
            value={phone}
            onChange={setPhone}
          />
          <Button type="submit" size="lg" disabled={sending} className="w-full">
            {sending ? t('auth.whatsapp.sending', 'Отправка...') : t('auth.whatsapp.sendCode', 'Отправить код')}
          </Button>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} className="space-y-4">
          <div>
            <Input
              id="otp"
              type="text"
              required
              maxLength={6}
              inputMode="numeric"
              autoComplete="one-time-code"
              label={t('auth.whatsapp.codeLabel', 'Код подтверждения')}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              placeholder="000000"
              className="kz-tabular text-center text-2xl tracking-widest"
            />
            <p className="kz-type-caption mt-2 text-[var(--text-secondary)]">
              {t('auth.whatsapp.codeSentTo', 'Код отправлен на {destination}').replace('{destination}', () => maskedDestination || phone)}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              className="-ml-3"
              onClick={() => {
                setStep('phone');
                setOtp('');
                setAttemptId(null);
                setMaskedDestination(null);
              }}
            >
              {t('auth.whatsapp.changePhone', 'Изменить номер')}
            </Button>
            <Button type="button" variant="ghost" className="-mr-3" onClick={handleResendOtp} disabled={countdown > 0 || sending}>
              {countdown > 0
                ? t('auth.whatsapp.resendIn', 'Отправить снова ({seconds}с)').replace('{seconds}', String(countdown))
                : t('auth.whatsapp.resend', 'Отправить код снова')}
            </Button>
          </div>

          <Button type="submit" size="lg" disabled={verifying || otp.length !== 6} className="w-full">
            {verifying ? t('auth.whatsapp.verifying', 'Проверка...') : t('auth.whatsapp.submit', 'Войти')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export default function WhatsAppAuthPage() {
  const { t } = useLanguage();

  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <div className="flex min-h-[50vh] items-center justify-center gap-3 px-4 text-[var(--text-secondary)]" role="status">
            <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-fill)] motion-reduce:animate-none" />
            {t('common.loading', 'Загрузка...')}
          </div>
        }
      >
        <WhatsAppAuthContent />
      </Suspense>
    </ErrorBoundary>
  );
}
