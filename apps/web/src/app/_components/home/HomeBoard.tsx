'use client';

import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';
import { clsx } from 'clsx';
import { Suspense, use, useEffect, useId, useRef, useState } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import { FailedPlate, NobodyPlate } from './BoardMessages';
import { CallPlate, InviteSign } from './BusinessPlates';
import { DaySwitch } from './DaySwitch';
import { PlateSkeleton, SalonPlate } from './SalonPlate';
import styles from './home.module.css';
import {
    HOME_PAGE_SIZE,
    HOME_PAGES_TOGETHER,
    HOME_PLATES_STEP,
    addCalendarDays,
    firstPlates,
    homeDayNote,
    homeRows,
    homeToday,
    opensOnTomorrow,
    salonRowHref,
    type HomeDay,
    type HomeFacts,
    type HomeKind,
    type HomeList,
    type HomeSalon,
    type HomeTimes,
} from './homeModel';
import { useDayTimes } from './useDayTimes';

import type { AvailabilityResponse } from '@/lib/publicAvailability';

const WAITING_PLATES = 6;

export type HomeBoardProps = {
    list: Promise<HomeList>;
    times: Promise<HomeTimes>;
    /** The branches a signed-in client has saved. */
    favorites: Promise<string[]>;
    facts: Promise<HomeFacts>;
    kinds: Promise<HomeKind[]>;
    cat: string | null;
    specialty: SpecialtySlug | null;
    q: string;
    page: number;
    /** The side the list was read for. */
    audience: ClientAudience | null;
    /** The day the person chose; null while the page stands on its own. */
    chosen: HomeDay | null;
    /** The moment the page was made, as a date and as it came. */
    now: Date;
    moment: string;
    /** Another list is on its way: the present one is dimmed. */
    moving: boolean;
    /** The next plates of this list are on their way. */
    adding: boolean;
    /** The invitation for a business; not for who has a workspace. */
    invite: boolean;
    onDay: (day: HomeDay) => void;
    onPage: (page: number) => void;
    onShowAll: () => void;
    onEverywhere: () => void;
    onRetry: () => void;
};

/** The day the page stands on by itself: today, or tomorrow when today is over everywhere. */
function ownDay(tomorrow: boolean, today: string): HomeDay {
    return tomorrow ? { kind: 'tomorrow', day: addCalendarDays(today, 1) } : { kind: 'today', day: today };
}

/**
 * The board of the home page (direction §5.1): the day sign, the places as plates on two ropes, the call for one's own master and the
 * invitation for a business. The page sends the list and the times as they become known, so the plates hang before their times do.
 */
export function HomeBoard(props: HomeBoardProps) {
    const { t } = useLanguage();
    const titleId = useId();
    // Late in the evening the page has moved to tomorrow; the next list is expected to do the same while it is on its way.
    const [evening, setEvening] = useState(false);
    const expected = props.chosen ?? ownDay(evening, homeToday(props.now));
    return (
        <div className={styles.wrap}>
            <section className={styles.board} aria-labelledby={titleId} data-testid="home-board">
                <h2 id={titleId} className="sr-only">{t('home.board.title')}</h2>
                <Suspense fallback={<><DaySwitch value={expected} onChange={props.onDay} now={props.now} /><PlatesWaiting /></>}>
                    <BoardList {...props} expected={expected} onEvening={setEvening} />
                </Suspense>
            </section>
        </div>
    );
}

export function PlatesWaiting() {
    const { t } = useLanguage();
    return (
        <>
            <p role="status" className="sr-only">{t('home.board.loading')}</p>
            <ol className={clsx(styles.plates, styles.waiting)} aria-hidden="true" data-testid="home-loading">
                {Array.from({ length: WAITING_PLATES }, (_, index) => <li key={index}><PlateSkeleton /></li>)}
            </ol>
        </>
    );
}

type BoardListProps = HomeBoardProps & { expected: HomeDay; onEvening: (evening: boolean) => void };

function BoardList(props: BoardListProps) {
    const list = use(props.list);
    if (!list.ok || list.salons.length === 0) {
        return (
            <>
                <DaySwitch value={props.expected} onChange={props.onDay} now={props.now} />
                <ol className={clsx(styles.plates, props.moving && styles.dim)} aria-busy={props.moving || undefined}>
                    {list.ok
                        ? <NobodyPlate {...props} />
                        : <FailedPlate busy={props.moving} onRetry={props.onRetry} />}
                    <li><CallPlate /></li>
                </ol>
                {props.invite ? <InviteSign facts={props.facts} /> : null}
            </>
        );
    }
    const listKey = [props.audience, props.cat, props.specialty, props.q].join('|');
    const board = { ...props, salons: list.salons, total: list.total, listKey };
    return (
        <Suspense key={listKey} fallback={<BoardPlates {...board} favorites={undefined} day={props.expected} shownDay={props.expected.day} response={null} loading />}>
            <TimedPlates {...board} />
        </Suspense>
    );
}

