'use client';

import { clsx } from 'clsx';
import { ReactNode, useEffect, useId, useRef } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type DialogProps = {
    open: boolean;
    onClose: () => void;
    title: string;
    description?: string;
    children: ReactNode;
    footer?: ReactNode;
    size?: 'sm' | 'md' | 'lg';
    /**
     * 'sheet' (client design §3.9): below 900 px it rises from the bottom edge, full width, radius 16 on
     * top; from 900 px it is the centred dialog. 'dialog' is always centred.
     */
    variant?: 'dialog' | 'sheet';
    dismissible?: boolean;
    className?: string;
};

const sizeStyles = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
};

/**
 * Sheet widths from 900 px in fixed rem: the theme's `--container-lg/2xl` are 72/96 rem (page
 * containers), so `max-w-lg` / `max-w-2xl` made a desktop sheet ~1150 px wide (W6). Sheets are client
 * panels: 28 / 32 / 36 rem.
 */
const sheetSizeStyles = {
    sm: 'min-[900px]:max-w-[28rem]',
    md: 'min-[900px]:max-w-[32rem]',
    lg: 'min-[900px]:max-w-[36rem]',
};

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** The open dialogs, the last one on top: Escape and Tab belong to it alone, so closing a dialog opened from a sheet keeps the sheet. */
const openDialogs: symbol[] = [];

export function Dialog({
    open,
    onClose,
    title,
    description,
    children,
    footer,
    size = 'md',
    variant = 'dialog',
    dismissible = true,
    className,
}: DialogProps) {
    const { t } = useLanguage();
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const previouslyFocusedRef = useRef<HTMLElement | null>(null);
    const titleId = useId();
    const descriptionId = useId();
    // Parents usually pass an inline onClose, so it changes on every parent render. The effect
    // below reads the latest handlers from refs and runs only when the dialog opens or closes;
    // re-running it moved focus to the first control after each keystroke in a form (FE-01).
    const onCloseRef = useRef(onClose);
    const dismissibleRef = useRef(dismissible);
    useEffect(() => {
        onCloseRef.current = onClose;
        dismissibleRef.current = dismissible;
    });

    useEffect(() => {
        if (!open) return;

        const previousOverflow = document.body.style.overflow;
        previouslyFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        document.body.style.overflow = 'hidden';

        // Initial focus: the first control, else the dialog itself; never taken from a control
        // inside the dialog that already has it.
        const frame = window.requestAnimationFrame(() => {
            const dialog = dialogRef.current;
            if (!dialog || dialog.contains(document.activeElement)) return;
            (dialog.querySelector<HTMLElement>(FOCUSABLE) ?? dialog).focus();
        });

        const self = Symbol('dialog');
        openDialogs.push(self);

        const handleKeyDown = (event: KeyboardEvent) => {
            if (openDialogs[openDialogs.length - 1] !== self) return;
            if (event.key === 'Escape' && dismissibleRef.current) {
                onCloseRef.current();
                return;
            }

            if (event.key !== 'Tab' || !dialogRef.current) return;

            const focusable = dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE);
            if (focusable.length === 0) {
                event.preventDefault();
                dialogRef.current.focus();
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement;

            if (event.shiftKey && active === first) {
                event.preventDefault();
                last.focus();
                return;
            }

            if (!event.shiftKey && active === last) {
                event.preventDefault();
                first.focus();
            }
        };

        window.addEventListener('keydown', handleKeyDown);

        return () => {
            window.cancelAnimationFrame(frame);
            document.body.style.overflow = previousOverflow;
            window.removeEventListener('keydown', handleKeyDown);
            openDialogs.splice(openDialogs.indexOf(self), 1);
            previouslyFocusedRef.current?.focus();
        };
    }, [open]);

    if (!open) return null;

    return (
        <div
            className={clsx(
                // m-0: drawn in place, so a `space-y-*` parent would push the sheet and the scrim up from the bottom edge.
                'kz-fade-in fixed inset-0 z-[130] m-0 flex justify-center bg-[var(--surface-overlay)]',
                variant === 'sheet' ? 'items-end min-[900px]:items-center min-[900px]:p-4' : 'items-center p-4',
            )}
            data-testid="dialog-scrim"
            onClick={() => {
                if (dismissible) onClose();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={description ? descriptionId : undefined}
                ref={dialogRef}
                tabIndex={-1}
                onClick={(event) => event.stopPropagation()}
                className={clsx(
                    'w-full overflow-y-auto border border-[var(--border-subtle)] bg-[var(--surface-card)] focus:outline-none',
                    variant === 'sheet'
                        ? 'kz-sheet-up max-h-[calc(100dvh-1.5rem)] rounded-t-[var(--radius-sheet)] border-b-0 pb-[env(safe-area-inset-bottom)] kz-sheet-responsive min-[900px]:max-h-[calc(100dvh-2rem)] min-[900px]:rounded-[var(--radius-sheet)] min-[900px]:border-b min-[900px]:pb-0'
                        : 'kz-sheet-in max-h-[calc(100dvh-2rem)] rounded-[var(--radius-sheet)]',
                    variant === 'sheet' ? sheetSizeStyles[size] : sizeStyles[size],
                    className,
                )}
            >
                <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
                    <div className="min-w-0">
                        <h3 id={titleId} className="kz-type-headline text-[var(--text-primary)]">
                            {title}
                        </h3>
                        {description ? (
                            <p id={descriptionId} className="type-caption mt-1 text-[var(--text-muted)]">
                                {description}
                            </p>
                        ) : null}
                    </div>
                    {dismissible ? (
                        <button
                            type="button"
                            onClick={onClose}
                            className="kz-press kz-press-sm -m-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
                            aria-label={t('common.closeDialog', 'Закрыть окно')}
                        >
                            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                            </svg>
                        </button>
                    ) : null}
                </div>
                <div className="px-5 py-5">{children}</div>
                {/* The actions stay in view while a long body (a sheet of times) scrolls under them. */}
                {footer ? <div className="sticky bottom-0 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">{footer}</div> : null}
            </div>
        </div>
    );
}
