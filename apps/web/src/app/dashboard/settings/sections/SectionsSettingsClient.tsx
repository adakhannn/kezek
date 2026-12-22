'use client';

import {
    QUEUE_MODES, financeOffBlocked, sectionSwitchedOn, type FeatureSwitch, type FeatureSwitchState, type QueueMode, type SectionsSettings, type SwitchableSection,
} from '@shared-client/sections';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { FinanceOffBlocked } from '@/app/_components/sections/FinanceOffBlocked';
import { SectionOffDetails } from '@/app/_components/sections/SectionOffDetails';
import { loadSections, saveFeature, saveSection } from '@/app/_components/sections/sectionsClient';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';

type Message = { variant: 'success' | 'danger'; text: string };

/**
 * «Разделы меню» are switched here; «Автоматические функции» are the switches the features already have, changed through
 * their own routes (docs/BUSINESS_SECTIONS.md). Every change is saved at once; switching a section off asks first.
 */
export function SectionsSettingsClient({ bizId }: { bizId: string }) {
    const { t } = useLanguage();
    const router = useRouter();
    const [settings, setSettings] = useState<SectionsSettings | null>(null);
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<Message | null>(null);
    const [closing, setClosing] = useState<SwitchableSection | null>(null);
    const [blocked, setBlocked] = useState(false);
    const [digestOff, setDigestOff] = useState(false);

    const load = useCallback(async () => {
        const result = await loadSections(bizId);
        setFailed(!result.ok);
        if (result.ok) setSettings(result.data);
        return result.ok ? result.data : null;
    }, [bizId]);

    useEffect(() => {
        const timer = setTimeout(() => void load(), 0);
        return () => clearTimeout(timer);
    }, [load]);

    if (failed && !settings) return <LoadFailedNotice message={t('sections.loadError')} onRetry={() => void load()} />;
    if (!settings) return <Skeleton className="h-64 w-full" />;

    const digests = settings.features.filter((feature) => (feature.key === 'digest_email' || feature.key === 'digest_push') && 'on' in feature && feature.on);

    async function change(action: () => Promise<{ ok: true; stored?: SectionsSettings } | { ok: false; message: string | null }>, section?: SwitchableSection) {
        setSaving(true);
        setMessage(null);
        const result = await action();
        if (result.ok) {
            // Said as soon as the server confirmed it: the owner must not wait for another read to learn that it was saved.
            setMessage({ variant: 'success', text: t('sections.saved') });
            if (result.stored) setSettings(result.stored);
            else await load();
            return setSaving(false);
        }
        // Read back: the screen shows what is stored, also after a half-finished change.
        const stored = await load();
        setSaving(false);
        // A shift opened or a debt appeared after the screen was read: the same reasons as before the question.
        if (section === 'finance' && financeOffBlocked(stored?.finance ?? null)) return setBlocked(true);
        setMessage({ variant: 'danger', text: result.message ?? t('sections.saveError') });
    }

    function switchSection(section: SwitchableSection, on: boolean, stopDigest = false) {
        return change(async () => {
            const result = await saveSection(bizId, section, on);
            if (!result.ok) return result;
            // The menu is drawn by the server layout.
            router.refresh();
            if (!stopDigest) return { ok: true, stored: result.data };
            for (const digest of digests) {
                const stopped = await saveFeature(bizId, digest.key, false);
                if (!stopped.ok) return stopped;
            }
            return { ok: true };
        }, on ? undefined : section);
    }

    const switchFeature = (key: FeatureSwitch, value: boolean | QueueMode) => change(() => saveFeature(bizId, key, value));

    return (
        <div className="space-y-6" data-testid="sections-settings">
            {message ? <AlertBanner variant={message.variant} message={message.text} compact /> : null}
            <Group title={t('sections.groupMenu')} hint={t('sections.groupMenuHint')}>
                {settings.sections.map(({ key, state }) => (
                    <SwitchRow
                        key={key} id={key} label={t(`sections.${key}`)} hint={t(`sections.${key}Hint`)}
                        on={sectionSwitchedOn(state)} disabled={saving}
                        note={state === 'locked' ? <PlanNote text={t('sections.block.not_in_plan')} link={t('sections.billing')} />
                            : state === 'closing' ? <p className="type-caption mt-1 text-[var(--text-muted)]" data-testid="section-closing-note">{t('sections.closing.note')}</p> : null}
                        onChange={(on) => {
                            if (on) void switchSection(key, true);
                            else if (key === 'finance' && financeOffBlocked(settings.finance)) setBlocked(true);
                            else { setDigestOff(false); setClosing(key); }
                        }}
                    />
                ))}
            </Group>
            <Group title={t('sections.groupFeatures')} hint={t('sections.groupFeaturesHint')}>
                {settings.features.map((feature) => (feature.key === 'walk_in_queue' ? (
                    <div key={feature.key} className="flex flex-col gap-2 py-4" data-testid="section-row-walk_in_queue">
                        <RowText label={t('sections.walk_in_queue')} hint={t('sections.walk_in_queueHint')} />
                        <Select aria-label={t('sections.walk_in_queue')} value={feature.mode} disabled={saving}
                            onChange={(event) => void switchFeature('walk_in_queue', event.target.value as QueueMode)}>
                            {QUEUE_MODES.map((mode) => <option key={mode} value={mode}>{t(`sections.queue.${mode}`)}</option>)}
                        </Select>
                    </div>
                ) : (
                    <SwitchRow
                        key={feature.key} id={feature.key} label={t(`sections.${feature.key}`)} hint={t(`sections.${feature.key}Hint`)}
                        on={feature.on} disabled={saving || (!feature.on && feature.block !== undefined)}
                        note={<BlockNote feature={feature} />}
                        onChange={(on) => void switchFeature(feature.key, on)}
                    />
                )))}
            </Group>
            <FinanceOffBlocked open={blocked} finance={settings.finance} links onClose={() => setBlocked(false)} />
            <ConfirmDialog
                open={closing !== null}
                title={closing ? t('sections.off.title').replace('{name}', t(`sections.${closing}`)) : ''}
                message={closing ? (
                    <div className="type-body space-y-3 text-[var(--text-secondary)]">
                        <SectionOffDetails section={closing} obligations={settings.obligations} suppliesPending={settings.supplies_pending} finance={settings.finance} />
                        {closing === 'reports' && digests.length > 0 ? (
                            <label className="flex min-h-11 items-center gap-3 text-[var(--text-primary)]">
                                <input type="checkbox" className="h-5 w-5" checked={digestOff} onChange={(event) => setDigestOff(event.target.checked)} data-testid="sections-digest-off" />
                                {t('sections.off.digest')}
                            </label>
                        ) : null}
                        <p>{t('sections.off.price')}</p>
                    </div>
                ) : undefined}
                confirmLabel={t('sections.turnOff')}
                cancelLabel={t('common.cancel')}
                onClose={() => setClosing(null)}
                onConfirm={() => {
                    if (!closing) return;
                    setClosing(null);
                    void switchSection(closing, false, closing === 'reports' && digestOff);
                }}
            />
        </div>
    );
}

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
    return (
        <Card variant="elevated" padding="lg">
            <h2 className="type-section-title text-[var(--text-primary)]">{title}</h2>
            <p className="type-caption mt-1 text-[var(--text-secondary)]">{hint}</p>
            <div className="mt-2 divide-y divide-[var(--border-subtle)]">{children}</div>
        </Card>
    );
}

