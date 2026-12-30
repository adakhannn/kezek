import type { Metadata, Viewport } from 'next';

import { HomeView } from '../_components/home/HomeView';
import { HOME_PAGES_TOGETHER, HOME_SEARCH_MAX, parseHomeDay, parseHomeKind, parseHomeSpecialty } from '../_components/home/homeModel';
import { getServerLocale, getT } from '../_components/i18n/server';

import { HomeViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadHomeBoard, loadHomeFacts, loadHomeKinds } from '@/lib/homeCatalog';
import { loadHomeViewer } from '@/lib/homeViewer';
import { generateAlternates } from '@/lib/seo';
import { hasWorkspace } from '@/lib/shellAccount';
import { getViewerAtHand } from '@/lib/viewerAtHand';

/**
 * The filters of the address (docs/design/CLIENT_DESIGN_DIRECTION.md §4.2): `cat` = kind of service, `d` = today|tomorrow|YYYY-MM-DD,
 * `q` = search, `page` = how many parts of the list are open; `s` (or `specialty`) = the specialty tile of an old link.
 */
type SearchParams = Partial<Record<'q' | 'cat' | 'page' | 's' | 'specialty' | 'd', string | string[]>>;

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/** The browser paints its bar as the front of this page (`--facade`). */
export const viewport: Viewport = {
    themeColor: [
        { media: '(prefers-color-scheme: light)', color: '#6d35d0' },
        { media: '(prefers-color-scheme: dark)', color: '#3f1a8f' },
    ],
};

export async function generateMetadata(): Promise<Metadata> {
    const t = getT(await getServerLocale());
    return {
        title: t('home.seo.title'),
        description: t('home.seo.description'),
        alternates: generateAlternates('/'),
    };
}

/**
 * Home «Живые таблички» (direction §5.1). The page waits for nothing that the browser remembers: who is looking, their side, and whether a visit of
 * theirs is ahead (W-007). The places of last time are there at once; the visit itself, the present list, the free time and the rest are sent as they
 * become known. Nothing is asked for later than it can be: after a quiet while the database is slow to answer every question.
 */
export default async function Home({ searchParams }: { searchParams?: Promise<SearchParams> }) {
    const params = (await searchParams) ?? {};
    const now = new Date();
    const q = (first(params.q) ?? '').trim().slice(0, HOME_SEARCH_MAX);
    const cat = parseHomeKind(first(params.cat));
    const specialty = parseHomeSpecialty(first(params.s), first(params.specialty));
    const page = Math.min(HOME_PAGES_TOGETHER, Math.max(1, Number.parseInt(first(params.page) ?? '1', 10) || 1));
    const { day } = parseHomeDay(first(params.d), now);

    const own = loadHomeViewer();
    const facts = loadHomeFacts();
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the cookie or the profile; links need not carry it. The lists wait for it and not for the visit.
    const lists = resolveViewerAudience().then(({ audience, signedIn }) => ({
        audience,
        signedIn,
        kinds: loadHomeKinds(audience, cat),
        board: loadHomeBoard({ audience, q, cat, specialty, page }, day),
    }));
    const [{ audience, signedIn, kinds, board }, { viewer }, expected] = await Promise.all([lists, getViewerAtHand(), own.expected]);
    // With nothing to go by the page waits for the visit: it hangs above everything else, and the page would jump when it comes.
    const visit = expected === null ? await own.visit : own.visit;

    return (
        <>
            <HomeViewTracker />
            <HomeView
                now={now.toISOString()}
                q={q}
                cat={cat}
                specialty={specialty}
                page={page}
                audience={audience}
                signedIn={signedIn}
                viewerId={viewer.status === 'signed-in' ? viewer.userId : null}
                visit={visit}
                visitExpected={expected === true}
                invite={viewer.status !== 'signed-in' || !hasWorkspace(viewer.roles)}
                kinds={kinds}
                first={board.first}
                list={board.list}
                times={board.times}
                favorites={own.favorites}
                facts={facts}
            />
        </>
    );
}
