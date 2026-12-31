'use client';

import { isPhoneIncomplete } from '@shared-client/phoneInput';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';

import { AccountDeletionPanel } from './AccountDeletionPanel';
import { ConnectionUnlinkConfirmation } from './ConnectionUnlinkConfirmation';
import { ProfileNotice } from './ProfileNotice';
import { TelegramBotLink } from './TelegramBotLink';
import { TelegramLinkWidget } from './TelegramLinkWidget';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { PhoneField } from '@/components/ui/PhoneField';
import { Skeleton } from '@/components/ui/Skeleton';
import { embeddingApp } from '@/lib/inAppBrowser';
import { LOCALE_HEADER } from '@/lib/localeHeader';
import { logError } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

type Profile = {
    full_name: string | null;
    phone: string | null;
    whatsapp_phone: string | null;
    notify_email: boolean;
    notify_whatsapp: boolean;
    whatsapp_verified: boolean;
    notify_telegram: boolean;
    telegram_connected: boolean;
    telegram_username: string | null;
};

type LoginConnections = {
    google: boolean;
    yandex: boolean;
    /** Sign in with Apple: shown read-only, it is managed in the Apple ID settings. */
    apple: boolean;
};

type NotificationEmail = {
    email: string;
    verified: boolean;
    enabled: boolean;
    sources: string[];
};

type SocialProvider = 'google' | 'yandex' | 'telegram' | 'whatsapp';

const TelegramProfileConnection = process.env.NEXT_PUBLIC_TELEGRAM_BOT_LINK_ENABLED === 'true'
    ? TelegramBotLink : TelegramLinkWidget;

