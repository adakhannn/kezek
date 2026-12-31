'use client';

import { formatFreeRanges, freeRanges, nowTickPosition } from '@shared-client/availability';
import { closedDayText, readClosedDay } from '@shared-client/branchClosures';
import type { VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import { nearestWhen, panelDayTitle, panelNoneLine } from './salonText';
import type { SalonAvailabilityState } from './useSalonAvailability';

import { AvailabilityStrip } from '@/components/ui/AvailabilityStrip';
import { Skeleton } from '@/components/ui/Skeleton';

type Translate = (key: string, fallback?: string) => string;

/**
 * The salon's free time for one day (direction §5.2 item 4): «**Сегодня** · свободное время», on the right
 * whose time it is («все мастера» / «для выбранных услуг» / the master), the big strip with its axis and
 * the visible text «Свободно 14:00–16:00, …». A day without free time names the nearest one (a button that
 * moves the panel there); a failure says so with «Повторить» and never reads as «мест нет».
 */
export function AvailabilityPanel({
    state,
    refreshing,
    animate,
    day,
    today,
    scope,
    locale,
    t,
    onRetry,
    onShowDay,
    now,
}: {
    state: SalonAvailabilityState;
    refreshing: boolean;
    animate: boolean;
    /** The panel's day (YYYY-MM-DD). */
    day: string;
    today: string;
    /** Right caption: «все мастера», «для выбранных услуг» or the master's name. */
    scope: string;
    locale: VisitLocale;
    t: Translate;
    onRetry: () => void;
    onShowDay: (day: string) => void;
    now?: Date;
}) {
    const title = panelDayTitle(day, today, locale, t, now);

    let body: ReactNode;
    if (state.kind === 'loading') {
        body = (
            // As high as the strip with its axis and the sentence under it: the page does not move when they come.
            <div aria-hidden="true" data-testid="availability-panel-loading">
                <Skeleton className="h-7 w-full rounded-[4px]" />
                <Skeleton className="mb-1 mt-7 h-4 w-3/5 rounded-[4px]" />
            </div>
        );
    } else if (state.kind === 'error') {
        body = (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1" role="status" data-testid="availability-panel-error">
                <p className="kz-type-body text-[var(--text-secondary)]">{t('business.panel.error')}</p>
                <button
                    type="button"
                    onClick={onRetry}
                    className="kz-type-button -mx-2 inline-flex min-h-11 items-center rounded-[var(--radius-chip)] px-2 text-[var(--accent-text)] hover:bg-[var(--surface-raised)]"
                >
                    {t('common.loadFailed.retry')}
                </button>
            </div>
        );
    } else {
        const { branch } = state;
        const text = formatFreeRanges(freeRanges(branch.mask, branch.window), (key) => t(key));
        const nearest = branch.nearest;
        const closed = readClosedDay(branch.closure);
        const nearestButton = nearest ? (
            <button
                type="button"
                onClick={() => onShowDay(nearest.day)}
                className="-my-2 inline-flex min-h-11 items-center font-semibold max-sm:mt-0 max-sm:block max-sm:w-fit max-sm:py-2.5 max-sm:first-letter:uppercase text-[var(--accent-text)] underline-offset-4 hover:underline"
                data-testid="availability-panel-nearest"
            >
                {t('business.panel.nearest').replace('{when}', nearestWhen(nearest.day, nearest.startAt, state.tz, today, locale, t, now))}
            </button>
        ) : null;
        if (branch.freeCount > 0) {
            body = (
                <>
                    {/* The strip draws the sentence under it, so screen readers get the sentence only. */}
                    <AvailabilityStrip
                        key={`${state.day}|${branch.branchId}`}
                        size="big"
                        mask={branch.mask}
                        window={branch.window}
                        nowPosition={nowTickPosition(branch.window, state.day, state.tz, now)}
                        label={text}
                        labelMode="hidden"
                        animate={animate}
                    />
                    <p className="kz-type-body kz-tabular mt-2 text-[var(--text-primary)]" data-testid="availability-text">
                        {text}
                    </p>
                </>
            );
        } else if (closed) {
            body = (
                <div className="kz-type-body text-[var(--text-primary)]" data-testid="availability-panel-closed">
                    <p className="font-semibold">{closedDayText(closed, state.day, today, locale, t, now)}</p>
                    {closed.note ? <p className="break-words text-[var(--text-secondary)]">{closed.note}</p> : null}
                    {nearestButton}
                </div>
            );
        } else {
            body = (
                <p className="kz-type-body text-[var(--text-primary)]" data-testid="availability-panel-none">
                    {nearest ? (
                        <>
                            {panelNoneLine(state.day, today, locale, t, now)}
                            {/* Phones: the nearest day goes on its own line instead of wrapping after the dot. */}
                            <span className="text-[var(--text-muted)] max-sm:hidden" aria-hidden="true"> · </span>
                            {nearestButton}
                        </>
                    ) : (
                        t('business.panel.noneTwoWeeks')
                    )}
                </p>
            );
        }
    }

    return (
        <section
            aria-labelledby="salon-panel-title"
            className="rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3"
            data-testid="availability-panel"
        >
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <h2 id="salon-panel-title" className="kz-type-callout min-w-0 text-[var(--text-secondary)]">
                    <span className="font-semibold text-[var(--text-primary)]">{title}</span>
                    {' · '}
                    {t('business.panel.freeTime')}
                </h2>
                <span className="kz-type-caption text-[var(--text-muted)]" data-testid="availability-panel-scope">
                    {scope}
                </span>
            </div>
            {/* An answer takes the height of the strip, a day without free time too: the services under the panel stay where they are when it comes (what still needs more: docs/BUGS.md, W-011). */}
            <div
                className={clsx('flex min-h-19 flex-col justify-center transition-opacity duration-[var(--motion-select)]', refreshing && 'opacity-60')}
                aria-busy={refreshing || state.kind === 'loading' || undefined}
                data-testid="availability-panel-body"
            >
                {body}
            </div>
        </section>
    );
}
