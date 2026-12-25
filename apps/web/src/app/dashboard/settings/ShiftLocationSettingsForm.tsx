'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

/** Radii the owner picks from; the database accepts 50..5000 metres. */
export const SHIFT_OPEN_RADII = [100, 200, 300, 500, 1000] as const;

/**
 * Masters open the day's shift only near their branch (businesses.shift_open_radius_m, 20261208090000):
 * the radius in metres, or off. Branches without coordinates on the map are not checked.
 */
export function ShiftLocationSettingsForm({ bizId, initial }: { bizId: string; initial: number | null }) {
    const { t } = useLanguage();
    const [radius, setRadius] = useState<string>(initial === null ? 'off' : String(initial));
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const options = initial === null || (SHIFT_OPEN_RADII as readonly number[]).includes(initial)
        ? SHIFT_OPEN_RADII : [...SHIFT_OPEN_RADII, initial].sort((a, b) => a - b);

    async function onSubmit(event: React.FormEvent) {
        event.preventDefault();
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/contact-settings', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ shift_open_radius_m: radius === 'off' ? null : Number(radius) }),
            });
            const payload = await response.json();
            if (!response.ok || !payload.ok) {
                setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('business.shiftLocation.saveError', 'Не удалось сохранить настройку.') });
                return;
            }
            setMessage({ variant: 'success', text: t('business.shiftLocation.saved', 'Сохранено.') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('business.contactSettings.networkError') });
        } finally {
            setSaving(false);
        }
    }

    return (
        <form onSubmit={onSubmit} className="space-y-5" data-testid="shift-location-settings">
            {message ? <AlertBanner variant={message.variant} message={message.text} /> : null}
            <Card variant="elevated" padding="lg">
                <div className="mb-5">
                    <h2 className="type-section-title text-[var(--text-primary)]">{t('business.shiftLocation.heading', 'Открытие смены рядом с филиалом')}</h2>
                    <p className="type-body mt-1 text-[var(--text-secondary)]">
                        {t('business.shiftLocation.description', 'Мастер открывает смену в приложении или на сайте только рядом с филиалом, где работает сегодня: по геопозиции телефона. Руководитель может открыть смену за мастера из кабинета без проверки. Филиалы без точки на карте не проверяются.')}
                    </p>
                </div>
                <Select
                    label={t('business.shiftLocation.label', 'Расстояние до филиала')}
                    value={radius}
                    onChange={(event) => setRadius(event.target.value)}
                    helperText={t('business.shiftLocation.hint', 'Учитывается точность GPS телефона (до 150 м).')}
                >
                    {options.map((value) => (
                        <option key={value} value={String(value)}>
                            {t('business.shiftLocation.radius', 'до {value} м').replace('{value}', String(value))}
                        </option>
                    ))}
                    <option value="off">{t('business.shiftLocation.off', 'Не проверять')}</option>
                </Select>
                <div className="mt-4 flex justify-end">
                    <Button type="submit" disabled={saving}>{t('business.shiftLocation.save', 'Сохранить')}</Button>
                </div>
            </Card>
        </form>
    );
}
