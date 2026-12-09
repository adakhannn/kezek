'use client';

import { clsx } from 'clsx';

/**
 * Free times grouped «Утро / День / Вечер» (client design §3.6; only non-empty groups). Each group is a
 * row: the label in an 86 px column, then a grid of 3 columns on phones and 6 from 700 px, gap 6;
 * groups are separated by a hairline. A slot is 44 px high, radius 8, free time in violet on its soft
 * fill with tabular digits; the chosen slot fills with ink (violet never means "selected").
 */
export type SlotGridSlot = {
    key: string;
    label: string;
    ariaLabel?: string;
    disabled?: boolean;
};

export type SlotGridGroup = {
    key: string;
    label: string;
    slots: ReadonlyArray<SlotGridSlot>;
};

type SlotGridProps = {
    groups: ReadonlyArray<SlotGridGroup>;
    selectedKey: string | null;
    onSelect: (key: string) => void;
    /** `responsive`: 3 columns, 6 from 700 px (a page). `3`: always 3 (a narrow sheet, e.g. the reschedule sheet). */
    columns?: 'responsive' | 3;
    className?: string;
};

export function SlotGrid({ groups, selectedKey, onSelect, columns = 'responsive', className }: SlotGridProps) {
    const visible = groups.filter((group) => group.slots.length > 0);
    return (
        <div className={clsx('divide-y divide-[var(--border-subtle)]', className)} data-testid="slot-grid">
            {visible.map((group) => (
                <section key={group.key} aria-label={group.label} className="grid grid-cols-[86px_minmax(0,1fr)] py-2.5">
                    <h4 className="kz-type-caption pt-3 font-medium text-[var(--text-muted)]">{group.label}</h4>
                    <div role="radiogroup" aria-label={group.label} className={clsx('grid grid-cols-3 gap-1.5', columns === 'responsive' && 'min-[700px]:grid-cols-6')}>
                        {group.slots.map((slot) => {
                            const selected = slot.key === selectedKey;
                            return (
                                <button
                                    key={slot.key}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    aria-label={slot.ariaLabel ?? slot.label}
                                    disabled={slot.disabled}
                                    onClick={() => onSelect(slot.key)}
                                    data-testid="time-slot"
                                    className={clsx(
                                        'kz-press kz-press-sm kz-type-body-strong kz-tabular inline-flex h-11 items-center justify-center rounded-[var(--radius-chip)] px-1',
                                        selected
                                            ? 'bg-[var(--ink-fill)] text-[var(--on-selected)]'
                                            : 'bg-[var(--free-soft)] text-[var(--free)] hover:shadow-[inset_0_0_0_1px_var(--free)]',
                                    )}
                                >
                                    {slot.label}
                                </button>
                            );
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
}

/** «Утро» before 12:00, «День» before 17:00, «Вечер» after; hour in the business's time zone. */
export function slotPartOfDay(hour: number): 'morning' | 'afternoon' | 'evening' {
    if (hour < 12) return 'morning';
    if (hour < 17) return 'afternoon';
    return 'evening';
}
