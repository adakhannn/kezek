'use client';

import { publicReviewRating } from '@shared-client/reviewRating';
import type { VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';
import type { Ref } from 'react';

import { branchBookingHref } from './branchBookingHref';
import type { MapBranchAvailability } from './mapAvailability';

import { FavoriteHeart } from '@/app/_components/favorites/FavoriteHeart';
import { NearestTimeBlock, nearestStartLabels } from '@/app/_components/home/nearestTime';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { SalonCover } from '@/components/ui/SalonCover';
import { SalonThumb } from '@/components/ui/SalonThumb';
import { Skeleton } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { shortAddress } from '@/lib/shortAddress';

/** One branch of `GET /api/branches/map` (or `/nearby`, with `distanceKm`). */
export type MapBranch = {
    id: string;
    businessId: string;
    businessName: string;
    businessSlug: string | null;
    businessCoverUrl?: string | null;
    businessLogoUrl?: string | null;
    reviewAvg?: number | null;
    reviewCount?: number;
    branchName: string;
    address: string | null;
    lat: number;
    lon: number;
    categoryId: string | null;
    categoryName: string | null;
    distanceKm?: number;
};

type Translate = (key: string, fallback?: string) => string;

/** Directions to the branch (a universal Google Maps link, as «Маршрут» on the booking page). */
export function branchDirectionsHref(branch: Pick<MapBranch, 'lat' | 'lon'>): string {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${branch.lat},${branch.lon}`)}`;
}

/** «★ 4.8» or «Новый салон» (home rows' rule: `publicReviewRating`, one decimal with a dot). */
export function branchRatingText(branch: MapBranch, t: Translate): string {
    const rating = publicReviewRating({ review_avg: branch.reviewAvg ?? null, review_count: branch.reviewCount ?? 0 });
    return rating.kind === 'rated' ? `★ ${rating.label}` : t('home.card.newSalon', 'Новое');
}

function useBranchTexts(branch: MapBranch, availability: MapBranchAvailability | undefined) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const visitLocale = (locale === 'ky' || locale === 'en' ? locale : 'ru') as VisitLocale;
    const nearest = availability?.nearest.kind === 'time' ? nearestStartLabels(availability.nearest, visitLocale, translate) : null;
    const none = availability?.nearest.kind === 'none';
    const promo = Boolean(availability?.hasPromotion);
    const rating = publicReviewRating({ review_avg: branch.reviewAvg ?? null, review_count: branch.reviewCount ?? 0 });
    const distance = branch.distanceKm != null ? `${branch.distanceKm.toFixed(1)} ${translate('common.map.km')}` : null;
    return { translate, nearest, none, promo, rating, distance };
}

/**
 * The composed accessible name of a row or card (direction §3.3, M6 #2): salon, branch, rating, the
 * full address, distance, «Акция», the nearest time. The visible parts are hidden from screen readers.
 */
export function branchLabel(parts: {
    branch: MapBranch;
    ratingText: string;
    distance: string | null;
    promo: boolean;
    nearest: { time: string; dayLabel: string } | null;
    none: boolean;
    t: Translate;
}): string {
    const { branch, t } = parts;
    return [
        branch.businessName,
        branch.branchName && branch.branchName !== branch.businessName ? branch.branchName : null,
        parts.ratingText,
        branch.address,
        parts.distance,
        parts.promo ? t('home.row.promo', 'Акция') : null,
        parts.nearest ? t('home.row.nearestA11y', 'ближайшее время {when}').replace('{when}', `${parts.nearest.dayLabel} ${parts.nearest.time}`) : null,
        parts.none ? t('home.row.noTime', 'Нет мест на 2 недели') : null,
    ].filter(Boolean).join(', ');
}

function RatingPart({ rating, t }: { rating: ReturnType<typeof publicReviewRating>; t: Translate }) {
    return rating.kind === 'rated' ? (
        <span className="kz-tabular shrink-0 font-medium text-[var(--text-primary)]">★ {rating.label}</span>
    ) : (
        <span className="shrink-0">{t('home.card.newSalon', 'Новое')}</span>
    );
}

function Dot() {
    return <span className="shrink-0" aria-hidden="true">·</span>;
}

/**
 * A branch in the map's list (§5.8 «SalonRow without strips», M6 #2): one button that shows the branch
 * on the map with its card — 48 thumb, the salon name, «★ 4.8 · филиал · адрес · 1.2 км · Акция», the
 * nearest free time on the right.
 */
