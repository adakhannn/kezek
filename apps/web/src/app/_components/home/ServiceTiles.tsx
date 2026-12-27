'use client';

import type { SpecialtySlug } from '@shared-client/rankings';
import { clsx } from 'clsx';
import { Eye, Flower2, Hand, Palette, PersonStanding, Scissors, UserRound, type LucideIcon } from 'lucide-react';

import { useLanguage } from '../i18n/LanguageProvider';

import { Skeleton } from '@/components/ui/Skeleton';

/** Outline glyphs matching the app's Ionicons choice (direction §2.5). */
const ICONS: Record<Exclude<SpecialtySlug, 'other'>, LucideIcon> = {
    hair: Scissors,
    barber: UserRound,
    nails: Hand,
    brows_lashes: Eye,
    cosmetology: Flower2,
    massage: PersonStanding,
    makeup: Palette,
};

type Translate = (key: string, fallback?: string) => string;

/**
 * «Что сделаем?» (direction §3.1): one tile per specialty that has a bookable salon for the client's
 * side, 4 to a row. A tile is a toggle: the chosen one fills with ink; tapping it again shows all salons.
 */
/** One tile filters nothing (audit U24); a chosen one stays so it can be turned off. A heading above the tiles asks the same. */
export function showsServiceTiles(slugs: readonly SpecialtySlug[], selected: SpecialtySlug | null): boolean {
    const known = slugs.filter((slug) => slug in ICONS).length;
    return known > 1 || (known === 1 && selected !== null);
}

export function ServiceTiles({
    slugs,
    selected,
    onToggle,
    labelledBy,
    className,
}: {
    slugs: readonly SpecialtySlug[];
    selected: SpecialtySlug | null;
    onToggle: (slug: SpecialtySlug) => void;
    /** Id of the «Что сделаем?» heading that names the group. */
    labelledBy?: string;
    className?: string;
}) {
    const { t } = useLanguage();
    const translate = t as Translate;
    const tiles = slugs.filter((slug): slug is Exclude<SpecialtySlug, 'other'> => slug in ICONS);
    if (!showsServiceTiles(slugs, selected)) return null;

    return (
        <div
            role="group"
            aria-labelledby={labelledBy}
            aria-label={labelledBy ? undefined : translate('home.question')}
            className={clsx('grid grid-cols-4 gap-2', className)}
            data-testid="service-tiles"
        >
            {tiles.map((slug) => {
                const Icon = ICONS[slug];
                const active = slug === selected;
                return (
                    <button
                        key={slug}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onToggle(slug)}
                        data-specialty={slug}
                        className={clsx(
                            'kz-press kz-press-sm flex min-h-[84px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] px-1.5 pb-2.5 pt-3 text-center',
                            active
                                ? 'bg-[var(--ink-fill)] text-[var(--on-ink)]'
                                : 'bg-[var(--surface-card)] text-[var(--text-primary)] hover:shadow-[inset_0_0_0_1px_var(--border-default)]',
                        )}
                    >
                        <Icon aria-hidden="true" className="h-[22px] w-[22px] shrink-0" strokeWidth={1.7} />
                        <span className="kz-type-caption line-clamp-2 font-medium break-words">
                            {translate(`home.specialty.${slug}`)}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

export function ServiceTilesSkeleton({ className }: { className?: string }) {
    return (
        <div className={clsx('grid grid-cols-4 gap-2', className)} aria-hidden="true" data-testid="service-tiles-skeleton">
            {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-[84px] rounded-[var(--radius-card)]" />
            ))}
        </div>
    );
}
