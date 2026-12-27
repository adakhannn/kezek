'use client';

import type { ClientAudience } from '@shared-client/audience';
import { audienceTintSide } from '@shared-client/audienceTint';
import type { SpecialtySlug } from '@shared-client/rankings';
import { formatCalendarDayShort, type VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';
import { ChevronRight, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react';

import { AudienceCatalogEmpty } from '../AudienceControls';
import { BusinessEntryLinks } from '../BusinessEntryLinks';
import { FavoritesHomeBlock } from '../favorites/FavoritesList';
import { FavoritesRoot } from '../favorites/FavoritesRoot';
import { useLanguage } from '../i18n/LanguageProvider';

import { AudienceDropdown, AudiencePrompt, useHomeAudience } from './AudienceMenu';
import { DaySwitch } from './DaySwitch';
import { HomeBookingChat } from './HomeBookingChat';
import { SalonRow, SalonRowSkeleton } from './SalonRow';
import { SearchDock, SearchFieldButton } from './SearchDock';
import { SearchSheet } from './SearchSheet';
import { ServiceTiles } from './ServiceTiles';
import {
    addCalendarDays,
    availabilityUrl,
    homeHref,
    homeToday,
    parseHomeDay,
    salonRowHref,
    splitHomeSections,
    type HomeDay,
    type HomeRow,
    type HomeSalon,
} from './homeModel';

import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { AvailabilityResponse } from '@/lib/publicAvailability';

type Translate = (key: string, fallback?: string) => string;

/** Availability of one request: `ok` answers, `error` falls back to rows without times. */
type Availability =
    | { key: string; state: 'ok'; data: AvailabilityResponse; first: boolean }
    | { key: string; state: 'error' };

export type HomeViewProps = {
    salons: HomeSalon[];
    /** The catalogue read failed (not an empty catalogue). */
    catalogFailed: boolean;
    /** Specialties with a bookable salon for the viewer's side; empty → no tiles row. */
    tiles: SpecialtySlug[];
    specialty: SpecialtySlug | null;
    q: string;
    /** The raw `d` param. */
    dayParam: string | null;
    audience: ClientAudience | null;
    signedIn: boolean;
    /** The first-visit question was answered (a side or «Всем»). */
    audienceAsked: boolean;
    page: number;
    pages: number;
    /** Some city has a public master ranking (audit P2); else the «Лучшие мастера» row is hidden. */
    topOpen?: boolean;
};

const AVAILABILITY_TIMEOUT_MS = 10_000;

export function HomeView(props: HomeViewProps) {
    const { salons, catalogFailed, tiles, specialty, q, dayParam, signedIn, page, pages } = props;
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const visitLocale = (locale === 'ky' || locale === 'en' ? locale : 'ru') as VisitLocale;
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const questionId = useId();

    const [day, setDay] = useState<HomeDay>(() => parseHomeDay(dayParam));
    const [searchOpen, setSearchOpen] = useState(false);

    // «Для кого»: the dropdown, or the first-visit question until it is answered once.
    const { audience, choose, saving, failed } = useHomeAudience(props.audience, signedIn);
    const [answered, setAnswered] = useState(props.audienceAsked);
    const [previousAsked, setPreviousAsked] = useState(props.audienceAsked);
    if (props.audienceAsked !== previousAsked) {
        setPreviousAsked(props.audienceAsked);
        if (props.audienceAsked) setAnswered(true);
    }
    const chooseAudience = useCallback((value: ClientAudience | null) => {
        setAnswered(true);
        void choose(value);
    }, [choose]);

    // ---------- availability (package S), fetched in the browser without credentials (CDN cache) ----------
    const requestUrl = availabilityUrl({ ids: salons.map((salon) => salon.id), day: day.day, specialty, audience: props.audience });
    const cache = useRef(new Map<string, Availability>());
    const [availability, setAvailability] = useState<Availability | null>(null);

    useEffect(() => {
        if (!requestUrl) return;
        const cached = cache.current.get(requestUrl);
        if (cached) {
            setAvailability(cached.state === 'ok' ? { ...cached, first: false } : cached);
            return;
        }
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), AVAILABILITY_TIMEOUT_MS);
        const first = cache.current.size === 0;
        (async () => {
            let result: Availability;
            try {
                const response = await fetch(requestUrl, { signal: controller.signal, credentials: 'omit' });
                const body = (await response.json()) as { ok?: boolean; data?: AvailabilityResponse };
                if (!response.ok || !body.ok || !body.data) throw new Error(`HTTP ${response.status}`);
                result = { key: requestUrl, state: 'ok', data: body.data, first };
                cache.current.set(requestUrl, result);
            } catch {
                if (controller.signal.aborted && cache.current.has(requestUrl)) return;
                // Availability is an enhancement: rows stay, without times (§5.13). Not cached, so a
                // later day switch tries again.
                result = { key: requestUrl, state: 'error' };
            }
            setAvailability(result);
        })();
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [requestUrl]);

    const current = availability && availability.key === requestUrl ? availability : null;
    // While another day loads for the same salons, the previous answer stays (dimmed) instead of a
    // skeleton flash; for a different list of salons it would place them wrongly, so it is dropped.
    const previous = availability?.state === 'ok'
        && salons.every((salon) => availability.data.businesses.some((item) => item.bizId === salon.id))
        ? availability
        : null;
    const shown = current ?? previous;
    const loadingFirst = !shown && Boolean(requestUrl);
    const refreshing = !current && Boolean(shown);
    const shownDay = shown?.state === 'ok' ? shown.data.day : day.day;
    const sections = splitHomeSections(salons, shown?.state === 'ok' ? shown.data : null, shownDay);
    const animate = shown?.state === 'ok' && shown.first;

    // ---------- navigation ----------
    const navigate = useCallback((href: string) => {
        startTransition(() => router.push(href, { scroll: false }));
    }, [router]);

    const changeDay = useCallback((next: HomeDay) => {
        setDay(next);
        window.history.replaceState(window.history.state, '', homeHref({ specialty, day: next, q }));
    }, [q, specialty]);

    const toggleTile = useCallback((slug: SpecialtySlug) => {
        setSearchOpen(false);
        navigate(homeHref({ specialty: slug === specialty ? null : slug, day, q }));
    }, [day, navigate, q, specialty]);

    const closeSearch = useCallback(() => setSearchOpen(false), []);
    const submitSearch = useCallback((query: string) => {
        setSearchOpen(false);
        navigate(homeHref({ specialty, day, q: query }));
    }, [day, navigate, specialty]);

    // ---------- copy ----------
    const freeTitle = (() => {
        const kind = shownDay === homeToday() ? 'today' : shownDay === addCalendarDays(homeToday(), 1) ? 'tomorrow' : 'other';
        if (kind === 'today') return translate('home.section.freeToday');
        if (kind === 'tomorrow') return translate('home.section.freeTomorrow');
        const date = formatCalendarDayShort(shownDay, visitLocale);
        return translate('home.section.freeOn').replace('{date}', visitLocale === 'ru' ? date.charAt(0).toLowerCase() + date.slice(1) : date);
    })();

    const rowsFor = (rows: HomeRow[], withStrip: boolean) => (
        <ul className="grid gap-2 min-[1100px]:grid-cols-2">
            {rows.map((row, index) => (
                <li key={row.salon.id} className="min-w-0">
                    <SalonRow
                        row={row}
                        href={salonRowHref(row, specialty, shownDay)}
                        showStrip={withStrip}
                        animateStrip={Boolean(animate) && index < 6}
                        index={index}
                    />
                </li>
            ))}
        </ul>
    );

    let lists: ReactNode;
    if (catalogFailed) {
        lists = (
            <div role="alert" data-testid="marketplace-service-unavailable">
                <EmptyState
                    title={translate('common.loadFailed.title')}
                    description={translate('common.loadFailed.message')}
                    action={
                        <a href={homeHref({ specialty, day, q })} className={buttonStyles({ variant: 'outline' })}>
                            {translate('common.loadFailed.retry')}
                        </a>
                    }
                />
            </div>
        );
    } else if (salons.length === 0) {
        if (q) {
            lists = (
                <EmptyState
                    title={translate('home.empty.title')}
                    description={translate('home.search.hint')}
                    action={<Link href={homeHref({ specialty, day })} className={buttonStyles({ variant: 'outline' })}>{translate('home.empty.showAll')}</Link>}
                />
            );
        } else if (specialty) {
            lists = (
                <EmptyState
                    title={translate('home.empty.specialty')}
                    action={<Link href={homeHref({ day })} scroll={false} className={buttonStyles({ variant: 'outline' })}>{translate('home.empty.showAll')}</Link>}
                />
            );
        } else if (props.audience) {
            lists = <AudienceCatalogEmpty audience={props.audience} signedIn={signedIn} />;
        } else {
            lists = <EmptyState title={translate('home.empty.title')} description={translate('home.empty')} />;
        }
    } else if (loadingFirst) {
        lists = (
            <Section title={q ? null : freeTitle}>
                <div className="grid gap-2 min-[1100px]:grid-cols-2" aria-busy="true" data-testid="home-loading">
                    {Array.from({ length: Math.min(salons.length, 4) }).map((_, index) => <SalonRowSkeleton key={index} />)}
                </div>
            </Section>
        );
    } else if (sections.kind === 'plain') {
        lists = <Section title={q ? null : translate('home.list.title')}>{rowsFor(sections.rows, false)}</Section>;
    } else if (q) {
        lists = <Section title={null}>{rowsFor([...sections.free, ...sections.later], true)}</Section>;
    } else {
        lists = (
            <>
                <Section title={freeTitle} testId="home-section-free">
                    {sections.free.length > 0 ? rowsFor(sections.free, true) : (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-card)] bg-[var(--surface-card)] px-3 py-2.5" data-testid="home-all-booked">
                            <p className="kz-type-body text-[var(--text-secondary)]">{translate('home.section.allBooked')}</p>
                            {shownDay === homeToday() ? (
                                <button
                                    type="button"
                                    onClick={() => changeDay({ kind: 'tomorrow', day: addCalendarDays(homeToday(), 1) })}
                                    className="kz-type-button inline-flex min-h-11 items-center text-[var(--accent-text)] underline-offset-4 hover:underline"
                                >
                                    {translate('home.section.seeTomorrow')}
                                </button>
                            ) : null}
                        </div>
                    )}
                </Section>
                {sections.later.length > 0 ? (
                    <Section title={translate('home.section.later')} testId="home-section-later">{rowsFor(sections.later, false)}</Section>
                ) : null}
            </>
        );
    }

    return (
        <div className="mx-auto w-full max-w-[1180px] px-4 pt-3 sm:px-6 min-[900px]:pb-12 min-[900px]:pt-8 lg:px-8">
            <div className="min-[900px]:grid min-[900px]:grid-cols-[360px_minmax(0,1fr)] min-[900px]:items-start min-[900px]:gap-10">
                <section className="min-[900px]:sticky min-[900px]:top-4" aria-labelledby={questionId}>
                    <div
                        className="kz-audience-header flex items-center justify-between gap-3"
                        data-audience-tint={audienceTintSide(audience) ?? undefined}
                        data-testid="home-header"
                    >
                        <h1 id={questionId} className="kz-type-display text-balance text-[var(--text-primary)]">{translate('home.question')}</h1>
                        {answered ? <AudienceDropdown audience={audience} saving={saving} onChoose={chooseAudience} /> : null}
                    </div>
                    {!answered ? (
                        <div className="mt-3">
                            <AudiencePrompt saving={saving} onChoose={chooseAudience} />
                        </div>
                    ) : null}
                    {failed ? <p role="alert" className="kz-type-caption mt-2 text-[var(--status-danger)]">{translate('audience.saveError')}</p> : null}
                    <ServiceTiles className="mt-3.5" slugs={tiles} selected={specialty} onToggle={toggleTile} labelledBy={questionId} />
                    <div className="mt-3">
                        <DaySwitch value={day} onChange={changeDay} />
                    </div>
                    <div className="mt-3 hidden min-[900px]:flex">
                        <SearchFieldButton query={q} onOpen={() => setSearchOpen(true)} />
                    </div>
                </section>

                <div
                    className={clsx('mt-6 min-w-0 transition-opacity duration-[var(--motion-base)] min-[900px]:mt-0', (pending || refreshing) && 'opacity-60')}
                    aria-busy={pending || refreshing || undefined}
                >
                    {q ? (
                        <div className="mb-2 flex items-center justify-between gap-2" data-testid="home-search-results">
                            <h2 className="kz-type-headline min-w-0 break-words text-[var(--text-primary)]">
                                {translate('home.search.resultsFor').replace('{q}', q)}
                            </h2>
                            <Link
                                href={homeHref({ specialty, day })}
                                scroll={false}
                                aria-label={translate('home.search.clear')}
                                className="kz-press kz-press-sm -mr-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
                            >
                                <X aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
                            </Link>
                        </div>
                    ) : null}

                    <div className="space-y-6">
                        {/* «Избранное» (favorites CONTRACT §5A): signed-in clients with saved salons, not in search results. */}
                        {!q ? <FavoritesHomeBlock signedIn={signedIn} /> : null}
                        {lists}
                        {/* Under the list (audit U10): the day switch stays right above the salons, and an answer
                            of the chat grows downwards instead of pushing the list. */}
                        {!q ? <HomeBookingChat /> : null}
                    </div>

                    {pages > 1 ? <Pagination page={page} pages={pages} hrefFor={(next) => `${homeHref({ specialty, day, q })}${homeHref({ specialty, day, q }).includes('?') ? '&' : '?'}page=${next}`} t={translate} /> : null}

                    <nav aria-label={translate('home.more.map')} className="mt-6 rounded-[var(--radius-card)] bg-[var(--surface-card)]">
                        <RowLink href="/map" label={translate('home.more.map')} />
                        {props.topOpen ? <RowLink href="/top" label={translate('ratings.nav.top', 'Лучшие мастера')} divided /> : null}
                    </nav>

                    <section aria-labelledby="home-for-business" className="mt-6">
                        <h2 id="home-for-business" className="kz-type-caption mb-1 px-3 font-semibold text-[var(--text-secondary)]">
                            {translate('cabinet.forBusiness.title')}
                        </h2>
                        <div className="rounded-[var(--radius-card)] bg-[var(--surface-card)]">
                            <BusinessEntryLinks />
                        </div>
                    </section>
                </div>
            </div>

            <SearchDock query={q} onOpen={() => setSearchOpen(true)} />
            <SearchSheet
                open={searchOpen}
                initialQuery={q}
                audience={props.audience}
                tiles={tiles}
                selectedSpecialty={specialty}
                onClose={closeSearch}
                onSubmit={submitSearch}
                onTile={toggleTile}
            />
            <FavoritesRoot />
        </div>
    );
}