function RowText({ label, hint }: { label: string; hint: string }) {
    return (
        <span className="min-w-0 space-y-0.5">
            <span className="type-label block text-[var(--text-primary)]">{label}</span>
            <span className="type-caption block text-[var(--text-secondary)]">{hint}</span>
        </span>
    );
}

function SwitchRow({ id, label, hint, on, disabled, note, onChange }: {
    id: string; label: string; hint: string; on: boolean; disabled: boolean; note: ReactNode; onChange: (on: boolean) => void;
}) {
    return (
        <div className="py-4" data-testid={`section-row-${id}`}>
            <label className="flex min-h-11 cursor-pointer items-start justify-between gap-4">
                <RowText label={label} hint={hint} />
                <input type="checkbox" role="switch" className="mt-1 h-6 w-11 shrink-0 cursor-pointer accent-[var(--ink-fill)]"
                    aria-label={label} checked={on} aria-checked={on} disabled={disabled} onChange={(event) => onChange(event.target.checked)} data-testid={`section-switch-${id}`} />
            </label>
            {note}
        </div>
    );
}

function BlockNote({ feature }: { feature: Extract<FeatureSwitchState, { on: boolean }> }) {
    const { t } = useLanguage();
    if (!feature.block) return null;
    return feature.block === 'not_in_plan'
        ? <PlanNote text={t('sections.block.not_in_plan')} link={t('sections.billing')} />
        : <p className="type-caption mt-1 text-[var(--text-muted)]">{t('sections.block.not_connected')}</p>;
}

function PlanNote({ text, link }: { text: string; link: string }) {
    return (
        <p className="type-caption mt-1 text-[var(--text-muted)]">
            {text} <Link href="/dashboard/billing" className="underline">{link}</Link>
        </p>
    );
}
