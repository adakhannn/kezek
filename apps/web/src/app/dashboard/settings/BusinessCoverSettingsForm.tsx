'use client';

import { useId, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { BUSINESS_COVER_MAX_BYTES, isBusinessLogoType } from '@/lib/businessProfile';
import { prepareCoverFile } from '@/lib/coverImage';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type Message = { variant: 'success' | 'danger'; text: string } | null;

function errorText(payload: unknown, fallback: string): string {
    const body = payload as { message?: unknown; error?: { message?: unknown } } | null;
    if (typeof body?.message === 'string') return body.message;
    if (typeof body?.error?.message === 'string') return body.error.message;
    return fallback;
}

/**
 * The salon cover (20261221090000_business_cover): one wide photo shown at the top of /b/{slug}, in the
 * catalog and in the app. Upload, preview, replace and remove through POST/DELETE
 * /api/dashboard/business-cover (the server writes the storage). A large photo is scaled down in the
 * browser first; it is never cropped, the preview shows the 16:9 frame clients see.
 * The app has the same block (apps/mobile BusinessCoverForm).
 */
export function BusinessCoverSettingsForm({ bizId, initial }: { bizId: string; initial: string | null }) {
    const { t } = useLanguage();
    const inputId = useId();
    const fileRef = useRef<HTMLInputElement>(null);
    const [coverUrl, setCoverUrl] = useState(initial);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<Message>(null);
    const saveError = t('business.profileSettings.saveError');

    async function upload(original: File) {
        setMessage(null);
        if (!isBusinessLogoType(original.type)) {
            setMessage({ variant: 'danger', text: t('business.coverSettings.wrongType') });
            return;
        }
        setBusy(true);
        try {
            const file = await prepareCoverFile(original);
            if (file.size > BUSINESS_COVER_MAX_BYTES) {
                setMessage({ variant: 'danger', text: t('business.coverSettings.tooLarge') });
                return;
            }
            const form = new FormData();
            form.append('file', file);
            const response = await fetch('/api/dashboard/business-cover', { method: 'POST', headers: bizHeaders(bizId), body: form });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok) {
                setMessage({ variant: 'danger', text: errorText(payload, saveError) });
                return;
            }
            setCoverUrl(payload.data?.cover_url ?? null);
            setMessage({ variant: 'success', text: t('business.coverSettings.saved') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setBusy(false);
            if (fileRef.current) fileRef.current.value = '';
        }
    }

    async function remove() {
        setMessage(null);
        setBusy(true);
        try {
            const response = await fetch('/api/dashboard/business-cover', { method: 'DELETE', headers: bizHeaders(bizId) });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok) {
                setMessage({ variant: 'danger', text: errorText(payload, saveError) });
                return;
            }
            setCoverUrl(null);
            setMessage({ variant: 'success', text: t('business.coverSettings.removed') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="space-y-5" data-testid="business-cover-settings">
            {message ? <AlertBanner variant={message.variant} message={message.text} /> : null}

            <Card variant="elevated" padding="lg">
                <div className="mb-5">
                    <h2 className="type-section-title text-[var(--text-primary)]">{t('business.coverSettings.heading')}</h2>
                    <p className="type-body mt-1 text-[var(--text-secondary)]">{t('business.coverSettings.intro')}</p>
                </div>

                <div className="relative aspect-video w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-emphasis)]">
                    {coverUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a public storage URL of any size
                        <img
                            src={displayAvatarUrl(coverUrl)}
                            alt={t('business.coverSettings.alt')}
                            className="h-full w-full object-cover object-center"
                            data-testid="business-cover-preview"
                        />
                    ) : (
                        <span className="type-body absolute inset-0 flex items-center justify-center text-[var(--text-muted)]">
                            {t('business.coverSettings.empty')}
                        </span>
                    )}
                </div>

                <div className="mt-4 space-y-2">
                    <label htmlFor={inputId} className="sr-only">{t('business.coverSettings.upload')}</label>
                    <p className="type-caption text-[var(--text-secondary)]">{t('business.coverSettings.hint')}</p>
                    <input
                        ref={fileRef}
                        id={inputId}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        data-testid="business-cover-input"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void upload(file);
                        }}
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" isLoading={busy} disabled={busy} onClick={() => fileRef.current?.click()}>
                            {coverUrl ? t('business.coverSettings.change') : t('business.coverSettings.upload')}
                        </Button>
                        {coverUrl ? (
                            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void remove()}>
                                {t('business.coverSettings.remove')}
                            </Button>
                        ) : null}
                    </div>
                </div>
            </Card>
        </div>
    );
}
