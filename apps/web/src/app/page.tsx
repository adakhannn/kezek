import type { SpecialtySlug } from '@shared-client/rankings';
import type { Metadata } from 'next';

import { HomeView } from './_components/home/HomeView';
import { HOME_TILE_SLUGS, parseHomeSpecialty, type HomeSalon } from './_components/home/homeModel';
import { getT, getServerLocale } from './_components/i18n/server';

import { HomeViewTracker } from '@/lib/analyticsTrackEvent';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { logWarn } from '@/lib/log';
import { publicBusinessSearchFilter } from '@/lib/publicBusinessSearchFilter';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';
import { specialtiesAmong, specialtyBusinessIds } from '@/lib/publicSpecialties';
import { generateAlternates } from '@/lib/seo';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

/**
 * One catalogue page = one availability request (package S answers up to 20 salons), so sections are
 * sorted within these 20 (plan, W2 risk: revisit past ~40 bookable salons).
 */
const PAGE_SIZE = 20;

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

type BusinessRow = {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    review_avg: number | null;
    review_count: number | null;
    logo_url?: string | null;
    cover_url?: string | null;
};

type BranchRow = { id: string; biz_id: string; name: string | null; address: string | null };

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
    let tiles: SpecialtySlug[] = [];
    let catalogFailed = false;
    let tilesRead: Promise<SpecialtySlug[]> | null = null;

    try {
        const supabase = await createSupabaseServerClient();
        // Only businesses a client can really book (package 3); with a chosen side, those with services for it.
        const bookable = await loadBookableBusinessIds(supabase, viewer.audience);
        if (!bookable.ok) {
            throw bookable.error;
        }

        // Tiles: specialties with a bookable salon for this side. A failed read hides the tiles only
        // (they are a filter, not content — direction §3.1).
        tilesRead = specialtiesAmong(supabase, bookable.ids, viewer.audience).then((result) => {
            if (!result.ok) {
                logWarn('Home', 'Specialty tiles are unavailable', result.error);
                return [] as SpecialtySlug[];
            }
            const available = new Set(result.data.map((item) => item.slug));
            return HOME_TILE_SLUGS.filter((slug) => available.has(slug));
        });

        let catalogIds = bookable.ids;
        if (specialty) {
            const narrowed = await specialtyBusinessIds(supabase, catalogIds, specialty, viewer.audience);
            if (!narrowed.ok) {
                throw narrowed.error;
            }
            catalogIds = narrowed.ids;
        }

        let query = supabase
            .from('businesses')
            .select('id,slug,name,address,review_avg,review_count,logo_url,cover_url', { count: 'exact' })
            .eq('is_approved', true)
            .in('id', catalogIds);

        if (q) {
            query = query.or(publicBusinessSearchFilter(q));
        }

        if (cat) {
            query = query.contains('categories', [cat]);
        }

        const from = (pageNum - 1) * PAGE_SIZE;
        query = query
            .range(from, from + PAGE_SIZE - 1)
            .order('review_avg', { ascending: false, nullsFirst: false })
            .order('review_count', { ascending: false })
            .order('name', { ascending: true });

        const { data: businesses, count, error: businessesError } = await query;
        if (businessesError) {
            throw businessesError;
        }

        pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
        const rows = (businesses as BusinessRow[] | null) ?? [];

        const branchesByBiz = new Map<string, BranchRow[]>();
        if (rows.length > 0) {
            const { data: branchesData, error: branchesError } = await supabase
                .from('branches')
                .select('id, biz_id, name, address')
                .in('biz_id', rows.map((row) => row.id))
                .eq('is_active', true)
                .order('name', { ascending: true });
            if (branchesError) {
                throw branchesError;
            }
            for (const branch of (branchesData ?? []) as BranchRow[]) {
                branchesByBiz.set(branch.biz_id, [...(branchesByBiz.get(branch.biz_id) ?? []), branch]);
            }
        }

        salons = rows.map((row) => ({
            id: row.id,
            slug: row.slug,
            name: row.name,
            address: row.address,
            review_avg: row.review_avg,
            review_count: row.review_count ?? 0,
            logo_url: row.logo_url ?? null,
            cover_url: row.cover_url ?? null,
            branches: (branchesByBiz.get(row.id) ?? []).map((branch) => ({ id: branch.id, name: branch.name, address: branch.address })),
        }));
        tiles = await tilesRead;
    } catch (error) {
        catalogFailed = true;
        logWarn('Home', 'Marketplace data is unavailable', error);
        // The tiles, the day switch and the search stay when only the list failed (§5.1 states).
        tiles = tilesRead ? await tilesRead.catch(() => []) : [];
    }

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
            />
        </div>
    );
}
