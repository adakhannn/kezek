'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

type BusinessPageStateProps = {
    kind: 'not-found' | 'unavailable';
    onRetry?: () => void;
};

export default function BusinessPageState({ kind, onRetry }: BusinessPageStateProps) {
    const router = useRouter();
    const { t } = useLanguage();
    const [isOffline, setIsOffline] = useState(false);
    const wasOffline = useRef(false);

    const retry = useCallback(() => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            wasOffline.current = true;
            setIsOffline(true);
            return;
        }

        // Boundary reset alone replays a cached server failure. Refresh its payload too.
        wasOffline.current = false;
        setIsOffline(false);
        startTransition(() => {
            router.refresh();
            onRetry?.();
        });
    }, [onRetry, router]);

    useEffect(() => {
        const syncNetworkState = () => {
            const offline = !navigator.onLine;
            setIsOffline(offline);

            if (offline) {
                wasOffline.current = true;
                return;
            }

            if (wasOffline.current) {
                retry();
            }
        };

        syncNetworkState();
        window.addEventListener('offline', syncNetworkState);
        window.addEventListener('online', syncNetworkState);

        return () => {
            window.removeEventListener('offline', syncNetworkState);
            window.removeEventListener('online', syncNetworkState);
        };
    }, [retry]);

    const unavailable = kind === 'unavailable' || isOffline;
    const title = unavailable ? t('business.unavailable.title') : t('business.notFound.title');
    const description = unavailable
        ? t('business.unavailable.description')
        : t('business.notFound.description');

    return (
        <div className="mx-auto flex min-h-[60vh] w-full max-w-[var(--container-lg)] items-center justify-center px-4 py-10">
            <div
                className="w-full max-w-[36rem] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-8 text-center"
                role={unavailable ? 'alert' : undefined}
            >
                <h1 className="text-[1.375rem] font-bold leading-7 text-[var(--text-primary)]">{title}</h1>
                <p className="type-body mt-3 text-[var(--text-secondary)]">{description}</p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                    <Button type="button" onClick={retry}>
                        {t('business.unavailable.retry')}
                    </Button>
                    <Link
                        href="/"
                        className={buttonStyles({ variant: 'outline' })}
                    >
                        {t('business.unavailable.catalog')}
                    </Link>
                </div>
            </div>
        </div>
    );
}
