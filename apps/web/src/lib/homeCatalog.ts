import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import {
    HOME_PAGE_SIZE,
    HOME_PAGES_TOGETHER,
    byPage,
    joinAvailability,
    type HomeFacts,
    type HomeKind,
    type HomeList,
    type HomeSalon,
    type HomeTimes,
    type MobileHomeDto,
} from '@/app/_components/home/homeModel';
import { keepAnswer } from '@/lib/keepAnswer';
import { logWarn } from '@/lib/log';
import { loadPublicAvailability, type AvailabilityResponse } from '@/lib/publicAvailability';
import { loadCatalogPage, type CatalogBusinessRow } from '@/lib/publicCatalog';
import { loadPublicCategoryLabels } from '@/lib/publicCategoryLabels';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbQueryClient } from '@/lib/supabaseTypes';

/**
 * The home catalog (audit A1): public data only, read with the anonymous client (no cookies), so one answer
 * serves every visitor with the same side, search, category, specialty and page, and is kept for
 * HOME_CATALOG_TTL_S seconds and not shown after that (lib/keepAnswer). Who is looking (the side from the cookie
 * or profile, the language) is read by the page before the call and passed in. A failed read throws and is not kept.
 */
export const HOME_CATALOG_TTL_S = 120;
/** Free time goes stale sooner; the same minute as the CDN keeps the browser's request. */
const HOME_TIMES_TTL_S = 60;
/** The buttons over the list: the kinds with the most places. */
const HOME_KINDS_MAX = 12;
/** What the catalogue function answers at once, and how many such answers the kinds are counted from. */
const KINDS_PAGE = 50;
const KINDS_PAGES_MAX = 10;

export type HomeCatalogQuery = { audience: ClientAudience | null; q: string; cat: string | null; specialty: SpecialtySlug | null; page: number };
export type HomeCatalog = { salons: HomeSalon[]; total: number };

type BranchRow = { id: string; biz_id: string; name: string | null; address: string | null };

const firstKind = (row: CatalogBusinessRow): string | undefined => row.categories?.find(Boolean);

/** Places whose clients may queue themselves. A mark on the plate, not the plate: a failed read hides the marks only. */
async function readQueuePlaces(supabase: ReturnType<typeof createSupabaseAnonClient>, ids: string[]): Promise<Set<string>> {
    const { data, error } = await supabase.from('businesses').select('id, walk_in_queue_mode').in('id', ids);
    if (error) logWarn('Home', 'Queue settings are unavailable', error);
    return new Set((data ?? []).filter((row) => row.walk_in_queue_mode === 'clients').map((row) => row.id));
}

export async function readHomeCatalog(query: HomeCatalogQuery): Promise<HomeCatalog> {
    const supabase = createSupabaseAnonClient();
    const page = await loadCatalogPage(supabase, {
        audience: query.audience,
        q: query.q,
        cat: query.cat ?? undefined,
        specialty: query.specialty,
        order: 'rating',
        limit: HOME_PAGE_SIZE,
        offset: (query.page - 1) * HOME_PAGE_SIZE,
    });
    if (!page.ok) throw page.error;

    const rows = page.rows;
    if (rows.length === 0) return { total: page.total, salons: [] };
    // At most HOME_PAGE_SIZE ids: the page's own businesses.
    const ids = rows.map((row) => row.id);
    const [branches, labels, queues] = await Promise.all([
        supabase
            .from('branches')
            .select('id, biz_id, name, address')
            .in('biz_id', ids)
            .eq('is_active', true)
            .order('name', { ascending: true }),
        loadPublicCategoryLabels(supabase, rows.map((row) => firstKind(row) ?? '')),
        readQueuePlaces(supabase, ids),
    ]);
    if (branches.error) throw branches.error;
    const branchesByBiz = new Map<string, BranchRow[]>();
    for (const branch of (branches.data ?? []) as BranchRow[]) {
        branchesByBiz.set(branch.biz_id, [...(branchesByBiz.get(branch.biz_id) ?? []), branch]);
    }

    return {
        total: page.total,
        salons: rows.map((row) => {
            const slug = firstKind(row);
            return {
                id: row.id,
                slug: row.slug,
                name: row.name,
                address: row.address,
                kind: slug && labels[slug] ? { slug, name: labels[slug] } : null,
                review_avg: row.review_avg === null || row.review_avg === undefined ? null : Number(row.review_avg),
                review_count: row.review_count ?? 0,
                logo_url: row.logo_url ?? null,
                cover_url: row.cover_url ?? null,
                liveQueue: queues.has(row.id),
                branches: (branchesByBiz.get(row.id) ?? []).map((branch) => ({ id: branch.id, name: branch.name, address: branch.address })),
            };
        }),
    };
}

