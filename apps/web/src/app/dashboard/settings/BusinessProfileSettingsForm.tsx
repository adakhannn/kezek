'use client';

import { useId, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
    BUSINESS_DESCRIPTION_MAX,
    BUSINESS_LOGO_MAX_BYTES,
    descriptionLength,
    isBusinessLogoType,
} from '@/lib/businessProfile';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Message = { variant: 'success' | 'danger'; text: string } | null;

type Props = { bizId: string; initial: { description: string | null; logo_url: string | null } };

function errorText(payload: unknown, fallback: string): string {
    const body = payload as { message?: unknown; error?: { message?: unknown } } | null;
    if (typeof body?.message === 'string') return body.message;
    if (typeof body?.error?.message === 'string') return body.error.message;
    return fallback;
}

/**
 * The salon description and photo (package 3): shown to clients on /b/{slug}, in the catalog and in
 * the app. The photo goes through POST/DELETE /api/dashboard/business-logo (the server writes the
 * storage), the description through POST /api/dashboard/contact-settings. The app has the same form.
 */
export function BusinessProfileSettingsForm({ bizId, initial }: Props) {
    const { t } = useLanguage();
    const inputId = useId();
    const fileRef = useRef<HTMLInputElement>(null);
    const [logoUrl, setLogoUrl] = useState(initial.logo_url);
    const [description, setDescription] = useState(initial.description ?? '');
    const [savedDescription, setSavedDescription] = useState(initial.description ?? '');
    const [busy, setBusy] = useState<'photo' | 'description' | null>(null);
    const [message, setMessage] = useState<Message>(null);

    const length = descriptionLength(description);
    const tooLong = length > BUSINESS_DESCRIPTION_MAX;
    const saveError = t('business.profileSettings.saveError', 'Не удалось сохранить. Попробуйте ещё раз.');

    async function uploadPhoto(file: File) {
        setMessage(null);
        if (!isBusinessLogoType(file.type)) {
            setMessage({ variant: 'danger', text: t('business.profileSettings.photoWrongType', 'Подойдёт фото в формате JPEG, PNG или WebP') });
            return;
        }
        if (file.size > BUSINESS_LOGO_MAX_BYTES) {
            setMessage({ variant: 'danger', text: t('business.profileSettings.photoTooLarge', 'Фото должно быть не больше 5 МБ') });
            return;
        }
        setBusy('photo');
        try {
            const form = new FormData();
            form.append('file', file);
            const response = await fetch('/api/dashboard/business-logo', { method: 'POST', headers: bizHeaders(bizId), body: form });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok) {
                setMessage({ variant: 'danger', text: errorText(payload, saveError) });
                return;
            }
            setLogoUrl(payload.data?.logo_url ?? null);
            setMessage({ variant: 'success', text: t('business.profileSettings.photoSaved', 'Фото сохранено') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setBusy(null);
            if (fileRef.current) fileRef.current.value = '';
        }
    }

    async function removePhoto() {
        setMessage(null);
        setBusy('photo');
        try {
            const response = await fetch('/api/dashboard/business-logo', { method: 'DELETE', headers: bizHeaders(bizId) });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok) {
                setMessage({ variant: 'danger', text: errorText(payload, saveError) });
                return;
            }
            setLogoUrl(null);
            setMessage({ variant: 'success', text: t('business.profileSettings.photoRemoved', 'Фото удалено') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setBusy(null);
        }
    }

    async function saveDescription(event: React.FormEvent) {
        event.preventDefault();
        if (tooLong) return;
        setMessage(null);
        setBusy('description');
        try {
            const response = await fetch('/api/dashboard/contact-settings', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ description }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok) {
                setMessage({ variant: 'danger', text: errorText(payload, saveError) });
                return;
            }
            const next = typeof payload.data?.description === 'string' ? payload.data.description : '';
            setDescription(next);
            setSavedDescription(next);
            setMessage({ variant: 'success', text: t('business.profileSettings.descriptionSaved', 'Описание сохранено') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setBusy(null);
        }
    }

    return (
        <form onSubmit={saveDescription} className="space-y-5" data-testid="business-profile-settings">
            {message ? <AlertBanner variant={message.variant} message={message.text} /> : null}

            <Card variant="elevated" padding="lg">
                <div className="mb-5">
                    <h2 className="type-section-title text-[var(--text-primary)]">
                        {t('business.profileSettings.heading', 'Описание и фото бизнеса')}
                    </h2>
                    <p className="type-body mt-1 text-[var(--text-secondary)]">
                        {t('business.profileSettings.intro', 'Клиенты увидят их на вашей странице и в каталоге.')}
                    </p>
                </div>

                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-emphasis)]">
                        {logoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element -- a public storage URL of any size
                            <img src={logoUrl} alt={t('business.profileSettings.photoAlt', 'Фото бизнеса')} className="h-full w-full object-cover" />
                        ) : (
                            <span aria-hidden="true" className="text-3xl text-[var(--text-muted)]">+</span>
                        )}
                    </div>
                    <div className="space-y-2">
                        <label htmlFor={inputId} className="type-label block text-[var(--text-primary)]">
                            {t('business.profileSettings.photoLabel', 'Фото или логотип')}
                        </label>
                        <p className="type-caption text-[var(--text-secondary)]">
                            {t('business.profileSettings.photoHint', 'JPEG, PNG или WebP, не больше 5 МБ. Лучше всего квадратное.')}
                        </p>
                        <input
                            ref={fileRef}
                            id={inputId}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            data-testid="business-logo-input"
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                if (file) void uploadPhoto(file);
                            }}
                        />
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="outline" isLoading={busy === 'photo'} disabled={busy !== null} onClick={() => fileRef.current?.click()}>
                                {logoUrl
                                    ? t('business.profileSettings.photoChange', 'Заменить фото')
                                    : t('business.profileSettings.photoUpload', 'Загрузить фото')}
                            </Button>
                            {logoUrl ? (
                                <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void removePhoto()}>
                                    {t('business.profileSettings.photoRemove', 'Удалить фото')}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                </div>

                <div className="mt-6 space-y-2">
                    <label htmlFor={`${inputId}-description`} className="type-label block text-[var(--text-primary)]">
                        {t('business.profileSettings.descriptionLabel', 'Описание')}
                    </label>
                    <textarea
                        id={`${inputId}-description`}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        rows={5}
                        placeholder={t('business.profileSettings.descriptionPlaceholder', 'Например: уютный барбершоп в центре Оша, работаем без выходных.')}
                        aria-invalid={tooLong}
                        aria-describedby={`${inputId}-counter`}
                        className="type-body w-full rounded-2xl border border-[var(--border-default)] bg-[var(--surface-base)] px-3 py-2 text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    />
                    <p id={`${inputId}-counter`} className={`type-caption ${tooLong ? 'text-[var(--status-danger)]' : 'text-[var(--text-muted)]'}`} data-testid="business-description-counter">
                        {tooLong
                            ? t('business.profileSettings.descriptionTooLong', 'Описание — не больше 500 символов')
                            : t('business.profileSettings.descriptionCounter', '{count} из {max}')
                                .replace('{count}', String(length))
                                .replace('{max}', String(BUSINESS_DESCRIPTION_MAX))}
                    </p>
                </div>
            </Card>

            <div className="flex justify-end">
                <Button type="submit" isLoading={busy === 'description'} disabled={busy !== null || tooLong || description === savedDescription}>
                    {t('business.profileSettings.descriptionSave', 'Сохранить описание')}
                </Button>
            </div>
        </form>
    );
}
