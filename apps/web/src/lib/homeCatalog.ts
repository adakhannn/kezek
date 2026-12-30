import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import {
    HOME_PAGE_SIZE,
    HOME_PAGES_TOGETHER,
    HOME_TIMES_STALE_MS,
    byPage,
    joinAvailability,
    type HomeFacts,
    type HomeFirst,
    type HomeKind,
    type HomeList,
    type HomeSalon,
    type HomeTimes,
    type MobileHomeDto,
} from '@/app/_components/home/homeModel';
import { inTime, keepAnswer, type AtHand, type Kept } from '@/lib/keepAnswer';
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
/**
 * How old a kept answer may be to be shown for the second the present one takes: after a quiet while the database is slow to answer (B-105).
 * After a day too much may have changed.
 */
const AT_ONCE_MS = 24 * 60 * 60_000;
/** An open queue is a mark on the plates: the times and the places that are known wait for it no longer than this. */
const QUEUES_LATE_MS = 1000;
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
const keptFacts = keepAnswer(readHomeFacts, { name: 'home-facts-v2', seconds: HOME_CATALOG_TTL_S, tag: 'home-catalog' });
// Both are about this moment: an older answer is not told even when the database fails, and an open queue is promised for its own minute only.
const keptTimes = keepAnswer(readHomeTimes, { name: 'home-times-v1', seconds: HOME_TIMES_TTL_S, oldSeconds: HOME_TIMES_STALE_MS / 1000, tag: 'home-catalog' });
const keptQueues = keepAnswer(readOpenQueues, { name: 'home-queues-v1', seconds: HOME_TIMES_TTL_S, oldSeconds: HOME_TIMES_TTL_S, tag: 'home-catalog' });

/** The kept answer, if it may be shown until the present one has come. */
const atOnce = <Answer>(kept: Kept<Answer> | null): Answer | null => (kept && Date.now() - kept.readAt < AT_ONCE_MS ? kept.answer : null);

/** One question of a page is asked once. Next reads an expired answer anew for the first who asks; the second would start a reading of their own. */
function askOnce<Query, Answer>(answers: { atHand: (query: Query) => AtHand<Answer> }): (query: Query) => AtHand<Answer> {
    const asked = new Map<string, AtHand<Answer>>();
    return (query) => {
        const key = JSON.stringify(query);
        const answer = asked.get(key) ?? answers.atHand(query);
        asked.set(key, answer);
        return answer;
    };
}

/** The pages of the list as one: «Показать ещё» only adds plates. A place can move between two pages that were read at different moments. */
function oneList(pages: readonly HomeCatalog[]): HomeCatalog {
    const salons = new Map(pages.flatMap((page) => page.salons).map((salon) => [salon.id, salon]));
    return { total: pages[0].total, salons: [...salons.values()] };
}

/**
 * The kinds are a filter, not content: a failed read hides them only, and after a quiet while the first visitor gets those of last time and
 * does not wait. `cat`, the chosen one, is among them even when no place has it any more: the filter that is on can be seen and taken off.
 */
