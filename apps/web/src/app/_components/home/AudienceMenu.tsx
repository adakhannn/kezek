'use client';

import type { ClientAudience } from '@shared-client/audience';
import { clsx } from 'clsx';
import { Check, ChevronDown } from 'lucide-react';

import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';

import { Dialog } from '@/components/ui/Dialog';

type Translate = (key: string, fallback?: string) => string;
type Choice = ClientAudience | 'all';

const CHOICES: readonly Choice[] = ['women', 'men', 'all'];

/**
 * «Для кого» on the home page (direction §5.1): the last button of the filters, «Кому: всем», opens a sheet with Женщинам / Мужчинам / Всем.
 * Nobody is asked first: everything is shown until a side is chosen. The button and the sheet are apart, for the button stands on the
 * violet front and the sheet does not.
 */
export function AudienceChip({ audience, disabled, onOpen }: { audience: ClientAudience | null; disabled: boolean; onOpen: () => void }) {
    const { t } = useLanguage();
    return (
        <button
            type="button"
            onClick={onOpen}
            disabled={disabled}
            aria-haspopup="dialog"
            data-on={audience ? 'true' : undefined}
            className={styles.chip}
            data-testid="audience-chip"
        >
            {t(`home.who.${audience ?? 'all'}`)}
            <ChevronDown aria-hidden="true" strokeWidth={1.8} />
        </button>
    );
}

export function AudienceSheet({ open, audience, onClose, onChoose }: {
    open: boolean;
    audience: ClientAudience | null;
    onClose: () => void;
    onChoose: (value: ClientAudience | null) => void;
}) {
    const { t } = useLanguage();
    const translate = t as Translate;
    const current: Choice = audience ?? 'all';
    return (
        <Dialog open={open} onClose={onClose} title={translate('audience.prompt.title')} variant="sheet" size="sm">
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
                                onClose();
                                if (!selected) onChoose(choice === 'all' ? null : choice);
                            }}
                            className="kz-select flex min-h-12 w-full items-center justify-between gap-3 rounded-[var(--radius-chip)] px-2 text-left hover:bg-[var(--surface-raised)]"
                        >
                            <span className={clsx('kz-type-body text-[var(--text-primary)]', selected && 'font-semibold')}>
                                {translate(`audience.option.${choice}`)}
                            </span>
                            {selected ? <Check aria-hidden="true" className="kz-check-pop h-5 w-5 text-[var(--text-primary)]" strokeWidth={2} /> : null}
                        </button>
                    );
                })}
            </div>
        </Dialog>
    );
}
