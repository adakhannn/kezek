'use client';

import { formatFreeRanges, freeRanges, nowTickPosition } from '@shared-client/availability';
import { publicReviewRating } from '@shared-client/reviewRating';
import { formatCalendarDayShort, formatVisitTime, type VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';
import type { CSSProperties } from 'react';

import { FavoriteHeart } from '../favorites/FavoriteHeart';
import { useFavorites } from '../favorites/favoritesStore';
import { useLanguage } from '../i18n/LanguageProvider';

import { nearestDayKind, type HomeRow } from './homeModel';

import { AvailabilityStrip } from '@/components/ui/AvailabilityStrip';
import Link from '@/components/ui/IntentLink';
import { SalonThumb } from '@/components/ui/SalonThumb';
import { Skeleton } from '@/components/ui/Skeleton';
import { shortAddress } from '@/lib/shortAddress';

type Translate = (key: string, fallback?: string) => string;

/** «пт, 11 дек.» under a time: the weekday is lowercase inside a sentence in ru/ky, not in English. */
function lowerFirst(value: string, locale: VisitLocale): string {
    return locale === 'en' ? value : value.charAt(0).toLowerCase() + value.slice(1);
}

/** The nearest block's two lines («14:00» over «сегодня» / «завтра» / «пт, 11 дек.») for one start. */
export function nearestStartLabels(
    start: { startAt: string; day: string; tz: string },
    locale: VisitLocale,
    t: Translate,
    now: Date = new Date(),
) {
    const time = formatVisitTime(start.startAt, start.tz);
    const kind = nearestDayKind(start.day, now);
    const dayLabel = kind === 'today'
        ? t('home.row.today')
        : kind === 'tomorrow'
            ? t('home.row.tomorrow')
            : lowerFirst(formatCalendarDayShort(start.day, locale, now), locale);
    return { time, dayLabel, today: kind === 'today' };
}

/** The nearest block's two lines and its words for screen readers. */
export function nearestLabels(row: HomeRow, locale: VisitLocale, t: Translate, now: Date = new Date()) {
    if (row.time.kind !== 'nearest') return null;
    return nearestStartLabels(row.time, locale, t, now);
}

/** The right-hand nearest block of a row or card (§3.3): time `headline` tabular, the day word in `label`. */
export function NearestTimeBlock({ time, dayLabel, today, testId }: { time: string; dayLabel: string; today: boolean; testId?: string }) {
    return (
        <span className="flex min-w-16 flex-col items-end text-right" data-testid={testId}>
            <span className="kz-type-headline kz-tabular text-[var(--text-primary)]">{time}</span>
            <span
                className={clsx(
                    'kz-type-label whitespace-nowrap',
                    today ? 'text-[var(--now-text)]' : 'text-[var(--text-muted)]',
                )}
            >
                {dayLabel}
            </span>
        </span>
    );
}

/**
 * One salon on home (direction §3.3): 48 thumb, the name, «★ 4.8» or «Новый салон», the short address
 * of the branch the time belongs to, «Акция»; the nearest free time on the right; the day strip under
 * it when the salon is free that day. The whole row is one link; its label carries everything, the
 * visible parts are hidden from screen readers. A salon with exactly one active branch gets the favorites
 * heart in the top right corner, next to the link (rows are per business, favorites CONTRACT §5A, §12-9).
 */
export function SalonRow({
    row,
    href,
    showStrip = true,
    animateStrip = false,
    index = 0,
    now,
}: {
    row: HomeRow;
    href: string;
    showStrip?: boolean;
    animateStrip?: boolean;
    index?: number;
    now?: Date;
}) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const visitLocale = (locale === 'ky' || locale === 'en' ? locale : 'ru') as VisitLocale;
    const { salon, time } = row;
    const favorites = useFavorites();
    const heartBranchId = salon.branches.length === 1 && (favorites.status === 'ready' || favorites.status === 'anon')
        ? salon.branches[0].id
        : null;
    const rating = publicReviewRating(salon);
    const address = shortAddress(row.branch?.address ?? salon.address);
    const nearest = nearestLabels(row, visitLocale, translate, now);
    const strip = showStrip && time.kind === 'nearest' ? time.strip : null;
    const stripText = strip ? formatFreeRanges(freeRanges(strip.mask, strip.window), (key) => translate(key)) : null;

    const ratingText = rating.kind === 'rated' ? `★ ${rating.label}` : translate('home.card.newSalon', 'Новое');
    const label = [
        salon.name,
        ratingText,
        // The short address the eye sees, not the geocoder's full line (audit U21).
        address || null,
        row.hasPromotion ? translate('home.row.promo') : null,
        nearest ? translate('home.row.nearestA11y').replace('{when}', `${nearest.dayLabel} ${nearest.time}`) : null,
        time.kind === 'none' ? translate('home.row.noTime') : null,
        stripText,
    ].filter(Boolean).join(', ');

    const link = (
        <Link
            href={href}
            className={clsx(
                'kz-press kz-enter group block min-w-0 rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3 hover:shadow-[inset_0_0_0_1px_var(--border-default)]',
                heartBranchId && 'pr-12',
            )}
            style={{ '--kz-i': Math.min(index, 5) } as CSSProperties}
            data-testid="salon-row"
            data-salon={salon.slug}
        >
            <span className="sr-only">{label}</span>
            <span aria-hidden="true" className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3">
                <SalonThumb name={salon.name} coverUrl={salon.cover_url} logoUrl={salon.logo_url} size={48} eager={index < 2} />
                <span className="min-w-0">
                    <span className="kz-type-body-strong line-clamp-2 break-words text-[var(--text-primary)]">{salon.name}</span>
                    {/* One line: rating · address (ellipsis) · Акция — the address gives way, never the rating or the offer. */}
                    <span className="kz-type-caption mt-0.5 flex min-w-0 items-baseline gap-x-1.5 whitespace-nowrap text-[var(--text-secondary)]">
                        {rating.kind === 'rated' ? (
                            <span className="kz-tabular shrink-0 font-medium text-[var(--text-primary)]">★ {rating.label}</span>
                        ) : (
                            <span className="shrink-0">{translate('home.card.newSalon', 'Новое')}</span>
                        )}
                        {address ? (
                            <>
                                <span className="shrink-0" aria-hidden="true">·</span>
                                <span className="min-w-0 truncate">{address}</span>
                            </>
                        ) : null}
                        {row.hasPromotion ? (
                            <>
                                <span className="shrink-0">·</span>
                                <span className="shrink-0 font-medium text-[var(--promo-fg)]" data-testid="salon-row-promo">
                                    {translate('home.row.promo')}
                                </span>
                            </>
                        ) : null}
                    </span>
                </span>
                {nearest ? (
                    <NearestTimeBlock {...nearest} testId="salon-row-nearest" />
                ) : time.kind === 'none' ? (
                    <span className="kz-type-caption line-clamp-2 w-24 text-right text-[var(--text-muted)]" data-testid="salon-row-none">
                        {translate('home.row.noTime')}
                    </span>
                ) : (
                    <span />
                )}
            </span>
            {strip && stripText ? (
                <AvailabilityStrip
                    className="mt-3"
                    mask={strip.mask}
                    window={strip.window}
                    nowPosition={time.kind === 'nearest' ? nowTickPosition(strip.window, time.day, time.tz, now) : null}
                    label={stripText}
                    animate={animateStrip}
                />
            ) : null}
        </Link>
    );
    if (!heartBranchId) return link;
    return (
        <div className="relative">
            {link}
            <FavoriteHeart branchId={heartBranchId} name={salon.name} className="absolute right-0.5 top-0.5" testId="salon-row-favorite" />
        </div>
    );
}

/** The row's loading shape: 48 square, two lines, the right block 48 × 32, a 10 px strip line. */
export function SalonRowSkeleton({ withStrip = true }: { withStrip?: boolean }) {
    return (
        <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3" data-testid="salon-row-skeleton" aria-hidden="true">
            <div className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3">
                <Skeleton className="h-12 w-12 rounded-[var(--radius-chip)]" />
                <div className="space-y-2">
                    <Skeleton className="h-4 w-3/5 rounded-[4px]" />
                    <Skeleton className="h-3 w-4/5 rounded-[4px]" />
                </div>
                <Skeleton className="h-8 w-12 rounded-[6px]" />
            </div>
            {withStrip ? <Skeleton className="mt-3 h-2.5 w-full rounded-[3px]" /> : null}
        </div>
    );
}