export function MapBranchRow({
    branch,
    availability,
    selected,
    eager,
    onSelect,
}: {
    branch: MapBranch;
    availability: MapBranchAvailability | undefined;
    selected: boolean;
    eager?: boolean;
    onSelect: () => void;
}) {
    const { translate, nearest, none, promo, rating, distance } = useBranchTexts(branch, availability);
    const label = branchLabel({ branch, ratingText: branchRatingText(branch, translate), distance, promo, nearest, none, t: translate });
    const address = shortAddress(branch.address);
    return (
        <button
            type="button"
            onClick={onSelect}
            aria-pressed={selected}
            className={clsx(
                'kz-press block w-full min-w-0 rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3 text-left',
                selected ? 'shadow-[inset_0_0_0_1.5px_var(--selected-border)]' : 'hover:shadow-[inset_0_0_0_1px_var(--border-default)]',
            )}
            data-testid="map-branch-row"
        >
            <span className="sr-only">{label}</span>
            <span aria-hidden="true" className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3">
                <SalonThumb name={branch.businessName} coverUrl={branch.businessCoverUrl} logoUrl={branch.businessLogoUrl} size={48} eager={eager} />
                <span className="min-w-0">
                    <span className="kz-type-body-strong line-clamp-2 break-words text-[var(--text-primary)]">{branch.businessName}</span>
                    <span className="kz-type-caption mt-0.5 flex min-w-0 items-baseline gap-x-1.5 whitespace-nowrap text-[var(--text-secondary)]">
                        <RatingPart rating={rating} t={translate} />
                        {/* Branch and address truncate as one run, so a phone still reads the branch. */}
                        {branch.branchName || address ? (
                            <>
                                <Dot />
                                <span className="min-w-0 truncate">{[branch.branchName, address].filter(Boolean).join(' · ')}</span>
                            </>
                        ) : null}
                        {distance ? (
                            <>
                                <Dot />
                                <span className="kz-tabular shrink-0">{distance}</span>
                            </>
                        ) : null}
                        {promo ? (
                            <>
                                <Dot />
                                <span className="shrink-0 font-medium text-[var(--promo-fg)]" data-testid="map-branch-promo">{translate('home.row.promo', 'Акция')}</span>
                            </>
                        ) : null}
                    </span>
                </span>
                {nearest ? (
                    <NearestTimeBlock {...nearest} testId="map-branch-nearest" />
                ) : none ? (
                    <span className="kz-type-caption line-clamp-2 w-24 text-right text-[var(--text-muted)]">{translate('home.row.noTime', 'Нет мест на 2 недели')}</span>
                ) : (
                    <span />
                )}
            </span>
        </button>
    );
}

/** The list's loading shape: 48 square, two lines, the right block 48 × 32. */
export function MapBranchRowSkeleton() {
    return (
        <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3" data-testid="map-branch-skeleton" aria-hidden="true">
            <div className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3">
                <Skeleton className="h-12 w-12 rounded-[var(--radius-chip)]" />
                <div className="space-y-2">
                    <Skeleton className="h-4 w-3/5 rounded-[4px]" />
                    <Skeleton className="h-3 w-4/5 rounded-[4px]" />
                </div>
                <Skeleton className="h-8 w-12 rounded-[6px]" />
            </div>
        </div>
    );
}

/**
 * The chosen branch over the map (§5.8, M6 #3): the 2.4 : 1 cover when there is one, 48 thumb + name +
 * branch + «Акция», rating and the short address with the nearest block on the right, then outline
 * «Записаться» (the salon page on this branch) and ghost «Маршрут». Surface, hairline, no shadow. The
 * heart saves this branch (favorites CONTRACT §5A; hidden while the feature is off). The photo and the
 * name open the salon page too: people tap them first; «Записаться» stays the link for a keyboard.
 */
