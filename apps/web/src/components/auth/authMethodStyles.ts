/**
 * A sign-in method button (client design §4.8): full width, 52 px high, outline, no gradient.
 * The brand shows only in its icon.
 */
export const authMethodClass =
    'motion-interactive flex min-h-[52px] w-full items-center justify-center gap-3 rounded-[var(--radius-control)] ' +
    'border border-[var(--border-default)] bg-[var(--surface-card)] px-4 text-[15px] font-semibold text-[var(--text-primary)] ' +
    'hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ' +
    'disabled:cursor-not-allowed disabled:opacity-50';
