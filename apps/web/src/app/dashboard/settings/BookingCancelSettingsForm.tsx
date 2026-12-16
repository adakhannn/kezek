'use client';

import type { BookingCancelSettingDto } from '@shared-client/types';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

const ENDPOINT = '/api/dashboard/booking-cancel-setting';
const OPTIONS = [
    { value: 'managers', label: 'booking.cancelRequest.settingManagers', hint: 'booking.cancelRequest.settingManagersHint' },
    { value: 'masters', label: 'booking.cancelRequest.settingMasters', hint: 'booking.cancelRequest.settingMastersHint' },
] as const;

/** «Кто может отменять записи клиентов» (docs/BOOKING_CANCELLATION.md): saved at once, by the owner only, for the business on screen. */
export function BookingCancelSettingsForm({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const [state, setState] = useState<BookingCancelSettingDto | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    useEffect(() => {
        let active = true;
        void (async () => {
            try {
                const response = await fetch(ENDPOINT, { cache: 'no-store', headers: bizHeaders(bizId) });
                const json = (await response.json()) as BookingCancelSettingDto & { ok?: boolean };
                if (!active) return;
                if (response.ok && json.ok) setState({ cancel_by: json.cancel_by, can_edit: json.can_edit });
                else setLoadFailed(true);
            } catch {
                if (active) setLoadFailed(true);
            }
        })();
        return () => { active = false; };
    }, [bizId]);

    async function save(next: BookingCancelSettingDto['cancel_by']) {
        if (!state || saving || next === state.cancel_by) return;
        const previous = state;
        const failed = (text?: string) => {
            setState(previous);
            setMessage({ variant: 'danger', text: text || t('booking.cancelRequest.settingError', 'Не удалось сохранить настройку.') });
        };
        setState({ ...state, cancel_by: next });
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch(ENDPOINT, { method: 'PUT', headers: { 'content-type': 'application/json', ...bizHeaders(bizId) }, body: JSON.stringify({ cancel_by: next }) });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            if (response.ok && json?.ok) setMessage({ variant: 'success', text: t('booking.cancelRequest.settingSaved', 'Сохранено.') });
            else failed(json?.message);
        } catch {
            failed();
        } finally {
            setSaving(false);
        }
    }

    return (
        <Card variant="elevated" padding="lg" data-testid="booking-cancel-setting">
            <h2 id="booking-cancel-setting-title" className="type-section-title text-[var(--text-primary)]">
                {t('booking.cancelRequest.settingTitle', 'Кто может отменять записи клиентов')}
            </h2>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">
                {t('booking.cancelRequest.settingHint', 'Причину спрашиваем всегда: её увидит клиент. В истории записи видно, кто отменил.')}
            </p>
            {loadFailed ? <AlertBanner variant="danger" message={t('booking.cancelRequest.settingLoadError', 'Не удалось загрузить настройку.')} compact className="mt-3" /> : null}
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-3" /> : null}
            {state ? (
                <div role="radiogroup" aria-labelledby="booking-cancel-setting-title" className="mt-3 space-y-1">
                    {OPTIONS.map((option) => (
                        <label key={option.value} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                            <input
                                type="radio"
                                name="booking-cancel-by"
                                value={option.value}
                                className="mt-0.5 h-5 w-5 shrink-0"
                                checked={state.cancel_by === option.value}
                                disabled={saving || !state.can_edit}
                                onChange={() => void save(option.value)}
                            />
                            <span>
                                <span className="type-label block text-[var(--text-primary)]">{t(option.label)}</span>
                                <span className="type-caption block text-[var(--text-secondary)]">{t(option.hint)}</span>
                            </span>
                        </label>
                    ))}
                    {!state.can_edit ? (
                        <p className="type-caption text-[var(--text-muted)]">{t('booking.cancelRequest.settingOwnerOnly', 'Изменить может только владелец.')}</p>
                    ) : null}
                </div>
            ) : null}
        </Card>
    );
}
