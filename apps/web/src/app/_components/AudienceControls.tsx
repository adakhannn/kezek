'use client';

import { CLIENT_AUDIENCES, otherAudience, type ClientAudience } from '@shared-client/audience';
import { audienceTintSide } from '@shared-client/audienceTint';
import { clsx } from 'clsx';
import { useCallback, useEffect, useState } from 'react';

import { useLanguage } from './i18n/LanguageProvider';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { readAudienceCookie, writeAudienceCookie } from '@/lib/audienceCookie';
import { logWarn } from '@/lib/log';

/**
 * «Для кого» on the website (docs/AUDIENCE_SPLIT.md): the choice, the switch «Женщинам / Мужчинам / Всем» of the map and
 * of a business page, and the empty states (the home page has its own button, home/AudienceMenu). The choice goes
 * into the kezek_audience cookie and, for a signed-in client, into the profile (POST /api/profile/audience); server
 * pages read it on the next render.
 */

type ChoiceOptions = {
    initial: ClientAudience | null;
    signedIn: boolean;
    /** Called after the choice is saved (a server page refreshes itself); null = «Всем». */
    onChanged?: (value: ClientAudience | null) => void;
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

    // A signed-in client's profile wins over this browser's cookie: keep the cookie on the same choice, so it stays after signing out
    // on this device. No side for them while the cookie names one is «Всем» of the profile: an empty one would have taken that side.
    useEffect(() => {
        if (!signedIn) return;
        const cookieSide = readAudienceCookie();
        if (initial ? cookieSide !== initial : cookieSide) writeAudienceCookie(initial ?? 'all');
    }, [initial, signedIn]);

    /** A side, or null for «Всем», which the cookie and the profile keep as `all`: a choice, not the lack of one. */
    const choose = useCallback(async (value: ClientAudience | null) => {
        const previous = audience;
        const previousCookie = readAudienceCookie();
        setAudience(value);
        setFailed(false);
        writeAudienceCookie(value ?? 'all');
        if (signedIn) {
            setSaving(true);
            try {
                const response = await fetch('/api/profile/audience', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ audience: value ?? 'all' }),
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

type Option = ClientAudience | 'all';
const OPTIONS: readonly Option[] = [...CLIENT_AUDIENCES, 'all'];
const OPTION_KEYS = { women: 'audience.option.women', men: 'audience.option.men', all: 'audience.option.all' } as const;

/** The two sides and «Всем» (null), which is also the state before any choice. */
export function AudienceSwitch({
    value,
    onChange,
    disabled,
    className,
}: {
    value: ClientAudience | null;
    onChange: (value: ClientAudience | null) => void;
    disabled?: boolean;
    className?: string;
}) {
    const { t } = useLanguage();
    return (
        <div
            role="group"
            aria-label={t('audience.switch.label')}
            data-testid="audience-switch"
            data-audience-tint={audienceTintSide(value) ?? undefined}
            className={clsx('kz-audience-switch inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--surface-raised)] p-1', className)}
        >
            {OPTIONS.map((option) => {
                const active = option === (value ?? 'all');
                return (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={active}
                        disabled={disabled}
                        data-audience={option}
                        onClick={() => { if (!active) onChange(option === 'all' ? null : option); }}
                        className={clsx(
                            // 36 px segments (client design §4.1); the transparent band keeps a 44 px target.
                            "kz-select relative inline-flex min-h-9 flex-1 items-center justify-center whitespace-nowrap rounded-full px-2 text-sm font-medium before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60 min-[360px]:px-3 sm:px-4",
                            active
                                ? 'bg-[var(--accent-fill)] text-[var(--accent-on-fill)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                        )}
                    >
                        {t(OPTION_KEYS[option])}
                    </button>
                );
            })}
        </div>
    );
}

/** «Для мужчин здесь пока ничего нет» with the ways out: the other side, or everything («Показать все», null). */
export function AudienceEmptyState({
    audience,
    onSwitch,
    compact,
}: {
    audience: ClientAudience;
    onSwitch: (value: ClientAudience | null) => void;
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
                secondaryAction={<Button variant="ghost" data-audience="all" onClick={() => onSwitch(null)}>{t('audience.empty.showAll')}</Button>}
            />
        </div>
    );
}

/**
 * The business page when the salon has nothing for the client's side: «Этот салон — для мужчин» and
 * «Показать услуги для мужчин», which switches the side.
 */
export function AudienceSalonHint({ side, onSwitch }: { side: ClientAudience; onSwitch: (value: ClientAudience) => void }) {
    const { t } = useLanguage();
    return (
        <Card tone="client" variant="default" padding="md" data-testid="audience-salon-hint" className="space-y-3">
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