export async function loadHomeKinds(audience: ClientAudience | null, cat: string | null): Promise<HomeKind[]> {
    let kinds: HomeKind[] = [];
    try {
        const { kept, now } = keptKinds.atHand(audience);
        kinds = atOnce(await kept) ?? await now;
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

/** Whose live queue takes people at this moment is a question to the places whose clients may queue themselves. */
const withQueue = (salons: readonly HomeSalon[]): string[] => salons.filter((salon) => salon.liveQueue).map((salon) => salon.id).sort();

/** What could not be read in time is not claimed. */
async function openQueues({ now }: AtHand<string[]>): Promise<string[]> {
    try {
        return await inTime(now, QUEUES_LATE_MS);
    } catch (error) {
        logWarn('Home', 'Open queues are unavailable', error);
        return [];
    }
}

/** The free time of one day and the open queues, for the places of a list. */
function timesOf(filters: Omit<TimesQuery, 'ids'>) {
    const askTimes = askOnce(keptTimes);
    const askQueues = askOnce(keptQueues);
    const ask = (salons: readonly HomeSalon[]) => ({
        parts: byPage(salons.map((salon) => salon.id)).map((ids) => askTimes({ ids: [...ids].sort(), ...filters })),
        queues: askQueues(withQueue(salons)),
    });
    return {
        /** What was told last. From here on the present answer for these places is on its way. */
        async last(salons: readonly HomeSalon[]): Promise<Pick<HomeFirst, 'times' | 'fresh'>> {
            const known = await Promise.all(ask(salons).parts.map((part) => part.kept));
            return {
                times: joinAvailability(known.map(atOnce)),
                fresh: known.every((part) => part !== null && Date.now() - part.readAt < HOME_TIMES_STALE_MS),
            };
        },
        /**
         * Sent with the page: on a slow line the second request of the browser came seconds later. Null when it could not be read: the browser
         * asks once more, and without an answer the plates hang without a time.
         */
        async now(salons: readonly HomeSalon[]): Promise<HomeTimes> {
            const { parts, queues } = ask(salons);
            const answers = await Promise.all(parts.map((part) => part.now.catch((error: unknown) => {
                logWarn('Home', 'Free time is unavailable', error);
                return null;
            })));
            return { availability: joinAvailability(answers), queues: await openQueues(queues) };
        },
    };
}

/**
 * Pages 1…`page` of the list with the free time of `day`. After a quiet while the database needs a second for the present list, so `first`
 * brings the places of last time at once: they hang on the board until the present ones are there. A failure of the list is an answer too:
 * the front of the page stays. None of the three rejects.
 */
export function loadHomeBoard(query: HomeCatalogQuery, day: string): { first: Promise<HomeFirst | null>; list: Promise<HomeList>; times: Promise<HomeTimes> } {
    const upTo = Math.min(Math.max(1, query.page), HOME_PAGES_TOGETHER);
    const pages = Array.from({ length: upTo }, (_, index) => keptPage.atHand({ ...query, page: index + 1 }));
    const free = timesOf({ day, specialty: query.specialty, audience: query.audience });

    const list = Promise.all(pages.map((page) => page.now)).then(
        (known): HomeList => ({ ok: true, ...oneList(known) }),
        (error: unknown): HomeList => {
            logWarn('Home', 'Marketplace data is unavailable', error);
            return { ok: false };
        },
    );
    const times = list.then((present): HomeTimes | Promise<HomeTimes> =>
        (present.ok && present.salons.length > 0 ? free.now(present.salons) : { availability: null, queues: [] }));

    const first = Promise.all(pages.map((page) => page.kept)).then(async (kept): Promise<HomeFirst | null> => {
        const known = kept.map(atOnce).filter((page) => page !== null);
        const last = known.length === upTo ? oneList(known) : null;
        // Nearly always these are the places of the present list too, so their times are read beside it and not after it.
        if (last && last.salons.length > 0) return { ...last, ...await free.last(last.salons) };
        // «Никого нет» is said by the present list only.
        const present = await list;
        return present.ok && present.salons.length > 0
            ? { salons: present.salons, total: present.total, ...await free.last(present.salons) }
            : null;
    });
    return { first, list, times };
}

/** One page of the home screen of the app, from the same kept answers as the website. The app asks the free times apart. A list that cannot be read throws. */
export async function loadMobileHome({ audience, q, cat, page }: Omit<HomeCatalogQuery, 'specialty'>): Promise<MobileHomeDto> {
    const list = keptPage.atHand({ audience, q, cat, specialty: null, page });
    const askQueues = askOnce(keptQueues);
    // The queues are read beside the list, for the places of last time, and not after it.
    void list.kept.then((last) => last && askQueues(withQueue(last.answer.salons)));
    const [{ total, salons, queues }, kinds, facts] = await Promise.all([
        list.now.then(async (present) => ({ ...present, queues: await openQueues(askQueues(withQueue(present.salons))) })),
        loadHomeKinds(audience, cat),
        loadHomeFacts(),
    ]);
    return { total, salons, queues, kinds, facts };
}