function Section({ title, testId, children }: { title: string | null; testId?: string; children: ReactNode }) {
    const id = useId();
    if (!title) return <section data-testid={testId}>{children}</section>;
    return (
        <section aria-labelledby={id} data-testid={testId}>
            <h2 id={id} className="kz-type-headline mb-2 text-[var(--text-primary)]">{title}</h2>
            {children}
        </section>
    );
}

function RowLink({ href, label, divided = false }: { href: string; label: string; divided?: boolean }) {
    return (
        <Link
            href={href}
            className={clsx(
                'kz-select kz-type-body-medium flex min-h-12 items-center justify-between gap-3 px-3 text-[var(--text-primary)] first:rounded-t-[var(--radius-card)] last:rounded-b-[var(--radius-card)] hover:bg-[var(--surface-raised)]',
                divided && 'border-t border-[var(--border-subtle)]',
            )}
        >
            <span>{label}</span>
            <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.7} />
        </Link>
    );
}

function Pagination({ page, pages, hrefFor, t }: { page: number; pages: number; hrefFor: (page: number) => string; t: Translate }) {
    const disabled = 'pointer-events-none opacity-50';
    return (
        <nav className="mt-4 flex items-center justify-between gap-3">
            <Link href={page <= 1 ? '#' : hrefFor(page - 1)} aria-disabled={page <= 1} className={buttonStyles({ variant: 'outline', className: page <= 1 ? disabled : undefined })}>
                {t('home.pagination.prev')}
            </Link>
            <span className="kz-tabular kz-type-caption text-[var(--text-secondary)]">
                {t('home.pagination.page').replace('{page}', String(page))} {t('home.pagination.of').replace('{pages}', String(pages))}
            </span>
            <Link href={page >= pages ? '#' : hrefFor(page + 1)} aria-disabled={page >= pages} className={buttonStyles({ variant: 'outline', className: page >= pages ? disabled : undefined })}>
                {t('home.pagination.next')}
            </Link>
        </nav>
    );
}
