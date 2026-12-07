'use client';

import { clsx } from 'clsx';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';

import { useLanguage } from './i18n/LanguageProvider';

import { EmptyState } from '@/components/ui/EmptyState';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { publicCategoryLabel } from '@/lib/publicCategoryLabels';

type HomeHeaderProps = {
    q: string;
    cat: string;
    categories: string[];
    categoryLabels?: Record<string, string>;
    totalResults: number;
};

export function buildMarketplaceHref(query: string, category: string): string {
    const params = new URLSearchParams();

    if (query) {
        params.set('q', query);
    }

    if (category) {
        params.set('cat', category);
    }

    const search = params.toString();
    return search ? `/?${search}` : '/';
}

/** The home hero line and the city line under it (client design §4.1). */
export function HomeIntro() {
    const { t } = useLanguage();
    return (
        <div className="space-y-1.5">
            <h1 className="text-[1.875rem] font-bold leading-9 tracking-[-0.02em] text-[var(--text-primary)] sm:text-[2.5rem] sm:leading-[2.75rem]">
                {t('home.title', 'Запишитесь в салон')}
            </h1>
            <p className="text-base leading-6 text-[var(--text-secondary)]">{t('home.subtitle', 'Ош · онлайн, без звонков')}</p>
        </div>
    );
}

/**
 * Search (48 px, raised fill, Enter submits, «×» clears) and the category chips on one scrolling
 * line. Typing updates the catalog after a 500 ms pause.
 */
export function HomeHeader({ q, cat, categories, categoryLabels = {} }: HomeHeaderProps) {
    const { t } = useLanguage();
    const router = useRouter();
    const [query, setQuery] = useState(q);
    // The last query this header sent to the URL. When the page re-renders with it, the user may
    // have typed more in the meantime, so only a different q (back/forward, a link) resets the
    // field; resetting on our own echo dropped the characters typed after the debounce (FE-11).
    const [sentQuery, setSentQuery] = useState<string | null>(null);
    const [previousQ, setPreviousQ] = useState(q);
    if (q !== previousQ) {
        setPreviousQ(q);
        setSentQuery(null);
        if (q !== sentQuery) setQuery(q);
    }

    useEffect(() => {
        const normalizedQuery = query.trim();

        if (normalizedQuery === q) {
            return;
        }

        const timeoutId = window.setTimeout(() => {
            setSentQuery(normalizedQuery);
            router.replace(buildMarketplaceHref(normalizedQuery, cat));
        }, 500);

        return () => window.clearTimeout(timeoutId);
    }, [cat, q, query, router]);

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSentQuery(query.trim());
        router.push(buildMarketplaceHref(query.trim(), cat));
    };

    const chips = [
        { label: t('home.cats.all', 'Все'), value: '' },
        ...categories.map((category) => ({ label: publicCategoryLabel(categoryLabels, category), value: category })),
    ];

    return (
        <div id="marketplace-search" className="space-y-3">
            <form onSubmit={handleSubmit} role="search">
                <div className="relative">
                    <svg
                        className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--text-secondary)]"
                        aria-hidden="true"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M21 21l-5.2-5.2M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z" />
                    </svg>
                    <input
                        name="q"
                        type="text"
                        enterKeyHint="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t('home.search.placeholder', 'Салон, услуга или адрес')}
                        aria-label={t('home.search.ariaLabel', 'Поиск бизнеса или услуги')}
                        className="kz-select h-12 w-full rounded-[var(--radius-control)] border border-transparent bg-[var(--surface-raised)] pl-11 pr-24 text-base text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--focus-ring)] focus:outline-none sm:pr-32"
                    />
                    <div className="absolute inset-y-0 right-1 flex items-center gap-1">
                        {query ? (
                            <button
                                type="button"
                                onClick={() => setQuery('')}
                                aria-label={t('home.search.clear', 'Очистить поиск')}
                                className="kz-select inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                            >
                                <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        ) : null}
                        <span className="hidden sm:block">
                            <button type="submit" className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
                                {t('home.search.submit', 'Найти')}
                            </button>
                        </span>
                    </div>
                </div>
                {cat ? <input type="hidden" name="cat" value={cat} /> : null}
            </form>

            {categories.length > 0 ? (
                <nav
                    aria-label={t('home.cats.title', 'Категории:')}
                    className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
                >
                    {chips.map((item) => {
                        const selected = cat === item.value;
                        return (
                            <Link
                                key={item.value || 'all'}
                                href={buildMarketplaceHref(query.trim(), item.value)}
                                aria-current={selected ? 'page' : undefined}
                                className={clsx(
                                    'kz-press inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium',
                                    selected
                                        ? 'bg-[var(--accent-fill)] text-[var(--accent-on-fill)]'
                                        : 'border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:border-[var(--selected-border)]',
                                )}
                            >
                                {selected ? (
                                    <svg className="h-4 w-4 shrink-0" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor">
                                        <path d="M5 10.5l3.2 3.2L15 7" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                ) : null}
                                {item.label}
                            </Link>
                        );
                    })}
                </nav>
            ) : null}
        </div>
    );
}

export function HomeEmptyState({ q, cat }: { q: string; cat: string }) {
    const { t } = useLanguage();

    return (
        <EmptyState
            title={t('home.empty.title', 'Ничего не нашли')}
            description={
                q || cat
                    ? t('home.empty.filtered', 'Попробуйте другую категорию или уберите фильтр.')
                    : t('home.empty', 'Сейчас в каталоге пока нет доступных бизнесов.')
            }
            action={
                q || cat ? (
                    <Link href="/" className={buttonStyles({ variant: 'outline' })}>
                        {t('home.empty.reset', 'Сбросить фильтры')}
                    </Link>
                ) : undefined
            }
        />
    );
}
