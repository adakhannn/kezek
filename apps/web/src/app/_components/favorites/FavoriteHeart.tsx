'use client';

import { clsx } from 'clsx';
import { Heart } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';

import { goToFavoriteSignIn, setFavorite, useFavorites, type FavoritesT } from './favoritesStore';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

const HEART_BUTTON = 'kz-press kz-press-sm inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

function HeartGlyph({ filled }: { filled: boolean }) {
    return (
        <Heart
            aria-hidden="true"
            className={clsx('h-5 w-5', filled ? 'text-[var(--status-danger)]' : 'text-[var(--text-secondary)]')}
            fill={filled ? 'currentColor' : 'none'}
            strokeWidth={1.8}
        />
    );
}

/**
 * The heart of one branch (map card, «Лучшие мастера», a single-branch home row, the favorites list).
 * Hidden while the probe runs and whenever the feature is off; signed out it leads to sign-in and the
 * page adds the branch on return (`?fav=`).
 */
export function FavoriteHeart({
    branchId,
    name,
    className,
    testId = 'favorite-heart',
}: {
    branchId: string;
    /** The salon's name for screen readers («Добавить Barber X в избранное»). */
    name?: string;
    className?: string;
    testId?: string;
}) {
    const { t } = useLanguage();
    const favorites = useFavorites();
    if (favorites.status !== 'ready' && favorites.status !== 'anon') return null;
    const active = favorites.status === 'ready' && favorites.ids.has(branchId);
    const label = favorites.status === 'anon'
        ? t('favorites.signIn')
        : name
            ? t(active ? 'favorites.removeA11y' : 'favorites.addA11y').replace('{name}', name)
            : t(active ? 'favorites.remove' : 'favorites.add');

    const onClick = (event: MouseEvent) => {
        // Hearts sit on cards and rows that are links themselves.
        event.preventDefault();
        event.stopPropagation();
        if (favorites.status === 'anon') {
            goToFavoriteSignIn(branchId);
            return;
        }
        void setFavorite(branchId, !active, t as FavoritesT);
    };

    return (
        <button
            type="button"
            onClick={onClick}
            aria-pressed={favorites.status === 'ready' ? active : undefined}
            aria-label={label}
            title={label}
            className={clsx(HEART_BUTTON, 'hover:bg-[var(--surface-raised)]', className)}
            data-testid={testId}
            data-active={active ? 'true' : 'false'}
        >
            <HeartGlyph filled={active} />
        </button>
    );
}

export type FavoriteBranchOption = { id: string; name: string; address?: string | null };

/**
 * The heart of the salon page (CONTRACT §5A): one active branch toggles it; several open a popover
 * «Какой филиал добавить?» with a check per branch. Filled when any branch is a favorite. Signed out,
 * the intent is kept only after a branch was picked.
 */
export function BusinessFavoriteButton({
    branches,
    formatName = (name) => name,
}: {
    branches: FavoriteBranchOption[];
    formatName?: (name: string) => string;
}) {
    // No active branch: nothing to save, and no probe.
    if (branches.length === 0) return null;
    if (branches.length === 1) return <FavoriteHeart branchId={branches[0].id} testId="business-favorite" />;
    return <BranchPickerHeart branches={branches} formatName={formatName} />;
}

function BranchPickerHeart({ branches, formatName }: { branches: FavoriteBranchOption[]; formatName: (name: string) => string }) {
    const { t } = useLanguage();
    const favorites = useFavorites();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const titleId = useId();

    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        const onPointer = (event: PointerEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('pointerdown', onPointer);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('pointerdown', onPointer);
        };
    }, [open]);

    if (favorites.status !== 'ready' && favorites.status !== 'anon') return null;

    const anyActive = favorites.status === 'ready' && branches.some((branch) => favorites.ids.has(branch.id));
    const pick = (branchId: string, on: boolean) => {
        if (favorites.status === 'anon') {
            goToFavoriteSignIn(branchId);
            return;
        }
        void setFavorite(branchId, on, t as FavoritesT);
    };

    return (
        <div ref={rootRef} className="relative">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                aria-haspopup="dialog"
                aria-label={anyActive ? t('favorites.remove') : t('favorites.add')}
                title={t('favorites.pickBranch')}
                className={clsx(HEART_BUTTON, 'hover:bg-[var(--surface-raised)]')}
                data-testid="business-favorite"
                data-active={anyActive ? 'true' : 'false'}
            >
                <HeartGlyph filled={anyActive} />
            </button>
            {open ? (
                <div
                    role="dialog"
                    aria-labelledby={titleId}
                    className="absolute right-0 top-12 z-30 w-72 max-w-[calc(100vw-2rem)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 shadow-[var(--shadow-lg)]"
                    data-testid="favorite-branch-picker"
                >
                    <p id={titleId} className="kz-type-body-strong text-[var(--text-primary)]">{t('favorites.pickBranch')}</p>
                    {favorites.status === 'anon' ? (
                        <p className="kz-type-caption mt-1 text-[var(--text-secondary)]">{t('favorites.signIn')}</p>
                    ) : (
                        <p className="kz-type-caption mt-1 text-[var(--text-secondary)]">{t('favorites.pickBranchHint')}</p>
                    )}
                    <ul className="mt-2 space-y-1">
                        {branches.map((branch) => {
                            const checked = favorites.status === 'ready' && favorites.ids.has(branch.id);
                            return (
                                <li key={branch.id}>
                                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[var(--radius-control)] px-2 py-1.5 hover:bg-[var(--surface-raised)]">
                                        <input
                                            type="checkbox"
                                            className="h-5 w-5 shrink-0 accent-[var(--accent-fill)]"
                                            checked={checked}
                                            onChange={(event) => pick(branch.id, event.target.checked)}
                                            data-testid={`favorite-branch-${branch.id}`}
                                        />
                                        <span className="min-w-0">
                                            <span className="kz-type-body block truncate text-[var(--text-primary)]">{formatName(branch.name)}</span>
                                            {branch.address ? (
                                                <span className="kz-type-caption block truncate text-[var(--text-secondary)]">{branch.address}</span>
                                            ) : null}
                                        </span>
                                    </label>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            ) : null}
        </div>
    );
}
