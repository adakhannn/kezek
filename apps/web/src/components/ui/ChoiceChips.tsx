'use client';

import { clsx } from 'clsx';

/**
 * The choice chips under the «Время» header (client design §3.6): «**Женская стрижка** 1 ч»,
 * «Любой мастер ▾», «Центр ▾». A chip is 36 px high with a 44 px hit area, radius 8, a hairline
 * ring on the surface; the first part of the text is semibold. A chip with `menu` opens a sheet
 * (the caller decides what it opens) and shows a chevron.
 */
export type ChoiceChip = {
    key: string;
    /** The semibold first part: the service, «2 услуги», the master, the branch. */
    label: string;
    /** Regular text after it, e.g. the duration «1 ч». */
    detail?: string;
    /** Shows the ▾ chevron: the chip opens a sheet. */
    menu?: boolean;
    onPress: () => void;
    /** Full label when the visible text is not enough, e.g. «Мастер: любой мастер, изменить». */
    ariaLabel?: string;
};

type ChoiceChipsProps = {
    chips: ReadonlyArray<ChoiceChip>;
    className?: string;
};

export function ChoiceChips({ chips, className }: ChoiceChipsProps) {
    return (
        <div className={clsx('flex flex-wrap gap-1.5', className)} data-testid="choice-chips">
            {chips.map((chip) => (
                <button
                    key={chip.key}
                    type="button"
                    onClick={chip.onPress}
                    aria-label={chip.ariaLabel}
                    aria-haspopup={chip.menu ? 'dialog' : undefined}
                    data-chip={chip.key}
                    className={clsx(
                        'kz-press kz-press-sm relative inline-flex h-9 max-w-full items-center gap-1 rounded-[var(--radius-chip)] bg-[var(--surface-card)] px-3',
                        'shadow-[inset_0_0_0_1px_var(--border-default)] hover:bg-[var(--surface-raised)]',
                        // 36 px visual height; the transparent band keeps a 44 px target.
                        "before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
                        'kz-type-caption text-[var(--text-primary)]',
                    )}
                >
                    {/* Only the name gives way: a long service name truncates, the duration stays (M6 #8). */}
                    <span className="min-w-0 truncate font-semibold" data-testid="choice-chip-label">{chip.label}</span>
                    {/* The space keeps «Маникюр 1 ч» in the text; a flex row does not draw it. */}
                    {chip.detail ? ' ' : null}
                    {chip.detail ? (
                        <span className="kz-tabular shrink-0 whitespace-nowrap text-[var(--text-secondary)]" data-testid="choice-chip-detail">{chip.detail}</span>
                    ) : null}
                    {chip.menu ? (
                        <svg className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                            <path d="m5.5 7.75 4.5 4.5 4.5-4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                    ) : null}
                </button>
            ))}
        </div>
    );
}
