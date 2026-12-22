'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

type ErrorDisplayProps = {
    error: Error;
    onRetry?: () => void;
    title?: string;
    showDetails?: boolean;
};

/**
 * The route error screen (direction C §5.12): the 404 page's shape — a centred 400 px column on the
 * canvas, a 48 raised circle with the icon, the `title`, one ink2 line, ink «Повторить» and outline
 * «На главную». The raw error text is not shown to clients (it can carry server details); it stays
 * in monitoring and, with `showDetails`, in development.
 */
export function ErrorDisplay({ error, onRetry, title, showDetails = false }: ErrorDisplayProps) {
    const { t } = useLanguage();

    return (
        <div className="mx-auto flex min-h-[60vh] w-full max-w-[25rem] flex-col items-center justify-center px-4 py-12 text-center" data-testid="route-error">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--text-primary)]" aria-hidden="true">
                <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7.5v5M12 16h.01" />
                </svg>
            </span>
            <h1 className="kz-type-title mt-4 text-[var(--text-primary)]">{title || t('error.title', 'Что-то пошло не так')}</h1>
            <p className="kz-type-body mt-2 text-[var(--text-secondary)]">
                {t('error.general.description', 'Произошла неожиданная ошибка. Попробуйте обновить страницу или обратитесь в поддержку.')}
            </p>

            {showDetails ? (
                <div className="mt-6 w-full rounded-[var(--radius-card)] bg-[var(--surface-raised)] p-4 text-left">
                    <p className="kz-type-label mb-2 text-[var(--text-primary)]">{t('error.details', 'Детали ошибки (только в режиме разработки):')}</p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-[var(--text-secondary)]">
                        {error.message}
                        {error.stack ? `\n${error.stack}` : ''}
                    </pre>
                </div>
            ) : null}

            <div className="mt-6 flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
                {onRetry ? (
                    <button type="button" onClick={onRetry} className={buttonStyles({ variant: 'primary', className: 'sm:min-w-40' })}>
                        {t('common.loadFailed.retry', 'Повторить')}
                    </button>
                ) : null}
                <Link href="/" className={buttonStyles({ variant: onRetry ? 'outline' : 'primary', className: 'sm:min-w-40' })}>
                    {t('error.home', 'На главную')}
                </Link>
            </div>
        </div>
    );
}
