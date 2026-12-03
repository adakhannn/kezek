'use client';

import { CLIENT_AUDIENCES, otherAudience, type ClientAudience } from '@shared-client/audience';
import { clsx } from 'clsx';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { useLanguage } from './i18n/LanguageProvider';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { readAudienceCookie, writeAudienceCookie } from '@/lib/audienceCookie';
import { logWarn } from '@/lib/log';

/**
 * «Для кого» on the website (docs/AUDIENCE_SPLIT.md): the switch «Женщинам / Мужчинам», the first-visit
 * card and the empty states. The choice goes into the kezek_audience cookie and, for a signed-in client,
 * into the profile (POST /api/profile/audience); server pages read it on the next render.
 */

type ChoiceOptions = {
    initial: ClientAudience | null;
    signedIn: boolean;
    /** Called after the choice is saved (a server page refreshes itself). */
    onChanged?: (value: ClientAudience) => void;
};

export function useAudienceChoice({ initial, signedIn, onChanged }: ChoiceOptions) {
    const [audience, setAudience] = useState<ClientAudience | null>(initial);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    // A refreshed server page (or another control on it) brings a new value: follow it.
    const [previousInitial, setPreviousInitial] = useState(initial);
    if (initial !== previousInitial) {
        setPreviousInitial(initial);
        setAudience(initial);
    }

    // A signed-in client's profile wins over this browser's cookie: keep the cookie on the same side,
    // so the choice stays after signing out on this device.
    useEffect(() => {
        if (initial && readAudienceCookie() !== initial) writeAudienceCookie(initial);
    }, [initial]);

    const choose = useCallback(async (value: ClientAudience) => {
        const previous = audience;
        const previousCookie = readAudienceCookie();
        setAudience(value);
        setFailed(false);
        writeAudienceCookie(value);
        if (signedIn) {
            setSaving(true);
            try {
                const response = await fetch('/api/profile/audience', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ audience: value }),
                });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
            } catch (error) {
                // The profile wins on the next server render, so a half-saved switch would flip back on
                // its own: undo it now and say so, without refreshing the page.
                logWarn('Audience', 'Could not save the audience choice to the profile', error);
                setAudience(previous);
                writeAudienceCookie(previousCookie);
                setFailed(true);
                return;
            } finally {
                setSaving(false);
            }
        }
        onChanged?.(value);
    }, [audience, onChanged, signedIn]);

    return { audience, choose, saving, failed };
}

/** For server-rendered pages: saves the choice and re-renders the page with it. */
export function useRefreshingAudienceChoice(initial: ClientAudience | null, signedIn: boolean) {
    const router = useRouter();
    const onChanged = useCallback(() => router.refresh(), [router]);
    return useAudienceChoice({ initial, signedIn, onChanged });
}