type KnownListProps = BoardListProps & { salons: HomeSalon[]; total: number; listKey: string };

function TimedPlates(props: KnownListProps) {
    const { salons, chosen, specialty, audience, onEvening } = props;
    const times = use(props.times);
    const favorites = use(props.favorites);
    const today = homeToday(props.now);
    const { response, waiting } = useDayTimes(
        { ids: salons.map((salon) => salon.id), day: chosen?.day ?? today, specialty, audience },
        times.availability,
        props.moment,
    );
    const tomorrow = !chosen && opensOnTomorrow(response, today);
    useEffect(() => {
        if (!chosen) onEvening(tomorrow);
    }, [chosen, onEvening, tomorrow]);

    const day = chosen ?? ownDay(tomorrow, today);
    // While another day is on its way the plates of the previous one stay as they were.
    const [settled, setSettled] = useState(day.day);
    if (!waiting && settled !== day.day) setSettled(day.day);
    return (
        <BoardPlates
            {...props}
            day={day}
            shownDay={waiting ? settled : day.day}
            response={response}
            loading={waiting && !response}
            stale={waiting && Boolean(response)}
            favorites={new Set(favorites)}
            // Who takes people from the queue is about this moment, not about a day somebody has chosen ahead.
            queues={new Set(chosen && chosen.day !== today ? [] : times.queues)}
        />
    );
}

/** How many plates of a list were opened, so that Back from a place returns to the same ones. In the browser only. */
const openedPlates = new Map<string, number>();

type BoardPlatesProps = Omit<KnownListProps, 'favorites'> & {
    day: HomeDay;
    /** The day of the plates; behind `day` while its times are on their way. */
    shownDay: string;
    response: AvailabilityResponse | null;
    loading?: boolean;
    stale?: boolean;
    favorites?: ReadonlySet<string>;
    queues?: ReadonlySet<string>;
};

function BoardPlates({
    salons, total, listKey, page, specialty, chosen, now, day, shownDay, response, favorites, queues, facts,
    loading = false, stale = false, moving, adding, invite, onDay, onPage,
}: BoardPlatesProps) {
    const { t } = useLanguage();
    const rows = homeRows(salons, response, favorites);
    // A link to a later page has asked for all of them.
    const [count, setCount] = useState(() => openedPlates.get(listKey) ?? (page > 1 ? rows.length : firstPlates(total)));
    const shown = rows.slice(0, count);
    const nextPage = page < HOME_PAGES_TOGETHER && page * HOME_PAGE_SIZE < total;
    const more = shown.length < rows.length || nextPage;
    const note = loading || stale ? null : homeDayNote({ response, shownDay, chosen, today: homeToday(now) });

    // The first of the added plates takes the focus from the button, which now stands under them.
    const plates = useRef<HTMLOListElement | null>(null);
    const firstAdded = useRef<number | null>(null);
    useEffect(() => {
        if (firstAdded.current === null) return;
        const added = plates.current?.querySelectorAll<HTMLElement>('[data-salon]')[firstAdded.current];
        if (!added) return;
        firstAdded.current = null;
        added.focus({ preventScroll: true });
    }, [shown.length]);

    const showMore = () => {
        const next = shown.length + HOME_PLATES_STEP;
        firstAdded.current = shown.length;
        openedPlates.set(listKey, next);
        setCount(next);
        if (next > rows.length && nextPage) onPage(page + 1);
    };

    return (
        <>
            <DaySwitch value={day} onChange={onDay} now={now} />
            <ol
                ref={plates}
                className={clsx(styles.plates, ((moving && !adding) || stale) && styles.dim)}
                aria-busy={moving || loading || stale || undefined}
                data-testid="home-plates"
            >
                {note ? <li className={styles.note} role="status" data-testid="home-note">{t(`home.note.${note}`)}</li> : null}
                {shown.map((row) => (
                    <li key={row.salon.id}>
                        <SalonPlate
                            row={row}
                            day={shownDay}
                            href={salonRowHref(row, specialty, shownDay)}
                            queueOpen={queues?.has(row.salon.id) ?? false}
                            loading={loading}
                            now={now}
                        />
                    </li>
                ))}
                {more ? (
                    <li>
                        <button type="button" className={clsx('kz-press', styles.more)} onClick={showMore} disabled={moving} data-testid="home-more">
                            {t('home.plates.more')}
                            <small>{t('home.plates.count').replace('{shown}', String(shown.length)).replace('{total}', String(total))}</small>
                        </button>
                    </li>
                ) : null}
                {!more && total > page * HOME_PAGE_SIZE ? (
                    <li className={styles.note}>{t('home.plates.rest').replace('{shown}', String(shown.length)).replace('{total}', String(total))}</li>
                ) : null}
                <li><CallPlate /></li>
            </ol>
            {invite ? <InviteSign facts={facts} /> : null}
        </>
    );
}
