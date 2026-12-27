'use client';

import { categoryName } from '@shared-client/categoryNames';
import { publicReviewRating } from '@shared-client/reviewRating';
import type { VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';
import { Users } from 'lucide-react';
import { useState } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import { KindIcon } from './KindIcon';
import styles from './home.module.css';
import type { HomeRow, HomeSalon } from './homeModel';
import { nearestStartLabels } from './nearestTime';

import Link from '@/components/ui/IntentLink';
import { shortAddress } from '@/lib/shortAddress';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type Translate = (key: string, fallback?: string) => string;

/** The place's own logo, or the picture of what it does: also when the logo does not load. */
function PlatePicture({ salon }: { salon: HomeSalon }) {
    const [failed, setFailed] = useState(false);
    // The picture comes with the page: it may have failed before React could hear about it.
    const failedEarly = (picture: HTMLImageElement | null) => { if (picture?.complete && picture.naturalWidth === 0) setFailed(true); };
    return (
        <span className={styles.picture}>
            {salon.logo_url && !failed ? (
                // eslint-disable-next-line @next/next/no-img-element -- salon pictures come from public storage through the proxy
                <img ref={failedEarly} src={displayAvatarUrl(salon.logo_url)} alt="" width={44} height={44} decoding="async" onError={() => setFailed(true)} />
            ) : (
                <KindIcon slug={salon.kind?.slug} />
            )}
        </span>
    );
}

type PlateTimeProps = { row: HomeRow; day: string; loading: boolean; locale: VisitLocale; t: Translate; now: Date };

/** The right side: a time on the shown day is the dark button «с 13:30 / Записаться»; a time on another day says which one. */
function PlateTime({ row, day, loading, locale, t, now }: PlateTimeProps) {
    if (loading) return <span className={clsx(styles.time, styles.timeWaiting)} data-testid="plate-time" data-kind="loading" />;
    if (row.time.kind === 'none') {
        return <span className={clsx(styles.time, styles.timeNone)} data-testid="plate-time" data-kind="none"><span>{t('home.row.noTime')}</span></span>;
    }
    if (row.time.kind === 'unknown') {
        return <span className={clsx(styles.time, styles.timeQuiet)} data-testid="plate-time" data-kind="unknown"><span>{t('home.plate.book')}</span></span>;
    }
    const start = nearestStartLabels(row.time, locale, t, now);
    return row.time.day === day ? (
        <span className={styles.time} data-testid="plate-time" data-kind="free">
            <b>{t('home.plate.from').replace('{time}', start.time)}</b>
            <span>{t('home.plate.book')}</span>
        </span>
    ) : (
        <span className={clsx(styles.time, styles.timeQuiet)} data-testid="plate-time" data-kind="later">
            <b>{start.time}</b>
            <span>{start.dayLabel}</span>
        </span>
    );
}

/** What a screen reader says for the whole plate: the eye's short lines in one sentence. */
function plateLabel({ row, queueOpen, loading, locale, t, now }: Omit<PlateTimeProps, 'day'> & { queueOpen: boolean }): string {
    const { salon, time } = row;
    const rating = publicReviewRating(salon);
    const start = !loading && time.kind === 'nearest' ? nearestStartLabels(time, locale, t, now) : null;
    return [
        salon.name,
        salon.kind ? categoryName(salon.kind.slug, salon.kind.name, locale) : null,
        rating.kind === 'rated' ? `★ ${rating.label}` : null,
        row.hasPromotion ? t('home.row.promo') : null,
        shortAddress(row.branch?.address ?? salon.address),
        queueOpen ? t('home.plate.queue') : null,
        start ? t('home.row.nearestA11y').replace('{when}', `${start.dayLabel} ${start.time}`) : null,
        !loading && time.kind === 'none' ? t('home.row.noTime') : null,
    ].filter(Boolean).join(', ');
}

/**
 * One place on the home page (direction §3.3): what it does with its rating and «Акция», its name, the short address of the branch the time
 * belongs to, «Живая очередь» while somebody takes people from it, and the nearest free time. The whole plate is one link.
 */
export function SalonPlate({ row, day, href, queueOpen, loading = false, now }: {
    row: HomeRow;
    /** The day the list stands on. */
    day: string;
    href: string;
    queueOpen: boolean;
    /** The times are still on their way. */
    loading?: boolean;
    now: Date;
}) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const { salon } = row;
    const rating = publicReviewRating(salon);
    const address = shortAddress(row.branch?.address ?? salon.address);
    const texts = { row, loading, locale, t: translate, now };
    const facts = [
        salon.kind ? <span key="kind">{categoryName(salon.kind.slug, salon.kind.name, locale)}</span> : null,
        rating.kind === 'rated' ? <b key="rating">★&nbsp;{rating.label}</b> : null,
        row.hasPromotion ? <em key="promo" data-testid="plate-promo">{translate('home.row.promo')}</em> : null,
    ].filter((fact) => fact !== null);

    return (
        <Link href={href} className={clsx('kz-press', styles.plate)} data-testid="salon-plate" data-salon={salon.slug}>
            <span className="sr-only">{plateLabel({ ...texts, queueOpen })}</span>
            <span aria-hidden="true" className="contents">
                <PlatePicture salon={salon} />
                <span className={styles.about}>
                    {facts.length > 0 ? (
                        <span className={styles.kind}><span className={styles.facts}>{facts}</span></span>
                    ) : null}
                    <span className={styles.name}>{salon.name}</span>
                    {address ? <span className={styles.address}>{address}</span> : null}
                    {queueOpen ? (
                        <span className={styles.queue} data-testid="plate-queue"><Users aria-hidden="true" strokeWidth={1.8} />{translate('home.plate.queue')}</span>
                    ) : null}
                </span>
                <PlateTime {...texts} day={day} />
            </span>
        </Link>
    );
}

/** The loading shape of a plate. */
export function PlateSkeleton() {
    return (
        <div className={styles.plate} aria-hidden="true" data-testid="plate-skeleton">
            <span className={clsx(styles.picture, styles.ghost)} />
            <span className={styles.about}>
                <span className={styles.ghost} style={{ width: '45%', height: 12 }} />
                <span className={styles.ghost} style={{ width: '70%', height: 16, marginTop: 8 }} />
                <span className={styles.ghost} style={{ width: '85%', height: 12, marginTop: 8 }} />
            </span>
            <span className={clsx(styles.time, styles.timeWaiting)} />
        </div>
    );
}
