'use client';

import type { SpecialtySlug } from '@shared-client/rankings';
import { History, Search } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import { SalonRow, SalonRowSkeleton } from './SalonRow';
import { ServiceTiles, showsServiceTiles } from './ServiceTiles';
import { homeRow, pushRecentSearch, RECENT_SEARCHES_KEY, RECENT_SEARCHES_MAX, type HomeSalon } from './homeModel';

type Translate = (key: string, fallback?: string) => string;

export const SEARCH_DEBOUNCE_MS = 250;
const RESULTS_LIMIT = 8;
const FOCUSABLE = 'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])';

export function readRecentSearches(): string[] {
    try {
        const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string').slice(0, RECENT_SEARCHES_MAX) : [];
    } catch {
        return [];
    }
}

export function saveRecentSearch(query: string): void {
    try {
        window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(pushRecentSearch(readRecentSearches(), query)));
    } catch {
        // Private mode or a full storage: recents are a convenience.
    }
}

type PublicBusiness = {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    review_avg: number | null;
    review_count: number | null;
    logo_url?: string | null;
    cover_url?: string | null;
};

type Results =
    | { state: 'idle' }
    | { state: 'loading' }
    | { state: 'error' }
    | { state: 'done'; salons: HomeSalon[] };

/**
 * The search sheet of the dock (direction §3.4): the field on top with «Отмена», recent searches and
 * the tiles while it is empty, salons as you type (the catalogue search, 250 ms after the last key).
 * Enter applies the query to the home list. Full height below 900 px, a centred dialog above.
 */
