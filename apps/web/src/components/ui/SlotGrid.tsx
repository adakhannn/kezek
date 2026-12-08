'use client';

import { clsx } from 'clsx';

/**
 * Free times grouped «Утро / День / Вечер» (only non-empty groups): 4 per row on phones, 6 on
 * desktop, 44 px high, tabular numbers. A chosen slot fills with the accent.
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
    className?: string;
};

export function SlotGrid({ groups, selectedKey, onSelect, className }: SlotGridProps) {
    const visible = groups.filter((group) => group.slots.length > 0);
    return (
        <div className={clsx('space-y-4', className)} data-testid="slot-grid">
            {visible.map((group) => (
                <section key={group.key} aria-label={group.label}>
                    <h4 className="mb-2 text-[13px] font-medium leading-[18px] text-[var(--text-secondary)]">{group.label}</h4>
                    <div role="radiogroup" aria-label={group.label} className="grid grid-cols-4 gap-2 lg:grid-cols-6">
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
                                        'kz-press kz-tabular inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] border px-1 text-sm',
                                        selected
                                            ? 'border-transparent bg-[var(--accent-fill)] font-semibold text-[var(--accent-on-fill)]'
                                            : 'border-[var(--border-subtle)] bg-[var(--surface-card)] font-medium text-[var(--text-primary)] hover:border-[var(--selected-border)]',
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
