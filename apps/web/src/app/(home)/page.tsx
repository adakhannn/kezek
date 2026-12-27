import type { Metadata, Viewport } from 'next';

import { HomeView } from '../_components/home/HomeView';
import { HOME_PAGES_TOGETHER, HOME_SEARCH_MAX, parseHomeDay, parseHomeKind, parseHomeSpecialty } from '../_components/home/homeModel';
import { getServerLocale, getT } from '../_components/i18n/server';

import { HomeViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadHomeFacts, loadHomeKinds, loadHomeList, loadHomeTimes } from '@/lib/homeCatalog';
import { loadHomeFavorites, loadHomeVisit } from '@/lib/homeViewer';
import { generateAlternates } from '@/lib/seo';
import { hasWorkspace } from '@/lib/shellAccount';
import { getShellViewer } from '@/lib/shellViewer';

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
 * Home «Живые таблички» (direction §5.1). Only who is looking is waited for: the side and the client's own visit decide what the page starts
 * with. The list, the free time, the kinds of service and the rest are sent as they become known.
 */
export default async function Home({ searchParams }: { searchParams?: Promise<SearchParams> }) {
    const params = (await searchParams) ?? {};
    const now = new Date();
    const q = (first(params.q) ?? '').trim().slice(0, HOME_SEARCH_MAX);
    const cat = parseHomeKind(first(params.cat));
    const specialty = parseHomeSpecialty(first(params.s), first(params.specialty));
    const page = Math.min(HOME_PAGES_TOGETHER, Math.max(1, Number.parseInt(first(params.page) ?? '1', 10) || 1));
    const { day } = parseHomeDay(first(params.d), now);

    // «Для кого» (docs/AUDIENCE_SPLIT.md): the cookie or the profile; links need not carry it.
    const [{ audience, signedIn }, viewer, visit] = await Promise.all([
        resolveViewerAudience(),
        getShellViewer(),
        getShellViewer().then(loadHomeVisit),
    ]);
    const list = loadHomeList({ audience, q, cat, specialty, page });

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
                visit={visit}
                invite={viewer.status !== 'signed-in' || !hasWorkspace(viewer.roles)}
                kinds={loadHomeKinds(audience, cat)}
                list={list}
                times={list.then((places) => loadHomeTimes(places, { day, specialty, audience }))}
                favorites={loadHomeFavorites(viewer)}
                facts={loadHomeFacts()}
            />
        </>
    );
}