export function SearchSheet({
    open,
    initialQuery,
    audience,
    tiles,
    selectedSpecialty,
    onClose,
    onSubmit,
    onTile,
}: {
    open: boolean;
    initialQuery: string;
    audience: string | null;
    tiles: readonly SpecialtySlug[];
    selectedSpecialty: SpecialtySlug | null;
    onClose: () => void;
    onSubmit: (query: string) => void;
    onTile: (slug: SpecialtySlug) => void;
}) {
    const { t } = useLanguage();
    const translate = t as Translate;
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [query, setQuery] = useState(initialQuery);
    const [recent, setRecent] = useState<string[]>([]);
    const [results, setResults] = useState<Results>({ state: 'idle' });
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setQuery(initialQuery);
            setResults({ state: 'idle' });
        }
    }

    // Opening: recents, autofocus, Escape, the focus trap; closing returns focus to the opener.
    useEffect(() => {
        if (!open) return;
        setRecent(readRecentSearches());
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
                return;
            }
            if (event.key !== 'Tab' || !dialogRef.current) return;
            const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.cancelAnimationFrame(frame);
            window.removeEventListener('keydown', onKeyDown);
            document.body.style.overflow = previousOverflow;
            opener?.focus();
        };
    }, [open, onClose]);

    // Live results, 250 ms after the last key; a newer query cancels the older request.
    const trimmed = query.trim();
    useEffect(() => {
        if (!open || !trimmed) return;
        const controller = new AbortController();
        const timer = window.setTimeout(async () => {
            setResults({ state: 'loading' });
            try {
                const params = new URLSearchParams({ search: trimmed, limit: String(RESULTS_LIMIT) });
                if (audience) params.set('audience', audience);
                const response = await fetch(`/api/mobile/businesses?${params.toString()}`, {
                    signal: controller.signal,
                    credentials: 'omit',
                });
                const body = (await response.json()) as { ok?: boolean; data?: PublicBusiness[] };
                if (!response.ok || !body.ok || !Array.isArray(body.data)) throw new Error(`HTTP ${response.status}`);
                setResults({
                    state: 'done',
                    salons: body.data.map((item) => ({
                        id: item.id,
                        slug: item.slug,
                        name: item.name,
                        address: item.address,
                        review_avg: item.review_avg,
                        review_count: item.review_count ?? 0,
                        logo_url: item.logo_url,
                        cover_url: item.cover_url,
                        branches: [],
                    })),
                });
            } catch (error) {
                if ((error as { name?: string })?.name === 'AbortError') return;
                setResults({ state: 'error' });
            }
        }, SEARCH_DEBOUNCE_MS);
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [open, trimmed, audience]);

    if (!open) return null;

    function submit(value: string) {
        const next = value.trim();
        if (next) saveRecentSearch(next);
        onSubmit(next);
    }

    function onFormSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        submit(query);
    }

    return (
        <div
            className="kz-fade-in fixed inset-0 z-[130] flex items-stretch justify-center bg-[var(--surface-overlay)] min-[900px]:items-start min-[900px]:p-4 min-[900px]:pt-[12vh]"
            onClick={onClose}
            data-testid="search-sheet-scrim"
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={translate('home.search.dock')}
                onClick={(event) => event.stopPropagation()}
                className="kz-sheet-up kz-sheet-responsive flex h-full w-full flex-col overflow-hidden bg-[var(--surface-canvas)] min-[900px]:h-auto min-[900px]:max-h-[76vh] min-[900px]:max-w-xl min-[900px]:rounded-[var(--radius-sheet)] min-[900px]:shadow-[0_24px_64px_-24px_rgba(0,0,0,0.45)]"
                data-testid="search-sheet"
            >
                <form
                    role="search"
                    onSubmit={onFormSubmit}
                    className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-4 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]"
                >
                    <label className="relative flex-1">
                        <span className="sr-only">{translate('home.search.dock')}</span>
                        <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--text-muted)]" strokeWidth={1.7} />
                        <input
                            ref={inputRef}
                            type="search"
                            enterKeyHint="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder={translate('home.search.placeholder')}
                            className="kz-select h-12 w-full rounded-[var(--radius-control)] bg-[var(--surface-card)] pl-11 pr-3 text-base text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-default)] placeholder:text-[var(--text-muted)] [&::-webkit-search-cancel-button]:hidden"
                            data-testid="search-input"
                        />
                    </label>
                    <button
                        type="button"
                        onClick={onClose}
                        className="kz-type-button inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-control)] px-2 text-[var(--accent-text)]"
                    >
                        {translate('home.search.cancel')}
                    </button>
                </form>

                <div className="flex-1 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
                    {!trimmed ? (
                        <div className="space-y-6">
                            {recent.length > 0 ? (
                                <section aria-labelledby="home-search-recent">
                                    <h2 id="home-search-recent" className="kz-type-label mb-1 text-[var(--text-muted)]">{translate('home.search.recent')}</h2>
                                    <ul>
                                        {recent.map((item) => (
                                            <li key={item}>
                                                <button
                                                    type="button"
                                                    onClick={() => submit(item)}
                                                    className="kz-select flex min-h-11 w-full items-center gap-3 rounded-[var(--radius-chip)] px-1 text-left text-[var(--text-primary)] hover:bg-[var(--surface-raised)]"
                                                >
                                                    <History aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.7} />
                                                    <span className="kz-type-body truncate">{item}</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            ) : null}
                            {showsServiceTiles(tiles, selectedSpecialty) ? (
                                <section aria-labelledby="home-search-tiles">
                                    <h2 id="home-search-tiles" className="kz-type-label mb-2 text-[var(--text-muted)]">{translate('home.question')}</h2>
                                    <ServiceTiles slugs={tiles} selected={selectedSpecialty} onToggle={onTile} labelledBy="home-search-tiles" />
                                </section>
                            ) : null}
                            {/* Without recent searches and tiles the sheet would open empty. */}
                            <p className="kz-type-caption text-[var(--text-secondary)]" data-testid="search-example">{translate('home.search.example')}</p>
                        </div>
                    ) : results.state === 'error' ? (
                        <p role="alert" className="kz-type-body py-6 text-center text-[var(--text-secondary)]">
                            {translate('common.loadFailed.title')}
                        </p>
                    ) : results.state === 'done' && results.salons.length === 0 ? (
                        <div className="py-8 text-center" role="status">
                            <p className="kz-type-headline text-[var(--text-primary)]">{translate('home.empty.title')}</p>
                            <p className="kz-type-body mt-1 text-[var(--text-secondary)]">{translate('home.search.hint')}</p>
                        </div>
                    ) : results.state === 'done' ? (
                        <ul className="space-y-2" aria-live="polite" data-testid="search-results">
                            {results.salons.map((salon, index) => (
                                <li key={salon.id}>
                                    <SalonRow row={homeRow(salon, undefined, '')} href={`/b/${salon.slug}`} showStrip={false} index={index} />
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <div className="space-y-2" aria-busy="true">
                            {Array.from({ length: 3 }).map((_, index) => <SalonRowSkeleton key={index} withStrip={false} />)}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
