'use client';

import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useOptimistic, useState, useTransition } from 'react';

import { useAudienceChoice } from '../AudienceControls';

import { AudienceSheet } from './AudienceMenu';
import { HomeBoard } from './HomeBoard';
import { HomeFront } from './HomeFront';
import { HowItWorks } from './HowItWorks';
import {
    HOME_TIMES_STALE_MS,
    chosenHomeDay,
    homeDayParam,
    homeHref,
    homeVisitUntil,
    type HomeDay,
    type HomeFacts,
    type HomeFilters,
    type HomeFirst,
    type HomeKind,
    type HomeList,
    type HomeTimes,
    type HomeVisitAnswer,
} from './homeModel';

import { rememberVisitAhead } from '@/lib/viewerMemory';

export type HomeViewProps = {
    /** The moment the server made the page. */
    now: string;
    q: string;
    cat: string | null;
    specialty: SpecialtySlug | null;
    page: number;
    audience: ClientAudience | null;
    signedIn: boolean;
    /** The account of who is signed in, for what the browser remembers about them. */
    viewerId: string | null;
    visit: HomeVisitAnswer;
    /** While the visit is not known: whether to keep its place. */
    visitExpected: boolean;
    /** The invitation for a business; not for who has a workspace. */
    invite: boolean;
    kinds: Promise<HomeKind[]>;
    /** The places of last time, for the moment the present list takes. */
    first: Promise<HomeFirst | null>;
    list: Promise<HomeList>;
    times: Promise<HomeTimes>;
    /** The branches a signed-in client has saved. */
    favorites: Promise<string[]>;
    facts: Promise<HomeFacts>;
};

/**
 * Home «Живые таблички» (direction §5.1): the violet front with the search, then the board where every place hangs with its nearest free
 * time. The filters live in the address; the day changes without the server, everything else asks it for another list.
 */
export function HomeView({ now: moment, q, cat, specialty, page, audience: side, signedIn, viewerId, visit, visitExpected, invite, kinds, first, list, times, favorites, facts }: HomeViewProps) {
    const router = useRouter();
    const now = useMemo(() => new Date(moment), [moment]);
    const dayParam = useSearchParams().get('d');
    const chosen = useMemo(() => chosenHomeDay(dayParam, now), [dayParam, now]);
    const [moving, startMoving] = useTransition();
    const [adding, setAdding] = useState(false);
    const [sheetOpen, setSheetOpen] = useState(false);
    const [goneVisit, setGoneVisit] = useState<string | null>(null);
    // The button answers at once; the list follows.
    const [kind, showKind] = useOptimistic(cat);

    const refresh = useCallback(() => {
        setAdding(false);
        startMoving(() => router.refresh());
    }, [router]);
    const { audience, choose, saving, failed } = useAudienceChoice({ initial: side, signedIn, onChanged: refresh });

    useEffect(() => {
        const since = Date.now();
        const onVisible = () => {
            if (document.visibilityState === 'visible' && Date.now() - since > HOME_TIMES_STALE_MS) router.refresh();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [moment, router]);

    // The next time the page is opened it knows beforehand whether to keep a place for a visit.
    useEffect(() => {
        if (!viewerId) return;
        let mounted = true;
        (async () => {
            const known = await visit;
            if (mounted && known !== undefined) rememberVisitAhead(viewerId, known && homeVisitUntil(known));
        })().catch(() => {
            // The page was cut off before the answer came: what is remembered stays.
        });
        return () => { mounted = false; };
    }, [viewerId, visit]);

    /** Another list. The search corrects itself word by word, so it takes the place of the previous address. */
    const go = useCallback((filters: Omit<HomeFilters, 'day'>, how: 'push' | 'replace') => {
        setAdding(Boolean(filters.page));
        startMoving(() => {
            showKind(filters.cat ?? null);
            router[how](homeHref({ ...filters, day: chosen }), { scroll: false });
        });
    }, [chosen, router, showKind]);

    const search = useCallback((query: string) => go({ cat, specialty, q: query }, 'replace'), [cat, go, specialty]);
    const changeDay = (day: HomeDay) => {
        // Next hears it and `useSearchParams` follows; the server is not asked.
        window.history.replaceState(null, '', homeHref({ cat, specialty, day, q, page }));
    };
    /** Without the filters, the side among them. */
    const widen = (query: string) => {
        if (audience) void choose(null);
        go({ q: query }, 'push');
    };

    const onVisitGone = useCallback((id: string) => {
        setGoneVisit(id);
        refresh();
    }, [refresh]);

    const kept = Object.fromEntries(Object.entries({ cat, s: specialty, d: chosen ? homeDayParam(chosen) : null })
        .filter((entry): entry is [string, string] => entry[1] !== null));

    return (
        <>
            <HomeFront
                q={q}
                kind={kind}
                specialty={specialty}
                kinds={kinds}
                audience={audience}
                audienceSaving={saving}
                audienceFailed={failed}
                kept={kept}
                now={now}
                visit={visit}
                visitExpected={visitExpected}
                goneVisit={goneVisit}
                onVisitGone={onVisitGone}
                onSearch={search}
                onKind={(slug) => go({ cat: slug, specialty, q }, 'push')}
                onSpecialtyOff={() => go({ cat, q }, 'push')}
                onAudience={() => setSheetOpen(true)}
            />
            <HomeBoard
                first={first}
                list={list}
                times={times}
                favorites={favorites}
                facts={facts}
                kinds={kinds}
                cat={cat}
                specialty={specialty}
                q={q}
                page={page}
                audience={side}
                chosen={chosen}
                now={now}
                moment={moment}
                moving={moving}
                adding={adding}
                invite={invite}
                onDay={changeDay}
                onPage={(next) => go({ cat, specialty, q, page: next }, 'replace')}
                onShowAll={() => widen('')}
                onEverywhere={() => widen(q)}
                onRetry={refresh}
            />
            <HowItWorks facts={facts} />
            <AudienceSheet open={sheetOpen} audience={audience} onClose={() => setSheetOpen(false)} onChoose={(value) => void choose(value)} />
        </>
    );
}