export default function ProfileForm() {
    const router = useRouter();
    const { t, locale } = useLanguage();
    // The server/first client render must not advertise an empty, unlinked identity.
    const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [profile, setProfile] = useState<Profile>({
        full_name: null,
        phone: null,
        whatsapp_phone: null,
        notify_email: true,
        notify_whatsapp: true,
        whatsapp_verified: false,
        notify_telegram: true,
        telegram_connected: false,
        telegram_username: null,
    });
    const [initialProfile, setInitialProfile] = useState<Profile>({
        full_name: null,
        phone: null,
        whatsapp_phone: null,
        notify_email: true,
        notify_whatsapp: true,
        whatsapp_verified: false,
        notify_telegram: true,
        telegram_connected: false,
        telegram_username: null,
    });
    const [otpCode, setOtpCode] = useState('');
    const [otpSending, setOtpSending] = useState(false);
    const [otpVerifying, setOtpVerifying] = useState(false);
    const [showOtpInput, setShowOtpInput] = useState(false);
    const [whatsAppPhone, setWhatsAppPhone] = useState('');
    const [initialWhatsAppPhone, setInitialWhatsAppPhone] = useState('');
    const [loginConnections, setLoginConnections] = useState<LoginConnections>({
        google: false,
        yandex: false,
        apple: false,
    });
    const [linkingProvider, setLinkingProvider] = useState<'google' | 'yandex' | null>(null);
    const [unlinkingProvider, setUnlinkingProvider] = useState<SocialProvider | null>(null);
    const [pendingUnlink, setPendingUnlink] = useState<{ provider: SocialProvider; label: string } | null>(null);
    const unlinkBusyRef = useRef(false);
    const [notificationEmails, setNotificationEmails] = useState<NotificationEmail[]>([]);
    const [initialNotificationEmails, setInitialNotificationEmails] = useState<NotificationEmail[]>([]);
    const [notificationEmailsLoaded, setNotificationEmailsLoaded] = useState(false);
    const initialProfileLoadStarted = useRef(false);

    useEffect(() => {
        // Locale changes translate the current draft, not replace it with stored data.
        // Explicit identity changes still call loadProfile below.
        if (!initialProfileLoadStarted.current) {
            initialProfileLoadStarted.current = true;
            loadProfile();
        }
        const params = new URLSearchParams(window.location.search);
        const linked = params.get('linked');
        const linkError = params.get('error');
        if (linked) {
            setMessage(t('cabinet.profile.connections.linked', 'Способ входа успешно подключён'));
            window.history.replaceState(null, '', window.location.pathname);
        } else if (linkError) {
            const safeMessage = linkError === 'yandex_identity_already_linked'
                ? t('cabinet.profile.connections.yandexAlreadyLinked', 'Этот Яндекс-аккаунт уже подключён к другому пользователю.')
                : t('cabinet.profile.connections.linkError', 'Не удалось подключить способ входа. Попробуйте ещё раз.');
            setError(safeMessage);
            window.history.replaceState(null, '', window.location.pathname);
        }
    }, [t]);

    useEffect(() => {
        if (!message) return;
        const timeoutId = window.setTimeout(() => setMessage(null), 3500);
        return () => window.clearTimeout(timeoutId);
    }, [message]);

    // A link to a section (#telegram-connection) comes before the section does: it is drawn only once the profile has been read.
    useEffect(() => {
        const section = loadStatus === 'ready' ? window.location.hash.slice(1) : '';
        if (section) document.getElementById(section)?.scrollIntoView?.({ block: 'start' });
    }, [loadStatus]);

    const normalizedPhone = (profile.phone ?? '').trim();
    const phoneValidationError =
        // A number saved before the rule does not stop the rest of the profile from being saved.
        normalizedPhone !== (initialProfile.phone ?? '').trim() && isPhoneIncomplete(normalizedPhone)
            ? t('cabinet.profile.phone.invalid', 'Укажите корректный номер телефона')
            : null;
    const normalizedWhatsAppPhone = whatsAppPhone.trim();
    const whatsAppPhoneValidationError =
        isPhoneIncomplete(normalizedWhatsAppPhone)
            ? t('cabinet.profile.whatsapp.phone.invalid', 'Укажите корректный номер WhatsApp')
            : null;
    const whatsAppPhoneChanged = normalizedWhatsAppPhone !== initialWhatsAppPhone;
    const telegramNotificationIdentity = profile.telegram_username
        ? `@${profile.telegram_username.replace(/^@/, '')}`
        : profile.full_name;

    const isDirty = useMemo(() => {
        return JSON.stringify(profile) !== JSON.stringify(initialProfile)
            || JSON.stringify(notificationEmails) !== JSON.stringify(initialNotificationEmails);
    }, [initialNotificationEmails, initialProfile, notificationEmails, profile]);

    const canSubmit = isDirty && !saving && !phoneValidationError;

    async function loadProfile() {
        setLoadStatus('loading');
        try {
            const {
                data: { user },
                error: authError,
            } = await supabase.auth.getUser();
            if (authError) throw authError;
            if (!user) throw new Error('Authenticated profile user is unavailable');

            const notificationEmailRequest = fetch('/api/profile/notification-emails')
                .then(async (response) => {
                    const payload = await response.json() as {
                        ok?: boolean;
                        data?: NotificationEmail[];
                    };
                    return response.ok && payload.ok ? (payload.data ?? []) : [];
                })
                .catch(() => []);

            const { data, error: fetchError } = await supabase
                .from('profiles')
                .select('full_name, phone, whatsapp_phone, notify_email, notify_whatsapp, whatsapp_verified, notify_telegram, telegram_id, telegram_username, telegram_verified, yandex_id')
                .eq('id', user.id)
                .maybeSingle();

            if (fetchError) throw fetchError;

            const meta = (user.user_metadata ?? {}) as {
                auth_provider?: string | null;
                telegram_id?: number | string | null;
                telegram_username?: string | null;
                yandex_id?: number | string | null;
            };
            const appMeta = (user.app_metadata ?? {}) as {
                provider?: string | null;
                providers?: string[] | null;
            };
            const providers = new Set([
                ...(appMeta.providers ?? []),
                ...(appMeta.provider ? [appMeta.provider] : []),
                ...(user.identities ?? []).map((identity) => identity.provider),
            ]);
            const telegramFromProfile = !!data?.telegram_id && !!data?.telegram_verified;
            const telegramFromMeta = !!meta.telegram_id;
            const telegramConnected = telegramFromProfile || telegramFromMeta;
            const whatsappConnected = data?.whatsapp_verified ?? false;

            const nextProfile = {
                full_name: data?.full_name ?? null,
                phone: data?.phone ?? null,
                whatsapp_phone: data?.whatsapp_phone ?? null,
                notify_email: data?.notify_email ?? true,
                notify_whatsapp: whatsappConnected ? (data?.notify_whatsapp ?? true) : false,
                whatsapp_verified: whatsappConnected,
                notify_telegram: telegramConnected ? (data?.notify_telegram ?? true) : false,
                telegram_connected: telegramConnected,
                telegram_username: data?.telegram_username ?? meta.telegram_username ?? null,
            };

            setProfile(nextProfile);
            setInitialProfile(nextProfile);
            setWhatsAppPhone(data?.whatsapp_phone ?? '');
            setInitialWhatsAppPhone(data?.whatsapp_phone ?? '');
            setLoginConnections({
                google: providers.has('google'),
                yandex: !!data?.yandex_id || !!meta.yandex_id || meta.auth_provider === 'yandex',
                apple: providers.has('apple'),
            });
            const nextNotificationEmails = await notificationEmailRequest;
            setNotificationEmails(nextNotificationEmails);
            setInitialNotificationEmails(nextNotificationEmails);
            setNotificationEmailsLoaded(true);
            setLoadStatus('ready');
        } catch (e) {
            logError('ProfileForm', 'Error loading profile', e);
            setLoadStatus('error');
        }
    }

    async function handleSubmit(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (!isDirty) {
            setMessage(t('cabinet.profile.noChanges', 'Изменений пока нет'));
            return;
        }
        if (phoneValidationError) {
            setError(phoneValidationError);
            return;
        }
        const selectedNotificationEmails = notificationEmails
            .filter((item) => item.enabled && item.verified)
            .map((item) => item.email);
        if (profile.notify_email && notificationEmailsLoaded && selectedNotificationEmails.length === 0) {
            setError(t('cabinet.profile.notifications.email.required', 'Выберите хотя бы один адрес для email-уведомлений'));
            return;
        }
        setSaving(true);
        setMessage(null);
        setError(null);

        try {
            const res = await fetch('/api/profile/update', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    full_name: profile.full_name || null,
                    phone: normalizedPhone || null,
                    notify_email: profile.notify_email,
                    // A messenger's switch goes only when it was turned here. This page may be older than the last turn of it: a message to the bot opens
                    // Telegram again, and the "off" still shown here would be saved as the person's own choice (B-125).
                    ...(profile.notify_whatsapp !== initialProfile.notify_whatsapp ? { notify_whatsapp: profile.notify_whatsapp } : {}),
                    ...(profile.notify_telegram !== initialProfile.notify_telegram ? { notify_telegram: profile.notify_telegram } : {}),
                    ...(notificationEmailsLoaded
                        ? { notification_emails: selectedNotificationEmails }
                        : {}),
                }),
            });

            const data = await res.json();
            if (!res.ok || !data.ok) {
                throw new Error(data.message || data.error || t('cabinet.profile.error.save', 'Ошибка при сохранении'));
            }

            const nextProfile = {
                ...profile,
                phone: normalizedPhone || null,
            };
            setProfile(nextProfile);
            setInitialProfile(nextProfile);
            setInitialNotificationEmails(notificationEmails);
            setMessage(t('cabinet.profile.saved', 'Профиль обновлен'));
            router.refresh();
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            setError(msg);
        } finally {
            setSaving(false);
        }
    }

    async function handleSendOtp() {
        if (!normalizedWhatsAppPhone) {
            setError(t('cabinet.profile.error.whatsappPhoneRequired', 'Сначала укажите номер WhatsApp'));
            return;
        }
        if (whatsAppPhoneValidationError) {
            setError(whatsAppPhoneValidationError);
            return;
        }

        setOtpSending(true);
        setError(null);
        setMessage(null);

        try {
            const res = await fetch('/api/whatsapp/send-otp', {
                method: 'POST',
                headers: { 'content-type': 'application/json', [LOCALE_HEADER]: locale },
                body: JSON.stringify({ phone: normalizedWhatsAppPhone }),
            });

            const data = await res.json();
            if (!res.ok || !data.ok) {
                throw new Error(data.message || data.error || t('cabinet.profile.error.sendCode', 'Ошибка при отправке кода'));
            }

            setMessage(t('cabinet.profile.whatsapp.codeSent', 'Код отправлен на WhatsApp'));
            setShowOtpInput(true);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            setError(msg);
        } finally {
            setOtpSending(false);
        }
    }

    async function handleVerifyOtp() {
        if (otpCode.length !== 6) {
            setError(t('cabinet.profile.error.codeLength', 'Введите 6-значный код'));
            return;
        }

        setOtpVerifying(true);
        setError(null);
        setMessage(null);

        try {
            const res = await fetch('/api/whatsapp/verify-otp', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ code: otpCode }),
            });

            const data = await res.json();
            if (!res.ok || !data.ok) {
                throw new Error(data.message || data.error || t('cabinet.profile.error.verifyCode', 'Ошибка при проверке кода'));
            }

            setMessage(t('cabinet.profile.whatsapp.verifiedSuccess', 'WhatsApp номер подтвержден'));
            // Until now the switch stood at "off" only because there was nothing to switch: saving it so would keep the new number silent (B-126).
            const connected = (current: Profile): Profile => ({
                ...current,
                whatsapp_verified: true,
                notify_whatsapp: current.whatsapp_verified ? current.notify_whatsapp : true,
            });
            setProfile(connected);
            setInitialProfile(connected);
            setWhatsAppPhone(normalizedWhatsAppPhone);
            setInitialWhatsAppPhone(normalizedWhatsAppPhone);
            setShowOtpInput(false);
            setOtpCode('');
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            setError(msg);
        } finally {
            setOtpVerifying(false);
        }
    }

    async function handleGoogleLink() {
        if (embeddingApp(navigator.userAgent) !== null) {
            setError(t('auth.signIn.inApp.connect'));
            return;
        }
        setLinkingProvider('google');
        setError(null);
        const redirectTo = `${window.location.origin}/auth/callback/google?next=${encodeURIComponent('/cabinet/profile?linked=google')}`;
        const { error: linkError } = await supabase.auth.linkIdentity({
            provider: 'google',
            options: {
                redirectTo,
                queryParams: {
                    prompt: 'select_account',
                },
            },
        });
        if (linkError) {
            setError(linkError.message || t('cabinet.profile.connections.googleLinkError', 'Не удалось подключить Google'));
            setLinkingProvider(null);
        }
    }

    async function handleYandexLink() {
        setLinkingProvider('yandex');
        setError(null);
        try {
            const response = await fetch('/api/auth/yandex/link/start', { method: 'POST' });
            const data = (await response.json()) as { ok?: boolean; authUrl?: string; message?: string };
            if (!response.ok || !data.ok || !data.authUrl) {
                throw new Error(data.message || t('cabinet.profile.connections.yandexLinkError', 'Не удалось подключить Яндекс'));
            }
            window.location.assign(data.authUrl);
        } catch (linkError) {
            setError(linkError instanceof Error ? linkError.message : t('cabinet.profile.connections.yandexLinkError', 'Не удалось подключить Яндекс'));
            setLinkingProvider(null);
        }
    }

    function handleUnlink(provider: SocialProvider, label: string) {
        if (!unlinkBusyRef.current) setPendingUnlink({ provider, label });
    }

    async function confirmUnlink() {
        if (!pendingUnlink || unlinkBusyRef.current) return;
        const { provider, label } = pendingUnlink;
        unlinkBusyRef.current = true;

        setUnlinkingProvider(provider);
        setError(null);
        setMessage(null);
        try {
            const response = await fetch('/api/auth/connections/unlink', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ provider }),
            });
            const data = (await response.json()) as { ok?: boolean; message?: string };
            if (!response.ok || !data.ok) throw new Error(data.message || t('cabinet.profile.connections.unlinkError', `Не удалось отвязать ${label}`));

            if (provider === 'whatsapp') {
                setWhatsAppPhone('');
                setInitialWhatsAppPhone('');
                setShowOtpInput(false);
                setOtpCode('');
            }
            await loadProfile();
            setMessage(t('cabinet.profile.connections.unlinked', `${label} успешно отвязан`));
        } catch (unlinkError) {
            setError(unlinkError instanceof Error ? unlinkError.message : t('cabinet.profile.connections.unlinkError', `Не удалось отвязать ${label}`));
        } finally {
            unlinkBusyRef.current = false;
            setPendingUnlink(null);
            setUnlinkingProvider(null);
        }
    }

    function resetChanges() {
        setProfile(initialProfile);
        setNotificationEmails(initialNotificationEmails);
        setWhatsAppPhone(initialWhatsAppPhone);
        setError(null);
        setMessage(t('cabinet.profile.reset', 'Изменения отменены'));
        setShowOtpInput(false);
        setOtpCode('');
    }

    if (loadStatus === 'loading') {
        return (
            <div className="space-y-4" aria-busy="true" data-testid="profile-loading">
                <span className="sr-only">{t('cabinet.profile.loading', 'Загрузка...')}</span>
                {[0, 1, 2].map((i) => (
                    <div key={i} aria-hidden="true" className="space-y-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
                        <Skeleton className="h-5 w-40 motion-reduce:animate-none" />
                        <Skeleton className="h-11 w-full motion-reduce:animate-none" />
                        <Skeleton className="h-11 w-full motion-reduce:animate-none" />
                    </div>
                ))}
            </div>
        );
    }

    if (loadStatus === 'error') {
        return (
            <AlertBanner
                variant="danger"
                message={t('cabinet.profile.error.load', 'Не удалось загрузить профиль. Повторите попытку.')}
                action={(
                    <Button type="button" onClick={() => void loadProfile()}>
                        {t('cabinet.profile.retry', 'Повторить загрузку')}
                    </Button>
                )}
            />
        );
    }

    return (
        <form onSubmit={handleSubmit} className="space-y-5">
            <ConnectionUnlinkConfirmation
                open={!!pendingUnlink}
                title={t('cabinet.profile.connections.unlinkTitle', 'Отвязать {provider}?').replace('{provider}', pendingUnlink?.label || '')}
                message={t('cabinet.profile.connections.unlinkConfirm', 'После отвязки вход через этот способ будет недоступен.')}
                confirmLabel={t('cabinet.profile.connections.unlink', 'Отвязать')}
                cancelLabel={t('common.cancel', 'Отмена')}
                isLoading={!!unlinkingProvider}
                onClose={() => { if (!unlinkBusyRef.current) setPendingUnlink(null); }}
                onConfirm={confirmUnlink}
            />
            <ProfileNotice
                message={message}
                error={error}
                errorTitle={t('cabinet.profile.error.title', 'Не удалось выполнить действие')}
                closeLabel={t('cabinet.profile.notice.close', 'Закрыть уведомление')}
                onDismissMessage={() => setMessage(null)}
                onDismissError={() => setError(null)}
            />

            <Card tone="client" variant="default" padding="lg" className="space-y-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0">
                        <h3 className="type-section-title text-[var(--text-primary)]">
                            {t('cabinet.profile.section.personal', 'Личные данные')}
                        </h3>
                        <p className="type-caption mt-1 text-[var(--text-secondary)]">
                            {t('cabinet.profile.section.personalDesc', 'Поддерживайте профиль актуальным, чтобы связь и запись проходили без лишнего трения')}
                        </p>
                    </div>
                    <div className="w-fit shrink-0 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)]">
                        {isDirty
                            ? t('cabinet.profile.unsaved', 'Есть несохранённые изменения')
                            : t('cabinet.profile.synced', 'Все изменения сохранены')}
                    </div>
                </div>
                <Input
                    label={t('cabinet.profile.name.label', 'Имя')}
                    value={profile.full_name || ''}
                    onChange={(e) => {
                        setProfile({ ...profile, full_name: e.target.value || null });
                        setError(null);
                    }}
                    placeholder={t('cabinet.profile.name.placeholder', 'Ваше имя')}
                />

                <PhoneField
                    label={t('cabinet.profile.phone.label', 'Телефон')}
                    value={profile.phone || ''}
                    onChange={(phone) => {
                        setProfile({ ...profile, phone: phone || null });
                        setError(null);
                    }}
                    helperText={
                        !profile.phone
                            ? t('cabinet.profile.phone.warning.desc', 'Это нужно для связи с вами')
                            : t(
                                  'cabinet.profile.phone.description',
                                  'Укажите номер телефона, чтобы мастера могли связаться с вами при необходимости',
                              )
                    }
                    className={!profile.phone ? 'border-[var(--status-warning)] bg-[var(--status-warning-soft)]' : undefined}
                />

            </Card>

            {!profile.phone && (
                <Card tone="client"
                    variant="outlined"
                    padding="sm"
                    className="border-transparent bg-[var(--status-warning-soft)] text-[var(--text-primary)]"
                >
                    <div className="flex items-start gap-2">
                        <svg className="mt-0.5 h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        <div>
                            <p className="type-label">
                                {t('cabinet.profile.phone.warning.title', 'Заполните номер телефона')}
                            </p>
                            <p className="type-caption mt-1 text-[var(--text-secondary)]">
                                {t('cabinet.profile.phone.warning.desc', 'Это нужно для связи с вами')}
                            </p>
                        </div>
                    </div>
                </Card>
            )}

            <Card tone="client" variant="default" padding="lg" className="space-y-4">
                <div>
                    <h3 className="type-section-title text-[var(--text-primary)]">
                        {t('cabinet.profile.connections.title', 'Способы входа')}
                    </h3>
                    <p className="type-caption mt-1 text-[var(--text-secondary)]">
                        {t('cabinet.profile.connections.desc', 'Подключённые аккаунты можно использовать для безопасного входа без пароля.')}
                    </p>
                </div>

                <div className="space-y-3">
                    {loginConnections.apple ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3" data-testid="profile-apple-connection">
                            <div>
                                <span className="type-body font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.apple', 'Apple')}</span>
                                <p className="type-caption mt-1 text-[var(--text-secondary)]">
                                    {t('cabinet.profile.connections.appleReadOnly', 'Вход через Apple отключается в настройках Apple ID на устройстве.')}
                                </p>
                            </div>
                            <span className="rounded-[var(--radius-chip)] bg-[var(--status-success-soft)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.connected', 'Подключено')}</span>
                        </div>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
                        <span className="type-body font-medium text-[var(--text-primary)]">Google</span>
                        {loginConnections.google ? (
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-[var(--radius-chip)] bg-[var(--status-success-soft)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.connected', 'Подключено')}</span>
                                <Button type="button" size="sm" variant="ghost" onClick={() => handleUnlink('google', 'Google')} isLoading={unlinkingProvider === 'google'}>
                                    {t('cabinet.profile.connections.unlink', 'Отвязать')}
                                </Button>
                            </div>
                        ) : (
                            <Button type="button" size="sm" onClick={handleGoogleLink} isLoading={linkingProvider === 'google'}>
                                {t('cabinet.profile.connections.connect', 'Подключить')}
                            </Button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
                        <span className="type-body font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.yandex', 'Яндекс')}</span>
                        {loginConnections.yandex ? (
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-[var(--radius-chip)] bg-[var(--status-success-soft)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.connected', 'Подключено')}</span>
                                <Button type="button" size="sm" variant="ghost" onClick={() => handleUnlink('yandex', t('cabinet.profile.connections.yandex', 'Яндекс'))} isLoading={unlinkingProvider === 'yandex'}>
                                    {t('cabinet.profile.connections.unlink', 'Отвязать')}
                                </Button>
                            </div>
                        ) : (
                            <Button type="button" size="sm" onClick={handleYandexLink} isLoading={linkingProvider === 'yandex'}>
                                {t('cabinet.profile.connections.connect', 'Подключить')}
                            </Button>
                        )}
                    </div>

                    <div id="telegram-connection" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
                        <span className="type-body font-medium text-[var(--text-primary)]">Telegram</span>
                        {profile.telegram_connected ? (
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-[var(--radius-chip)] bg-[var(--status-success-soft)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.connected', 'Подключено')}</span>
                                <Button type="button" size="sm" variant="ghost" onClick={() => handleUnlink('telegram', 'Telegram')} isLoading={unlinkingProvider === 'telegram'}>
                                    {t('cabinet.profile.connections.unlink', 'Отвязать')}
                                </Button>
                            </div>
                        ) : (
                            <TelegramProfileConnection
                                onSuccess={() => {
                                    loadProfile();
                                    setMessage(t('cabinet.profile.telegram.connected', 'Telegram успешно подключён'));
                                }}
                                onError={setError}
                                size="medium"
                            />
                        )}
                    </div>

                    <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="min-w-0">
                                <span className="block type-body font-medium text-[var(--text-primary)]">{t('cabinet.profile.notifications.whatsapp', 'WhatsApp')}</span>
                                {profile.whatsapp_verified && profile.whatsapp_phone ? (
                                    <span className="block truncate text-xs text-[var(--text-secondary)]">{profile.whatsapp_phone}</span>
                                ) : null}
                            </span>
                            {profile.whatsapp_verified ? (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded-[var(--radius-chip)] bg-[var(--status-success-soft)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]">{t('cabinet.profile.connections.connected', 'Подключено')}</span>
                                    <Button type="button" size="sm" variant="ghost" onClick={() => handleUnlink('whatsapp', 'WhatsApp')} isLoading={unlinkingProvider === 'whatsapp'}>
                                        {t('cabinet.profile.connections.unlink', 'Отвязать')}
                                    </Button>
                                    {whatsAppPhoneChanged ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            onClick={handleSendOtp}
                                            disabled={otpSending || !!whatsAppPhoneValidationError}
                                            isLoading={otpSending}
                                        >
                                            {t('cabinet.profile.whatsapp.confirmNewNumber', 'Подтвердить новый номер')}
                                        </Button>
                                    ) : null}
                                </div>
                            ) : !showOtpInput ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={handleSendOtp}
                                    disabled={otpSending || !normalizedWhatsAppPhone || !!whatsAppPhoneValidationError}
                                    isLoading={otpSending}
                                >
                                    {t('cabinet.profile.connections.connect', 'Подключить')}
                                </Button>
                            ) : null}
                        </div>
                        <PhoneField
                            label={t('cabinet.profile.whatsapp.phone.label', 'Номер WhatsApp')}
                            forCode
                            value={whatsAppPhone}
                            onChange={(phone) => {
                                setWhatsAppPhone(phone);
                                setShowOtpInput(false);
                                setOtpCode('');
                                setError(null);
                            }}
                            helperText={
                                profile.whatsapp_verified && !whatsAppPhoneChanged
                                    ? t('cabinet.profile.whatsapp.phone.connectedHint', 'Этот номер используется для входа через WhatsApp и уведомлений.')
                                    : t('cabinet.profile.whatsapp.phone.connectHint', 'Введите номер, на который придёт код подтверждения WhatsApp.')
                            }
                        />
                        {profile.whatsapp_verified && whatsAppPhoneChanged ? (
                            <p className="type-caption text-[var(--text-secondary)]">
                                {t('cabinet.profile.whatsapp.phone.changeHint', 'Чтобы сменить WhatsApp-номер, подтвердите новый номер кодом. Контактный телефон выше при этом не меняется.')}
                            </p>
                        ) : null}
                        {showOtpInput ? (
                            <div className="flex flex-wrap items-end gap-2">
                                <Input
                                    label={t('cabinet.profile.whatsapp.code.label', 'Код из WhatsApp')}
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    maxLength={6}
                                    value={otpCode}
                                    onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ''))}
                                    placeholder="000000"
                                    fieldSize="sm"
                                    className="w-36 text-center"
                                />
                                <Button type="button" size="sm" onClick={handleVerifyOtp} disabled={otpVerifying || otpCode.length !== 6} isLoading={otpVerifying}>
                                    {t('cabinet.profile.whatsapp.verify', 'Подтвердить')}
                                </Button>
                                <Button type="button" size="sm" variant="ghost" onClick={() => { setShowOtpInput(false); setOtpCode(''); }}>
                                    {t('cabinet.profile.whatsapp.cancel', 'Отмена')}
                                </Button>
                            </div>
                        ) : null}
                    </div>
                </div>
                <p className="type-caption text-[var(--text-secondary)]">
                    {t(
                        'cabinet.profile.connections.hint',
                        'Все подключённые способы входа ведут в один и тот же аккаунт Kelchi. Если выбранный Google, Яндекс, Telegram или WhatsApp уже привязан к другому аккаунту Kelchi, мы не объединяем аккаунты автоматически — нужно войти в тот аккаунт или обратиться в поддержку. Уведомления настраиваются отдельно ниже.',
                    )}
                </p>
            </Card>

            <Card tone="client" variant="default" padding="lg" className="space-y-4">
                <div>
                    <h3 className="type-section-title text-[var(--text-primary)]">
                        {t('cabinet.profile.notifications.title', 'Уведомления о бронированиях')}
                    </h3>
                    <p className="type-caption mt-1 text-[var(--text-secondary)]">
                        {t('cabinet.profile.notifications.desc', 'Выберите способы получения уведомлений о ваших бронированиях')}
                    </p>
                </div>

                <div className="space-y-3">
                    <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
                        <label className="flex cursor-pointer items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                                <svg className="h-5 w-5 text-[var(--text-secondary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                                </svg>
                                <div>
                                    <span className="type-body font-medium text-[var(--text-primary)]">
                                        {t('cabinet.profile.notifications.email', 'Email')}
                                    </span>
                                    <p className="type-caption text-[var(--text-secondary)]">
                                        {t('cabinet.profile.notifications.email.description', 'Выберите один или несколько адресов')}
                                    </p>
                                </div>
                            </div>
                            <input
                                type="checkbox"
                                checked={profile.notify_email}
                                onChange={(e) => {
                                    setProfile({ ...profile, notify_email: e.target.checked });
                                    setError(null);
                                }}
                                className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                            />
                        </label>

                        {notificationEmailsLoaded && notificationEmails.length > 0 ? (
                            <div className={`space-y-2 border-t border-[var(--border-subtle)] pt-3 ${profile.notify_email ? '' : 'opacity-60'}`}>
                                {notificationEmails.map((item) => {
                                    const sourceLabel = item.sources
                                        .map((source) => source === 'google'
                                            ? 'Google'
                                            : source === 'yandex'
                                                ? t('cabinet.profile.connections.yandex', 'Яндекс')
                                                : t('cabinet.profile.notifications.email.primary', 'Основной'))
                                        .join(' · ');
                                    return (
                                        <label
                                            key={item.email}
                                            className={`flex items-center justify-between gap-3 rounded-[var(--radius-sm)] px-2 py-2 hover:bg-[var(--surface-emphasis)] ${profile.notify_email ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                                        >
                                            <div className="min-w-0">
                                                <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                                                    {item.email}
                                                </p>
                                                <p className="text-xs text-[var(--text-secondary)]">{sourceLabel}</p>
                                            </div>
                                            <input
                                                type="checkbox"
                                                checked={item.enabled}
                                                disabled={!profile.notify_email || !item.verified}
                                                onChange={(event) => {
                                                    setNotificationEmails((current) =>
                                                        current.map((candidate) =>
                                                            candidate.email === item.email
                                                                ? { ...candidate, enabled: event.target.checked }
                                                                : candidate,
                                                        ),
                                                    );
                                                    setError(null);
                                                }}
                                                className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                                            />
                                        </label>
                                    );
                                })}
                            </div>
                        ) : notificationEmailsLoaded ? (
                            <p className="type-caption border-t border-[var(--border-subtle)] pt-3 text-[var(--text-secondary)]">
                                {t('cabinet.profile.notifications.email.empty', 'Подключите Google или Яндекс с подтверждённым email.')}
                            </p>
                        ) : (
                            <p className="type-caption border-t border-[var(--border-subtle)] pt-3 text-[var(--text-secondary)]">
                                {t('cabinet.profile.notifications.email.loading', 'Загружаем доступные адреса…')}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1">
                        <label className={`flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3 ${profile.whatsapp_verified ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                            <span className="type-body font-medium text-[var(--text-primary)]">WhatsApp</span>
                            <input
                                type="checkbox"
                                checked={profile.whatsapp_verified && profile.notify_whatsapp}
                                disabled={!profile.whatsapp_verified}
                                onChange={(event) => setProfile({ ...profile, notify_whatsapp: event.target.checked })}
                                className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                            />
                        </label>
                        <p className="type-caption px-3 text-[var(--text-secondary)]">
                            {profile.whatsapp_verified ? t('cabinet.profile.notifications.whatsapp.hint') : t('cabinet.profile.notifications.whatsapp.notConnected', 'Сначала подключите WhatsApp в разделе способов входа.')}
                        </p>
                    </div>

                    {false && (
                        <div className="space-y-2">
                            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3">
                                <div className="flex items-center gap-2">
                                    <svg className="h-5 w-5 text-[var(--text-secondary)]" fill="currentColor" viewBox="0 0 24 24">
                                        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
                                    </svg>
                                    <span className="type-body font-medium text-[var(--text-primary)]">
                                        {t('cabinet.profile.notifications.whatsapp', 'WhatsApp')}
                                    </span>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={profile.notify_whatsapp}
                                    onChange={(e) => {
                                        setProfile({ ...profile, notify_whatsapp: e.target.checked });
                                        setError(null);
                                    }}
                                    className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                                />
                            </label>

                            {profile.notify_whatsapp && (
                                <div className="ml-7 space-y-2">
                                    {profile.whatsapp_verified ? (
                                        <div className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                            </svg>
                                            <span>{t('cabinet.profile.whatsapp.verified', 'Номер подтверждён')}</span>
                                        </div>
                                    ) : (
                                        <div className="space-y-2">
                                            <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                                </svg>
                                                <span>{t('cabinet.profile.whatsapp.notVerified', 'Номер не подтверждён. Подтвердите для получения уведомлений.')}</span>
                                            </div>
                                            {!showOtpInput ? (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={handleSendOtp}
                                                    disabled={otpSending || !profile.phone || profile.phone !== initialProfile.phone}
                                                >
                                                    {otpSending ? t('cabinet.profile.whatsapp.sending', 'Отправка...') : t('cabinet.profile.whatsapp.sendCode', 'Отправить код')}
                                                </Button>
                                            ) : (
                                                <div className="space-y-2">
                                                    <div className="flex flex-wrap gap-2">
                                                        <Input
                                                            type="text"
                                                            inputMode="numeric"
                                                            pattern="[0-9]*"
                                                            maxLength={6}
                                                            value={otpCode}
                                                            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                                                            placeholder={t('cabinet.profile.whatsapp.codePlaceholder', '000000')}
                                                            fieldSize="sm"
                                                            className="w-28 text-center"
                                                        />
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            onClick={handleVerifyOtp}
                                                            disabled={otpVerifying || otpCode.length !== 6}
                                                            isLoading={otpVerifying}
                                                        >
                                                            {t('cabinet.profile.whatsapp.verify', 'Подтвердить')}
                                                        </Button>
                                                    </div>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => {
                                                            setShowOtpInput(false);
                                                            setOtpCode('');
                                                        }}
                                                    >
                                                        {t('cabinet.profile.whatsapp.cancel', 'Отменить')}
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="space-y-1">
                    <label className={`flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-3 ${profile.telegram_connected ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                        <div className="flex items-center gap-2">
                            <svg className="h-5 w-5 text-[var(--text-secondary)]" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M12 0C5.371 0 0 5.371 0 12s5.371 12 12 12 12-5.371 12-12S18.629 0 12 0zm5.496 8.246l-1.89 8.91c-.143.637-.523.793-1.059.494l-2.93-2.162-1.414 1.362c-.156.156-.287.287-.586.287l.21-3.004 5.472-4.946c.238-.21-.051-.328-.369-.118l-6.768 4.263-2.91-.909c-.633-.197-.647-.633.133-.936l11.37-4.386c.523-.189.983.118.812.935z" />
                            </svg>
                            <span className="min-w-0">
                                <span className="block type-body font-medium text-[var(--text-primary)]">
                                    {t('cabinet.profile.notifications.telegram', 'Telegram')}
                                </span>
                                {profile.telegram_connected ? (
                                    <span className="block truncate text-xs text-[var(--text-secondary)]">
                                        {telegramNotificationIdentity ?? t('cabinet.profile.notifications.telegram.connected', 'Подключённый аккаунт')}
                                    </span>
                                ) : null}
                            </span>
                        </div>
                        <input
                            type="checkbox"
                            checked={profile.telegram_connected && profile.notify_telegram}
                            disabled={!profile.telegram_connected}
                            onChange={(e) => {
                                setProfile({
                                    ...profile,
                                    notify_telegram: e.target.checked,
                                });
                                setError(null);
                            }}
                            className="h-5 w-5 shrink-0 rounded border-[var(--border-default)] accent-[var(--accent-fill)]"
                        />
                    </label>

                    {!profile.telegram_connected ? <p className="type-caption px-3 text-[var(--text-secondary)]">{t('cabinet.profile.notifications.telegram.notConnected', 'Сначала подключите Telegram в разделе способов входа.')}</p> : null}
                    </div>

                    {false && !profile.telegram_connected && (
                        <div className="ml-7 mt-2 space-y-2">
                            <p className="type-caption text-[var(--text-secondary)]">
                                {t('cabinet.profile.telegram.notConnected', 'Чтобы получать уведомления в Telegram, подключите Telegram аккаунт:')}
                            </p>
                            <div className="flex justify-start">
                                <TelegramLinkWidget
                                    onSuccess={() => {
                                        loadProfile();
                                        setMessage(t('cabinet.profile.telegram.connected', 'Telegram успешно подключен!'));
                                    }}
                                    onError={(err) => {
                                        setError(err);
                                        setTimeout(() => setError(null), 10000);
                                    }}
                                    size="medium"
                                />
                            </div>
                            {error?.includes('уже привязан') && (
                                <Card tone="client"
                                    variant="outlined"
                                    padding="sm"
                                    className="border-transparent bg-[var(--status-warning-soft)]"
                                >
                                    <p className="type-label mb-2 text-[var(--text-primary)]">
                                        {t('cabinet.profile.telegram.alreadyLinked.title', 'Этот Telegram аккаунт уже привязан к другому пользователю.')}
                                    </p>
                                    <p className="type-caption mb-2 text-[var(--text-secondary)]">
                                        {t('cabinet.profile.telegram.alreadyLinked.desc', 'Чтобы использовать другой Telegram аккаунт:')}
                                    </p>
                                    <ol className="type-caption ml-2 list-inside list-decimal space-y-1 text-[var(--text-secondary)]">
                                        <li>
                                            {t('cabinet.profile.telegram.alreadyLinked.step1.prefix', 'Откройте')}{' '}
                                            <a href="https://web.telegram.org" target="_blank" rel="noopener noreferrer" className="underline">
                                                web.telegram.org
                                            </a>{' '}
                                            {t('cabinet.profile.telegram.alreadyLinked.step1.suffix', 'в новой вкладке')}
                                        </li>
                                        <li>{t('cabinet.profile.telegram.alreadyLinked.step2', 'Выйдите из текущего Telegram аккаунта')}</li>
                                        <li>{t('cabinet.profile.telegram.alreadyLinked.step3', 'Войдите в нужный Telegram аккаунт')}</li>
                                        <li>{t('cabinet.profile.telegram.alreadyLinked.step4', 'Вернитесь на эту страницу и попробуйте снова')}</li>
                                    </ol>
                                    <p className="type-caption mt-2 italic text-[var(--text-secondary)]">
                                        {t('cabinet.profile.telegram.alreadyLinked.hint', 'Или используйте режим инкогнито браузера для входа в другой аккаунт.')}
                                    </p>
                                </Card>
                            )}
                        </div>
                    )}
                </div>
            </Card>

            {isDirty && !error ? (
                <AlertBanner
                    variant="info"
                    title={t('cabinet.profile.unsavedTitle', 'Изменения ещё не сохранены')}
                    message={t('cabinet.profile.unsavedMessage', 'Проверьте данные и сохраните профиль, чтобы обновления применились к следующим записям и уведомлениям')}
                />
            ) : null}

            {/* The mobile app opens this section by anchor to start deletion (App Store 5.1.1(v)). */}
            <div id="account-deletion" className="scroll-mt-24">
                <AccountDeletionPanel />
            </div>

            {/* Over the page only while there is something to save: on a phone it covers a third of it. */}
            {isDirty || saving ? (
                <Card tone="client" variant="elevated" padding="md" className="sticky bottom-4 z-10 border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="type-label text-[var(--text-primary)]">{t('cabinet.profile.saveBar.titleDirty', 'Профиль изменён')}</p>
                        <div className="flex gap-2">
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={resetChanges}
                                disabled={saving}
                            >
                                {t('common.reset', 'Сбросить')}
                            </Button>
                            <Button type="submit" isLoading={saving} disabled={!canSubmit} className="flex-1">
                                {saving ? t('cabinet.profile.saving', 'Сохранение...') : t('cabinet.profile.save', 'Сохранить')}
                            </Button>
                        </div>
                    </div>
                </Card>
            ) : null}
        </form>
    );
}




