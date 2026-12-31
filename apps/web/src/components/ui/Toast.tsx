'use client';

import { readingTimeMs } from '@shared-client/readingTime';
import { clsx } from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastProps {
    message: string;
    type?: ToastType;
    /** Without it the notice stays for as long as its text takes to read: at least 5 s, an error 7, never more than 10. */
    duration?: number;
    onClose?: () => void;
}

export function Toast(props: ToastProps) {
    return <ToastInstance key={`${props.type ?? 'info'}:${props.message}`} {...props} />;
}

function ToastInstance({ message, type = 'info', duration = Math.max(type === 'error' ? 7000 : 5000, readingTimeMs(message)), onClose }: ToastProps) {
    const { t } = useLanguage();
    const [phase, setPhase] = useState<'visible' | 'closing'>('visible');

    const onCloseRef = useRef(onClose);
    const closingRef = useRef(false);
    const autoCloseTimer = useRef<number | null>(null);
    const closingTimer = useRef<number | null>(null);

    useLayoutEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    const close = useCallback(() => {
        if (closingRef.current) return;
        closingRef.current = true;
        if (autoCloseTimer.current !== null) window.clearTimeout(autoCloseTimer.current);
        autoCloseTimer.current = null;
        setPhase('closing');
        closingTimer.current = window.setTimeout(() => {
            closingTimer.current = null;
            onCloseRef.current?.();
        }, 300);
    }, []);

    useEffect(() => {
        if (duration > 0 && !closingRef.current) {
            autoCloseTimer.current = window.setTimeout(close, duration);
        }
        return () => {
            if (autoCloseTimer.current !== null) window.clearTimeout(autoCloseTimer.current);
            autoCloseTimer.current = null;
        };
    }, [duration, close]);

    useEffect(() => () => {
        if (closingTimer.current !== null) window.clearTimeout(closingTimer.current);
        closingTimer.current = null;
    }, []);

    // The soft colours are see-through in the dark theme and a message floats over the header: they lie on a solid card.
    const typeStyles = {
        success:
            'bg-[linear-gradient(var(--status-success-soft),var(--status-success-soft))] border-[color:color-mix(in_srgb,var(--status-success)_36%,transparent)] text-[var(--status-success)]',
        error:
            'bg-[linear-gradient(var(--status-danger-soft),var(--status-danger-soft))] border-[color:color-mix(in_srgb,var(--status-danger)_36%,transparent)] text-[var(--status-danger)]',
        warning:
            'bg-[linear-gradient(var(--status-warning-soft),var(--status-warning-soft))] border-[color:color-mix(in_srgb,var(--status-warning)_36%,transparent)] text-[var(--status-warning)]',
        info:
            'bg-[linear-gradient(var(--status-info-soft),var(--status-info-soft))] border-[color:color-mix(in_srgb,var(--status-info)_36%,transparent)] text-[var(--status-info)]',
    };

    const icons = {
        success: (
            <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
        ),
        error: (
            <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
            </svg>
        ),
        warning: (
            <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
            </svg>
        ),
        info: (
            <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
            </svg>
        ),
    };

    const role = type === 'error' ? 'alert' : 'status';
    const ariaLive = type === 'error' ? 'assertive' : 'polite';

    return (
        <div
            role={role}
            aria-live={ariaLive}
            aria-atomic="true"
            className={clsx(
                'motion-toast fixed left-4 right-4 top-4 z-[140] flex sm:left-auto sm:max-w-md items-center gap-3 rounded-[var(--radius-md)] border bg-[var(--surface-elevated)] px-4 py-3 shadow-[var(--shadow-lg)]',
                phase === 'visible'
                    ? 'translate-y-0 opacity-100'
                    : 'translate-y-[var(--motion-toast-distance)] opacity-0',
                typeStyles[type]
            )}
        >
            <div className="flex-shrink-0" aria-hidden="true">{icons[type]}</div>
            <div className="flex-1 text-sm font-medium">{message}</div>
            <button
                onClick={close}
                aria-label={t('common.closeNotification', 'Закрыть уведомление')}
                className="motion-interactive flex-shrink-0 text-current opacity-70 hover:opacity-100"
            >
                <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                    <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
            </button>
        </div>
    );
}

interface ToastContainerProps {
    toasts: Array<{ id: string; message: string; type?: ToastType; duration?: number }>;
    onRemove: (id: string) => void;
}

export function ToastContainer({ toasts, onRemove }: ToastContainerProps) {
    if (toasts.length === 0) return null;

    // In the body, above the sticky header (100) and the dialogs (130): a card that moves on hover would
    // otherwise keep the message inside itself, partly under the header.
    return createPortal(
        <div className="fixed right-4 top-4 z-[140] space-y-2">
            {toasts.map((toast) => (
                <Toast
                    key={toast.id}
                    message={toast.message}
                    type={toast.type}
                    duration={toast.duration}
                    onClose={() => onRemove(toast.id)}
                />
            ))}
        </div>,
        document.body,
    );
}