/** The kinds of service somebody can be booked for (for this side), the most common first. */
export async function readHomeKinds(audience: ClientAudience | null): Promise<HomeKind[]> {
    const supabase = createSupabaseAnonClient();
    const places = new Map<string, number>();
    for (let page = 0; page < KINDS_PAGES_MAX; page += 1) {
        const answer = await loadCatalogPage(supabase, { audience, order: 'name', limit: KINDS_PAGE, offset: page * KINDS_PAGE });
        if (!answer.ok) throw answer.error;
        for (const row of answer.rows) {
            for (const slug of new Set(row.categories ?? [])) if (slug) places.set(slug, (places.get(slug) ?? 0) + 1);
        }
        if (answer.rows.length < KINDS_PAGE || (page + 1) * KINDS_PAGE >= answer.total) break;
    }
    const labels = await loadPublicCategoryLabels(supabase, [...places.keys()]);
    return [...places]
        .filter(([slug]) => labels[slug])
        .map(([slug, count]) => ({ slug, name: labels[slug], count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'))
        .slice(0, HOME_KINDS_MAX)
        .map(({ slug, name }) => ({ slug, name }));
}

async function readHomeFacts(): Promise<HomeFacts> {
    const [queues, billing] = await Promise.all([
        createSupabaseAnonClient().from('businesses').select('id').eq('is_approved', true).eq('in_catalog', true).eq('walk_in_queue_mode', 'clients').limit(1),
        getServiceClient().from('billing_settings').select('launched_at').eq('id', true).maybeSingle(),
    ]);
    if (queues.error) throw queues.error;
    if (billing.error) throw billing.error;
    return { queueExists: (queues.data ?? []).length > 0, free: billing.data !== null && !billing.data.launched_at };
}

type TimesQuery = { ids: string[]; day: string; specialty: SpecialtySlug | null; audience: ClientAudience | null };

async function readHomeTimes(query: TimesQuery): Promise<AvailabilityResponse> {
    const answer = await loadPublicAvailability({
        db: getServiceClient() as DbQueryClient,
        query: {
            day: query.day, bizIds: query.ids, slug: null, branchId: null, specialty: query.specialty, audience: query.audience,
            serviceIds: null, staffId: null,
        },
    });
    if (!answer.ok) throw new Error(answer.message);
    return answer.data;
}

/** The places whose masters take people from the live queue at this moment, by the rule of the join itself (public.walk_in_masters_today). */
async function readOpenQueues(ids: string[]): Promise<string[]> {
    const admin = getServiceClient();
    const open = await Promise.all(ids.map(async (id) => {
        const { data, error } = await admin.rpc('walk_in_masters_today', { p_biz: id });
        if (error) throw error;
        return (data ?? []).length > 0;
    }));
    return ids.filter((_, index) => open[index]);
}

const keptPage = keepAnswer(readHomeCatalog, { name: 'home-catalog-v3', seconds: HOME_CATALOG_TTL_S, tag: 'home-catalog' });
const keptKinds = keepAnswer(readHomeKinds, { name: 'home-kinds-v1', seconds: HOME_CATALOG_TTL_S, tag: 'home-catalog' });
const keptTimes = keepAnswer(readHomeTimes, { name: 'home-times-v1', seconds: HOME_TIMES_TTL_S, tag: 'home-catalog' });
const keptFacts = keepAnswer(readHomeFacts, { name: 'home-facts-v2', seconds: HOME_CATALOG_TTL_S, tag: 'home-catalog' });
const keptQueues = keepAnswer(readOpenQueues, { name: 'home-queues-v1', seconds: HOME_TIMES_TTL_S, tag: 'home-catalog' });

/** Pages 1…`page` of the list as one: «Показать ещё» only adds plates. A failure is an answer too: the front of the page stays. */
export async function loadHomeList(query: HomeCatalogQuery): Promise<HomeList> {
    try {
        const upTo = Math.min(Math.max(1, query.page), HOME_PAGES_TOGETHER);
        const pages = await Promise.all(Array.from({ length: upTo }, (_, index) => keptPage({ ...query, page: index + 1 })));
        // A place can move between two pages that were read at different moments.
        const salons = new Map(pages.flatMap((page) => page.salons).map((salon) => [salon.id, salon]));
        return { ok: true, total: pages[0].total, salons: [...salons.values()] };
    } catch (error) {
        logWarn('Home', 'Marketplace data is unavailable', error);
        return { ok: false };
    }
}

/**
 * The kinds are a filter, not content: a failed read hides them only. `cat`, the chosen one, is among them even when no place has it any
 * more: the filter that is on can be seen and taken off.
 */
export async function loadHomeKinds(audience: ClientAudience | null, cat: string | null): Promise<HomeKind[]> {
    let kinds: HomeKind[] = [];
    try {
        kinds = await keptKinds(audience);
        if (!cat || kinds.some((kind) => kind.slug === cat)) return kinds;
        const labels = await loadPublicCategoryLabels(createSupabaseAnonClient(), [cat]);
        return [{ slug: cat, name: labels[cat] ?? cat }, ...kinds];
    } catch (error) {
        logWarn('Home', 'Kinds of service are unavailable', error);
        return cat ? [{ slug: cat, name: cat }, ...kinds] : kinds;
    }
}

/** What cannot be read is not promised. */
export async function loadHomeFacts(): Promise<HomeFacts> {
    try {
        return await keptFacts();
    } catch (error) {
        logWarn('Home', 'The facts of the page are unavailable', error);
        return { queueExists: false, free: false };
    }
}

/** The places whose live queue takes people at this moment; a mark on the plate, so what could not be read is not claimed. */
async function loadOpenQueues(salons: readonly HomeSalon[]): Promise<string[]> {
    try {
        return await keptQueues(salons.filter((salon) => salon.liveQueue).map((salon) => salon.id).sort());
    } catch (error) {
        logWarn('Home', 'Open queues are unavailable', error);
        return [];
    }
}

/**
 * The free time of the page's day, sent with the page: on a slow line the second request of the browser came seconds later. Null when it
 * could not be read: the browser asks once more, and without an answer the plates hang without a time.
 */
export async function loadHomeTimes(list: HomeList, { day, specialty, audience }: Omit<TimesQuery, 'ids'>): Promise<HomeTimes> {
    if (!list.ok || list.salons.length === 0) return { availability: null, queues: [] };
    const [parts, queues] = await Promise.all([
        Promise.all(byPage(list.salons.map((salon) => salon.id)).map((ids) =>
            keptTimes({ ids: [...ids].sort(), day, specialty, audience }).catch((error: unknown) => {
                logWarn('Home', 'Free time is unavailable', error);
                return null;
            }))),
        loadOpenQueues(list.salons),
    ]);
    return { availability: joinAvailability(parts), queues };
}

/** One page of the home screen of the app, from the same kept answers as the website. The app asks the free times apart. A list that cannot be read throws. */
export async function loadMobileHome({ audience, q, cat, page }: Omit<HomeCatalogQuery, 'specialty'>): Promise<MobileHomeDto> {
    const [{ total, salons }, kinds, facts] = await Promise.all([
        keptPage({ audience, q, cat, specialty: null, page }),
        loadHomeKinds(audience, cat),
        loadHomeFacts(),
    ]);
    return { total, salons, queues: await loadOpenQueues(salons), kinds, facts };
}