export function MapBranchCard({ branch, availability, className, ref }: { branch: MapBranch; availability: MapBranchAvailability | undefined; className?: string; ref?: Ref<HTMLElement> }) {
    const { translate, nearest, none, promo, rating, distance } = useBranchTexts(branch, availability);
    const address = shortAddress(branch.address);
    const salonHref = branch.businessSlug ? branchBookingHref(branch.businessSlug, branch.id) : null;
    const cover = <SalonCover coverUrl={branch.businessCoverUrl} ratio="wide" eager className="mb-3 rounded-[var(--radius-card)]" />;
    const title = (
        <>
            <SalonThumb name={branch.businessName} coverUrl={branch.businessCoverUrl} logoUrl={branch.businessLogoUrl} size={48} eager />
            <div className="min-w-0">
                <p className="kz-type-body-strong line-clamp-2 break-words text-[var(--text-primary)]">{branch.businessName}</p>
                <p className="kz-type-caption mt-0.5 flex min-w-0 items-baseline gap-x-1.5 whitespace-nowrap text-[var(--text-secondary)]">
                    <RatingPart rating={rating} t={translate} />
                    {branch.branchName ? (
                        <>
                            <Dot />
                            <span className="min-w-0 truncate">{branch.branchName}</span>
                        </>
                    ) : null}
                    {promo ? (
                        <>
                            <Dot />
                            <span className="shrink-0 font-medium text-[var(--promo-fg)]">{translate('home.row.promo', 'Акция')}</span>
                        </>
                    ) : null}
                </p>
            </div>
        </>
    );
    const titleClass = 'grid min-w-0 flex-1 grid-cols-[48px_minmax(0,1fr)] items-center gap-3';
    return (
        <section
            ref={ref}
            className={clsx('rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3', className)}
            aria-label={branchLabel({ branch, ratingText: branchRatingText(branch, translate), distance, promo, nearest, none, t: translate })}
            data-testid="map-branch-card"
        >
            {salonHref ? <Link href={salonHref} aria-hidden="true" tabIndex={-1} className="block">{cover}</Link> : cover}
            <div className="flex items-center gap-1">
                {salonHref ? (
                    <Link href={salonHref} aria-hidden="true" tabIndex={-1} className={titleClass} data-testid="map-card-open">{title}</Link>
                ) : (
                    <div aria-hidden="true" className={titleClass}>{title}</div>
                )}
                <FavoriteHeart branchId={branch.id} name={branch.businessName} className="-mr-1.5" testId="map-card-favorite" />
            </div>
            {address || nearest || none ? (
                <div aria-hidden="true" className="mt-3 flex items-center justify-between gap-3">
                    <p className="kz-type-caption min-w-0 truncate text-[var(--text-secondary)]">
                        {address}
                        {distance ? <span className="kz-tabular"> · {distance}</span> : null}
                    </p>
                    {nearest ? (
                        <NearestTimeBlock {...nearest} testId="map-card-nearest" />
                    ) : none ? (
                        <span className="kz-type-caption shrink-0 text-right text-[var(--text-muted)]">{translate('home.row.noTime', 'Нет мест на 2 недели')}</span>
                    ) : null}
                </div>
            ) : null}
            <div className="mt-3 flex gap-2">
                {salonHref ? (
                    <Link
                        href={salonHref}
                        className={buttonStyles({ variant: 'outline', className: 'flex-1' })}
                    >
                        {translate('common.map.book', 'Записаться')}
                    </Link>
                ) : null}
                <a
                    href={branchDirectionsHref(branch)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonStyles({ variant: 'ghost', className: 'flex-1' })}
                >
                    {translate('common.map.route', 'Маршрут')}
                </a>
            </div>
        </section>
    );
}

/**
 * The pin of a branch for the map (§5.8): an ink disc on a canvas ring, larger when chosen, a violet core when the
 * branch has a free start today (otherwise a small surface dot). Its name, with «есть свободное время сегодня», is for
 * screen readers and for a mouse that waits over it. A finger has more room than the disc.
 */
export function branchPin({ label, selected, free, onPress }: { label: string; selected: boolean; free: boolean; onPress: () => void }): HTMLElement {
    const disc = selected ? 30 : 22;
    const core = free ? (selected ? 12 : 10) : 6;
    const pin = document.createElement('div');
    pin.setAttribute('role', 'img');
    pin.setAttribute('aria-label', label);
    pin.title = label;
    pin.dataset.testid = 'map-pin';
    pin.dataset.free = String(free);
    pin.style.cssText = `width:${disc + 12}px;height:${disc + 12}px;padding:6px;box-sizing:border-box;cursor:pointer;z-index:${selected ? 3 : free ? 2 : 1}`;
    pin.innerHTML =
        '<span style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;border-radius:50%;background:var(--ink-fill);box-shadow:0 0 0 2px var(--surface-canvas)">' +
        `<span style="width:${core}px;height:${core}px;border-radius:50%;background:${free ? 'var(--free);box-shadow:0 0 0 2px var(--surface-card)' : 'var(--surface-card)'}"></span></span>`;
    pin.addEventListener('click', onPress);
    return pin;
}

/** «Вы здесь». */
export function ownPlacePin(label: string): HTMLElement {
    const pin = document.createElement('div');
    pin.setAttribute('role', 'img');
    pin.setAttribute('aria-label', label);
    pin.title = label;
    pin.style.cssText = 'width:18px;height:18px;border-radius:50%;background:var(--status-info);border:3px solid #fff;box-shadow:0 0 0 1px rgb(0 0 0 / 0.25);box-sizing:border-box';
    return pin;
}

/** The pin's accessible name: «Салон, Филиал» + «, есть свободное время сегодня» when it has the dot. */
export function branchPinLabel(branch: MapBranch, free: boolean, t: Translate): string {
    const name = branch.branchName && branch.branchName !== branch.businessName ? `${branch.businessName}, ${branch.branchName}` : branch.businessName;
    return free ? `${name}, ${t('common.map.freeToday')}` : name;
}
