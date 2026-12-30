'use client';

import { clsx } from 'clsx';
import { useCallback, useEffect, type ReactNode } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';
import { homeVisitId, type HomeVisit } from './homeModel';
import { visitText } from './visitText';

import { useMyQueue } from '@/app/cabinet/queue/useMyQueue';
import Link from '@/components/ui/IntentLink';
import { forgetGuestVisit } from '@/lib/guestVisits';
import { shortAddress } from '@/lib/shortAddress';
import { isActiveEntry, ticketHeadline, ticketTime } from '@/lib/walkInQueue/clientQueueModel';

type Translate = (key: string, fallback?: string) => string;
type Of<Kind extends HomeVisit['kind']> = Extract<HomeVisit, { kind: Kind }>;

/**
 * The client's own visit as the first sign of the home page (direction §5.1): when and where, the way to it, and the booking itself.
 * `onGone`: the visit is over or was taken off, so the page goes on without it.
 */
export function HomeVisitCard({ visit, now, onGone }: { visit: HomeVisit; now: Date; onGone: (id: string) => void }) {
    const id = homeVisitId(visit);
    const gone = useCallback(() => onGone(id), [id, onGone]);
    return visit.kind === 'queue'
        ? <QueueSign visit={visit} onGone={gone} />
        : <BookingSign visit={visit} now={now} onGone={gone} />;
}

/** The sign before its words are known: this browser remembers that a visit is ahead, and only the database says which one and when. */
export function HomeVisitWaiting() {
    return (
        <div className={clsx(styles.sign, styles.visit, styles.visitWaiting)} aria-hidden="true" data-testid="home-visit-waiting">
            <VisitString />
            <p className={styles.visitKind} />
            <p className={styles.visitTime} />
            <p className={styles.visitWhere} />
            <p className={styles.visitWhere} />
            <div className={styles.visitActions} />
        </div>
    );
}

function VisitString() {
    return (
        <svg className={styles.visitString} viewBox="0 0 250 38" aria-hidden="true">
            <path d="M5 40L125 9L245 40" fill="none" stroke="var(--brand-line)" strokeWidth="4.5" />
            <circle cx="125" cy="9" r="8" fill="var(--brand-line)" />
        </svg>
    );
}

function VisitSign({ label, kind, time, lines, directions, children }: {
    label: string;
    kind: string;
    time: string;
    lines: Array<string | null | undefined>;
    directions: string | null;
    children: ReactNode;
}) {
    const { t } = useLanguage();
    return (
        <section aria-label={label} className={clsx(styles.sign, styles.visit)} data-testid="home-visit">
            <VisitString />
            <p className={styles.visitKind}>{kind}</p>
            <p className={styles.visitTime}>{time}</p>
            {lines.filter(Boolean).map((line, index) => <p key={index} className={styles.visitWhere}>{line}</p>)}
            <div className={styles.visitActions}>
                {children}
                {directions ? (
                    <a href={directions} target="_blank" rel="noopener noreferrer" className={clsx('kz-press', styles.outlined)}>
                        {t('booking.visit.quick.directions')}
                        <span className="sr-only">, {t('booking.visit.newTab')}</span>
                    </a>
                ) : null}
            </div>
        </section>
    );
}

function BookingSign({ visit, now, onGone }: { visit: Of<'booking'>; now: Date; onGone: () => void }) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const text = visitText(visit, now, translate, locale);
    return (
        <>
            <VisitSign
                label={translate('home.visit.own')}
                kind={text.kind}
                time={text.when}
                lines={[text.where, text.address]}
                directions={visit.directions}
            >
                <Link href={`/booking/${encodeURIComponent(visit.id)}`} className={clsx('kz-press', styles.solid)}>{translate('booking.success.open')}</Link>
            </VisitSign>
            {visit.guest ? (
                <button
                    type="button"
                    className={styles.visitForget}
                    onClick={() => {
                        forgetGuestVisit(visit.id);
                        onGone();
                    }}
                    data-testid="home-visit-forget"
                >
                    {translate('home.visit.forget')}
                </button>
            ) : null}
        </>
    );
}

/** Kept fresh while the page is open, as «Моя очередь» is: the people ahead leave one by one. */
function QueueSign({ visit, onGone }: { visit: Of<'queue'>; onGone: () => void }) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const { items } = useMyQueue({ poll: 'active' });
    const entry = items ? items.find(isActiveEntry) ?? null : visit.entry;
    const gone = entry === null;
    useEffect(() => {
        if (gone) onGone();
    }, [gone, onGone]);
    if (!entry) return null;
    const time = entry.status === 'waiting' && entry.fits_today ? ticketTime(entry) : '';
    return (
        <VisitSign
            label={translate('queue.client.ticket.title')}
            kind={translate('home.plate.queue')}
            time={ticketHeadline(entry, translate, locale)}
            lines={[
                time ? translate('home.visit.comeAt').replace('{time}', time) : null,
                [entry.business?.name, shortAddress(entry.branch?.address)].filter(Boolean).join(', '),
            ]}
            directions={visit.directions}
        >
            <Link href={`/cabinet/queue?entry=${encodeURIComponent(entry.id)}`} className={clsx('kz-press', styles.solid)}>{translate('home.visit.myPlace')}</Link>
        </VisitSign>
    );
}
