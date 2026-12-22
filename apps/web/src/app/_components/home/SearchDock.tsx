'use client';

import { clsx } from 'clsx';
import { Map as MapIcon, Search } from 'lucide-react';

import { useLanguage } from '../i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';

type Translate = (key: string, fallback?: string) => string;

/** The field-shaped button that opens the search sheet (direction §3.4). */
export function SearchFieldButton({ query, onOpen, className }: { query: string; onOpen: () => void; className?: string }) {
    const { t } = useLanguage();
    const translate = t as Translate;
    return (
        <button
            type="button"
            onClick={onOpen}
            aria-haspopup="dialog"
            aria-label={query ? `${translate('home.search.dock')}: ${query}` : translate('home.search.dock')}
            className={clsx(
                'kz-press kz-press-button flex h-12 min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-control)] bg-[var(--surface-card)] px-3.5 text-left shadow-[inset_0_0_0_1px_var(--border-default)]',
                className,
            )}
            data-testid="search-field"
        >
            <Search aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.7} />
            <span className={clsx('kz-type-body truncate', query ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]')}>
                {query || translate('home.search.placeholder')}
            </span>
        </button>
    );
}

/**
 * Phones (below 900 px): search docked at the bottom of the screen, in the thumb zone, with the map
 * next to it. It never hides on scroll. After the lists in DOM order.
 */
export function SearchDock({ query, onOpen }: { query: string; onOpen: () => void }) {
    const { t } = useLanguage();
    const translate = t as Translate;
    return (
        <div
            className="sticky bottom-0 z-30 -mx-4 mt-6 flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 sm:-mx-6 sm:px-6 min-[900px]:hidden"
            data-testid="search-dock"
        >
            <SearchFieldButton query={query} onOpen={onOpen} />
            <Link
                href="/map"
                aria-label={translate('home.more.map')}
                title={translate('home.more.map')}
                className="kz-press kz-press-sm inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-default)]"
            >
                <MapIcon aria-hidden="true" className="h-5 w-5" strokeWidth={1.7} />
            </Link>
        </div>
    );
}
