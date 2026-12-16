'use client';

import type { ClientAudience } from '@shared-client/audience';
import { audienceTintSide } from '@shared-client/audienceTint';
import { clsx } from 'clsx';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';

import { useRefreshingAudienceChoice } from '../AudienceControls';
import { useLanguage } from '../i18n/LanguageProvider';

import { Dialog } from '@/components/ui/Dialog';

type Translate = (key: string, fallback?: string) => string;
type Choice = ClientAudience | 'all';

const CHOICES: readonly Choice[] = ['women', 'men', 'all'];

function choiceLabel(choice: Choice, t: Translate): string {
    return t(choice === 'women' ? 'audience.option.women' : choice === 'men' ? 'audience.option.men' : 'audience.option.all');
}

/**
 * «Для кого» on home C (direction §5.1 item 3): a small ghost dropdown «Женщинам ▾» next to
 * «Что сделаем?» opening a sheet with Женщинам / Мужчинам / Всем. Until the client answers once, the
 * first-visit question «Кому подбираем салоны?» shows its three answers inline instead (`prompt`).
 */
export function useHomeAudience(initial: ClientAudience | null, signedIn: boolean) {
    return useRefreshingAudienceChoice(initial, signedIn);
}

export function AudienceDropdown({
    audience,
    saving,
    onChoose,
}: {
    audience: ClientAudience | null;
    saving: boolean;
    onChoose: (value: ClientAudience | null) => void;
}) {
    const { t } = useLanguage();
    const translate = t as Translate;
    const [open, setOpen] = useState(false);
    const current: Choice = audience ?? 'all';

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                disabled={saving}
                aria-haspopup="dialog"
                aria-label={`${translate('audience.switch.label')}: ${choiceLabel(current, translate)}`}
                data-audience-tint={audienceTintSide(audience) ?? undefined}
                className="kz-audience-menu kz-press kz-press-sm relative -mr-2 inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-chip)] px-2 text-[var(--text-secondary)] before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] hover:text-[var(--text-primary)] disabled:opacity-60"
                data-testid="audience-dropdown"
            >
                <span className="kz-type-callout">{choiceLabel(current, translate)}</span>
                <ChevronDown aria-hidden="true" className="h-4 w-4" strokeWidth={1.8} />
            </button>
            <Dialog open={open} onClose={() => setOpen(false)} title={translate('audience.prompt.title')} variant="sheet" size="sm">
                <div role="radiogroup" aria-label={translate('audience.switch.label')} className="-mx-2 -my-2">
                    {CHOICES.map((choice) => {
                        const selected = choice === current;
                        return (
                            <button
                                key={choice}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                data-audience={choice}
                                onClick={() => {
                                    setOpen(false);
                                    if (!selected) onChoose(choice === 'all' ? null : choice);
                                }}
                                className="kz-select flex min-h-12 w-full items-center justify-between gap-3 rounded-[var(--radius-chip)] px-2 text-left hover:bg-[var(--surface-raised)]"
                            >
                                <span className={clsx('kz-type-body', selected ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-primary)]')}>
                                    {choiceLabel(choice, translate)}
                                </span>
                                {selected ? <Check aria-hidden="true" className="kz-check-pop h-5 w-5 text-[var(--text-primary)]" strokeWidth={2} /> : null}
                            </button>
                        );
                    })}
                </div>
            </Dialog>
        </>
    );
}

/** The first-visit question with its three answers on one line (wraps on narrow screens). */
export function AudiencePrompt({ saving, onChoose }: { saving: boolean; onChoose: (value: ClientAudience | null) => void }) {
    const { t } = useLanguage();
    const translate = t as Translate;
    return (
        <div data-testid="audience-prompt" className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="kz-type-callout text-[var(--text-primary)]">{translate('audience.prompt.title')}</p>
            <div role="group" aria-label={translate('audience.prompt.title')} className="flex flex-wrap gap-1.5">
                {CHOICES.map((choice) => (
                    <button
                        key={choice}
                        type="button"
                        disabled={saving}
                        data-audience={choice}
                        onClick={() => onChoose(choice === 'all' ? null : choice)}
                        className="kz-press kz-press-sm kz-type-callout relative inline-flex h-9 items-center rounded-[var(--radius-chip)] bg-[var(--surface-card)] px-3 text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-default)] before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] disabled:opacity-60"
                    >
                        {choiceLabel(choice, translate)}
                    </button>
                ))}
            </div>
        </div>
    );
}