export function AudienceSwitch({
    value,
    onChange,
    disabled,
    className,
}: {
    value: ClientAudience | null;
    onChange: (value: ClientAudience) => void;
    disabled?: boolean;
    className?: string;
}) {
    const { t } = useLanguage();
    return (
        <div
            role="group"
            aria-label={t('audience.switch.label')}
            data-testid="audience-switch"
            className={clsx('inline-flex max-w-full gap-1 rounded-[var(--radius-lg)] bg-[var(--surface-emphasis)] p-1', className)}
        >
            {CLIENT_AUDIENCES.map((option) => {
                const active = option === value;
                return (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={active}
                        disabled={disabled}
                        data-audience={option}
                        onClick={() => { if (!active) onChange(option); }}
                        className={clsx(
                            'motion-interactive inline-flex min-h-[40px] flex-1 items-center justify-center rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium disabled:opacity-60',
                            active
                                ? 'bg-[var(--surface-card)] text-[var(--accent-primary)] shadow-[var(--shadow-sm)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                        )}
                    >
                        {t(option === 'women' ? 'audience.option.women' : 'audience.option.men')}
                    </button>
                );
            })}
        </div>
    );
}

function SaveFailedNote({ failed }: { failed: boolean }) {
    const { t } = useLanguage();
    if (!failed) return null;
    return <p role="alert" className="type-caption text-[var(--status-danger)]">{t('audience.saveError')}</p>;
}

/**
 * Above the catalog: the first-visit card «Кому подбираем салоны?» until the client picks a side, then
 * the switch. The catalog shows everything until then.
 */
export function AudienceCatalogBar({ initial, signedIn }: { initial: ClientAudience | null; signedIn: boolean }) {
    const { t } = useLanguage();
    const { audience, choose, saving, failed } = useRefreshingAudienceChoice(initial, signedIn);

    if (!audience) {
        return (
            <Card variant="default" padding="md" data-testid="audience-prompt" className="space-y-3">
                <div>
                    <h2 className="type-section-title text-[var(--text-primary)]">{t('audience.prompt.title')}</h2>
                    <p className="type-body mt-1 text-[var(--text-secondary)]">{t('audience.prompt.description')}</p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:flex">
                    {CLIENT_AUDIENCES.map((option) => (
                        <Button
                            key={option}
                            variant="outline"
                            disabled={saving}
                            data-audience={option}
                            onClick={() => void choose(option)}
                        >
                            {t(option === 'women' ? 'audience.option.women' : 'audience.option.men')}
                        </Button>
                    ))}
                </div>
                <SaveFailedNote failed={failed} />
            </Card>
        );
    }

    return (
        <div className="space-y-1">
            <AudienceSwitch value={audience} onChange={(value) => void choose(value)} disabled={saving} className="w-full sm:w-auto" />
            <SaveFailedNote failed={failed} />
        </div>
    );
}

/** «Для мужчин здесь пока нет салонов» with a button that switches to the other side. */
export function AudienceEmptyState({
    audience,
    onSwitch,
    compact,
}: {
    audience: ClientAudience;
    onSwitch: (value: ClientAudience) => void;
    compact?: boolean;
}) {
    const { t } = useLanguage();
    const other = otherAudience(audience);
    return (
        <div data-testid="audience-empty">
            <EmptyState
                compact={compact}
                title={t(audience === 'women' ? 'audience.empty.women' : 'audience.empty.men')}
                action={
                    <Button variant="outline" data-audience={other} onClick={() => onSwitch(other)}>
                        {t(other === 'women' ? 'audience.empty.showWomen' : 'audience.empty.showMen')}
                    </Button>
                }
            />
        </div>
    );
}

/** The catalog's empty result for a chosen side, on a server-rendered page. */
export function AudienceCatalogEmpty({ audience, signedIn }: { audience: ClientAudience; signedIn: boolean }) {
    const { choose } = useRefreshingAudienceChoice(audience, signedIn);
    return <AudienceEmptyState audience={audience} onSwitch={(value) => void choose(value)} />;
}

/**
 * The business page when the salon has nothing for the client's side: «Этот салон — для мужчин» and
 * «Показать услуги для мужчин», which switches the side.
 */
export function AudienceSalonHint({ side, onSwitch }: { side: ClientAudience; onSwitch: (value: ClientAudience) => void }) {
    const { t } = useLanguage();
    return (
        <Card variant="default" padding="md" data-testid="audience-salon-hint" className="space-y-3">
            <div>
                <h3 className="type-section-title text-[var(--text-primary)]">
                    {t(side === 'women' ? 'audience.salon.women' : 'audience.salon.men')}
                </h3>
                <p className="type-body mt-1 text-[var(--text-secondary)]">{t('audience.salon.description')}</p>
            </div>
            <Button variant="outline" data-audience={side} onClick={() => onSwitch(side)}>
                {t(side === 'women' ? 'audience.salon.showWomen' : 'audience.salon.showMen')}
            </Button>
        </Card>
    );
}
