'use client';

import type { Copy } from './useCopy';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';

/** «Скопировать» under a text; it answers on the button itself and aloud. */
export function CopyButton({ copy, text, about, primary = false }: { copy: Copy; text: string; /** Which text: the buttons of a page are alike. */ about: string; primary?: boolean }) {
    const { t } = useLanguage();
    const label = t(copy.copied(text) ? 'share.copied' : 'dashboard.bookingLink.copy');
    return (
        <>
            <Button type="button" size={primary ? 'md' : 'sm'} variant={primary ? 'primary' : 'outline'} aria-label={`${label}: ${about}`} onClick={() => void copy.copy(text)}>
                {label}
            </Button>
            <span role="status" aria-live="polite" className={copy.failed(text) ? 'type-caption w-full text-[var(--status-danger-text)]' : 'sr-only'}>
                {copy.copied(text) ? t('share.copied') : copy.failed(text) ? t('share.copyFailed') : null}
            </span>
        </>
    );
}
