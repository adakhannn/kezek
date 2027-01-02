'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

export type WalkInQueueSettingsValue = {
    mode: 'off' | 'staff' | 'clients';
    max_waiting: number;
    max_wait_min: number;
    call_timeout_min: number;
    join_radius_m: number | null;
    requires_shift: boolean;
};

/** The bounds of businesses_walk_in_settings_check (20261213090000). */
const LIMITS = {
    maxWaiting: [1, 20],
    maxWaitMin: [15, 480],
    callTimeoutMin: [1, 30],
    joinRadiusM: [50, 5000],
} as const;

function clamp(value: string, [min, max]: readonly [number, number], fallback: number): number {
    const number = Math.round(Number(value));
    return Number.isFinite(number) && value.trim() !== '' ? Math.min(max, Math.max(min, number)) : fallback;
}

/**
 * «Живая очередь» in the business settings (docs/WALK_IN_QUEUE.md §6): who can queue clients and the limits,
 * saved through POST /api/dashboard/contact-settings (walkInQueue). Off by default for every business.
 */
export function WalkInQueueSettingsForm({ bizId, initial }: { bizId: string; initial: WalkInQueueSettingsValue | null }) {
    const { t } = useLanguage();
    if (initial) return <QueueSettingsFields bizId={bizId} initial={initial} />;
    // The settings could not be read: no fields and no «Сохранить», or a save would write «Выключена» over the real mode.
    return (
        <Card variant="elevated" padding="lg" data-testid="walk-in-queue-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('queue.settings.title', 'Живая очередь')}</h2>
            <LoadFailedNotice className="mt-3" title={t('queue.settings.loadError')} message={t('queue.settings.loadErrorHint')} />
        </Card>
    );
}

