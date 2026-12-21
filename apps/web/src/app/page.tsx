import type { Metadata } from 'next';

import { HomeView } from './_components/home/HomeView';
import { parseHomeSpecialty, type HomeSalon } from './_components/home/homeModel';
import { getT, getServerLocale } from './_components/i18n/server';

import { HomeViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadHomeCatalog, loadHomeTiles } from '@/lib/homeCatalog';
import { logWarn } from '@/lib/log';
import { readOpenRankingCities } from '@/lib/rankings/rankingsOpen';
import { generateAlternates } from '@/lib/seo';

/**
 * Direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §4.2): `s` = specialty tile (`specialty` from
 * package S5 still works), `d` = today|tomorrow|YYYY-MM-DD, `q` = search. `cat` (old category chips) is
 * still honoured for old links but has no control any more.
 */
type SearchParams = { q?: string; cat?: string; page?: string; s?: string; specialty?: string; d?: string };

export async function generateMetadata(): Promise<Metadata> {
    const locale = await getServerLocale();
    const t = getT(locale);

    return {
        title: t('home.seo.title'),
        description: t('home.seo.description'),
        alternates: generateAlternates('/'),
    };
}

/**
 * Home C «Ритм» (direction §5.1): «Что сделаем?» with the specialty tiles, Сегодня / Завтра / Другой
 * день, salons split into «Свободно …» and «Позже» by their nearest free time (fetched in the browser
 * from GET /api/public/availability), search docked at the bottom on phones. The server loads the
 * catalogue page, the branches (for the address of the branch a time belongs to) and the tiles.
 */
export default async function Home({
    searchParams,
}: {
    searchParams?: Promise<SearchParams>;
}) {
    const params = (await searchParams) ?? {};
    const q = (params.q ?? '').trim();
    const cat = params.cat ?? '';
    const specialty = parseHomeSpecialty(params.s, params.specialty);
    const pageNum = Math.max(1, Number.parseInt(params.page || '1', 10) || 1);
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the cookie or the profile; links need not carry it.
    const viewer = await resolveViewerAudience();

    let pages = 1;
    let salons: HomeSalon[] = [];
    let catalogFailed = false;
    // Public data, cached for every visitor with the same side and filters (audit A1, lib/homeCatalog.ts).
    const tilesRead = loadHomeTiles(viewer.audience);
    const openRankingCitiesRead = readOpenRankingCities();
    try {
        const catalog = await loadHomeCatalog({ audience: viewer.audience, q, cat, specialty, page: pageNum });
        salons = catalog.salons;
        pages = catalog.pages;
    } catch (error) {
        catalogFailed = true;
        logWarn('Home', 'Marketplace data is unavailable', error);
    }
    // The tiles, the day switch and the search stay when only the list failed (§5.1 states).
    const [tiles, openRankingCities] = await Promise.all([tilesRead, openRankingCitiesRead]);

    return (
        <div className="min-h-screen">
            <HomeViewTracker />
            <HomeView
                salons={salons}
                catalogFailed={catalogFailed}
                tiles={tiles}
                specialty={specialty}
                q={q}
                dayParam={params.d ?? null}
                audience={viewer.audience}
                signedIn={viewer.signedIn}
                audienceAsked={viewer.asked ?? viewer.audience !== null}
                page={pageNum}
                pages={pages}
                topOpen={openRankingCities.length > 0}
            />
        </div>
    );
}
