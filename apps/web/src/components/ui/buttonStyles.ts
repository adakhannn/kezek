import { clsx } from 'clsx';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonStyleOptions {
    variant?: ButtonVariant;
    size?: ButtonSize;
    fullWidth?: boolean;
    className?: string;
}

// Direction C «Ритм» (client design §3.9): radius 12, 15/20 semibold, no shadows. Press scales to
// 0.97 and springs back; the global :focus-visible ink ring marks keyboard focus.
const baseStyles =
    'kz-press kz-press-button inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold ' +
    'focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

const variants: Record<ButtonVariant, string> = {
    // The one ink button of a screen.
    primary:
        'bg-[var(--ink-fill)] text-[var(--on-ink)] hover:bg-[var(--ink-fill-pressed)] active:bg-[var(--ink-fill-pressed)]',
    // Outline: surface with a 1 px hairline-strong ring, ink text.
    secondary:
        'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-default)] ' +
        'hover:bg-[var(--surface-raised)] active:bg-[var(--surface-raised)]',
    outline:
        'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-default)] ' +
        'hover:bg-[var(--surface-raised)] active:bg-[var(--surface-raised)]',
    // Ghost: ink text, no ring.
    ghost:
        'bg-transparent text-[var(--text-primary)] hover:bg-[var(--surface-raised)] active:bg-[var(--surface-raised)]',
    danger:
        'bg-[var(--status-danger)] text-[var(--text-inverse)] ' +
        'hover:bg-[color:color-mix(in_srgb,var(--status-danger)_88%,black)]',
};

// 44 px minimum everywhere (48 in sheets and bars: size lg); sm is for dense staff tables only.
const sizes: Record<ButtonSize, string> = {
    sm: 'min-h-[36px] min-w-[36px] px-3 py-1.5 text-sm leading-5',
    md: 'min-h-[44px] min-w-[44px] px-4 py-2.5 text-[15px] leading-5',
    lg: 'min-h-[48px] min-w-[48px] px-5 py-3 text-[15px] leading-5',
};

export function buttonStyles({
    variant = 'primary',
    size = 'md',
    fullWidth = false,
    className,
}: ButtonStyleOptions = {}) {
    return clsx(baseStyles, variants[variant], sizes[size], fullWidth && 'w-full', className);
}