function QueueSettingsFields({ bizId, initial }: { bizId: string; initial: WalkInQueueSettingsValue }) {
    const { t } = useLanguage();
    const [mode, setMode] = useState(initial.mode);
    const [maxWaiting, setMaxWaiting] = useState(String(initial.max_waiting));
    const [maxWaitMin, setMaxWaitMin] = useState(String(initial.max_wait_min));
    const [callTimeoutMin, setCallTimeoutMin] = useState(String(initial.call_timeout_min));
    const [noRadius, setNoRadius] = useState(initial.join_radius_m === null);
    const [radius, setRadius] = useState(String(initial.join_radius_m ?? 500));
    const financeIsOff = useDashboardSections()?.finance === 'off';
    const [requiresShift, setRequiresShift] = useState(initial.requires_shift);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);

    async function save() {
        const walkInQueue = {
            mode,
            maxWaiting: clamp(maxWaiting, LIMITS.maxWaiting, initial.max_waiting),
            maxWaitMin: clamp(maxWaitMin, LIMITS.maxWaitMin, initial.max_wait_min),
            callTimeoutMin: clamp(callTimeoutMin, LIMITS.callTimeoutMin, initial.call_timeout_min),
            joinRadiusM: noRadius ? null : clamp(radius, LIMITS.joinRadiusM, initial.join_radius_m ?? 500),
            requiresShift,
        };
        setMaxWaiting(String(walkInQueue.maxWaiting));
        setMaxWaitMin(String(walkInQueue.maxWaitMin));
        setCallTimeoutMin(String(walkInQueue.callTimeoutMin));
        if (walkInQueue.joinRadiusM !== null) setRadius(String(walkInQueue.joinRadiusM));
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/dashboard/contact-settings', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ walkInQueue }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
                setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('queue.settings.error', 'Не удалось сохранить. Попробуйте ещё раз.') });
                return;
            }
            setMessage({ variant: 'success', text: t('queue.settings.saved', 'Сохранено') });
            pagesChanged();
        } catch {
            setMessage({ variant: 'danger', text: t('queue.settings.error', 'Не удалось сохранить. Попробуйте ещё раз.') });
        } finally {
            setSaving(false);
        }
    }

    const on = mode !== 'off';

    return (
        <Card id="queue" className="scroll-mt-24" variant="elevated" padding="lg" data-testid="walk-in-queue-settings">
            <h2 className="type-section-title text-[var(--text-primary)]">{t('queue.settings.title', 'Живая очередь')}</h2>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">
                {t('queue.settings.hint')}
            </p>
            <details className="mt-2" data-testid="walk-in-together">
                <summary className="type-label min-h-[44px] cursor-pointer py-3 text-[var(--text-primary)]">{t('queue.settings.together')}</summary>
                <ul className="type-body list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
                    <li>{t('queue.settings.together.free')}</li>
                    <li>{t('queue.settings.together.sooner')}</li>
                    <li>{t('queue.settings.together.later')}</li>
                    <li>{t('queue.settings.together.online')}</li>
                    <li>{t('queue.settings.together.staff')}</li>
                </ul>
            </details>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
                <Select
                    label={t('queue.settings.mode', 'Кто ставит в очередь')}
                    value={mode}
                    onChange={(event) => setMode(event.target.value as WalkInQueueSettingsValue['mode'])}
                    data-testid="walk-in-mode"
                >
                    <option value="off">{t('queue.settings.mode.off', 'Выключена')}</option>
                    <option value="staff">{t('queue.settings.mode.staff', 'Только администратор и мастера')}</option>
                    <option value="clients">{t('queue.settings.mode.clients', 'Администратор, мастера и клиенты')}</option>
                </Select>
                <Input
                    type="number" min={LIMITS.maxWaiting[0]} max={LIMITS.maxWaiting[1]} disabled={!on}
                    label={t('queue.settings.maxWaiting', 'Сколько человек может ждать одного мастера')}
                    value={maxWaiting} onChange={(event) => setMaxWaiting(event.target.value)}
                />
                <Input
                    type="number" min={LIMITS.maxWaitMin[0]} max={LIMITS.maxWaitMin[1]} disabled={!on}
                    label={t('queue.settings.maxWaitMin', 'Максимальное ожидание, минут')}
                    value={maxWaitMin} onChange={(event) => setMaxWaitMin(event.target.value)}
                />
                <Input
                    type="number" min={LIMITS.callTimeoutMin[0]} max={LIMITS.callTimeoutMin[1]} disabled={!on}
                    label={t('queue.settings.callTimeoutMin', 'Через сколько минут после вызова спросить «Не подошёл?»')}
                    value={callTimeoutMin} onChange={(event) => setCallTimeoutMin(event.target.value)}
                />
                <div>
                    <Input
                        type="number" min={LIMITS.joinRadiusM[0]} max={LIMITS.joinRadiusM[1]} disabled={!on || noRadius}
                        label={t('queue.settings.radius', 'Радиус вокруг филиала для клиента, метров')}
                        value={radius} onChange={(event) => setRadius(event.target.value)}
                    />
                    <label className="mt-2 flex min-h-[44px] items-center gap-2">
                        <input type="checkbox" className="h-4 w-4 shrink-0" disabled={!on} checked={noRadius} onChange={(event) => setNoRadius(event.target.checked)} />
                        <span className="type-body">{t('queue.settings.noRadius', 'Не проверять, где клиент')}</span>
                    </label>
                </div>
                {/* Without «Финансы» nobody opens a shift, so the rule does not apply (docs/BUSINESS_SECTIONS.md). */}
                {financeIsOff ? null : <label className="flex min-h-[44px] items-start gap-2 md:col-span-2">
                    <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" disabled={!on} checked={requiresShift} onChange={(event) => setRequiresShift(event.target.checked)} />
                    <span className="type-body">{t('queue.settings.requiresShift', 'Клиент встаёт сам, только когда у мастера открыта смена')}</span>
                </label>}
            </div>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mt-4" /> : null}
            <Button type="button" className="mt-4" isLoading={saving} onClick={() => void save()} data-testid="walk-in-settings-save">
                {t('queue.settings.save', 'Сохранить')}
            </Button>
        </Card>
    );
}
