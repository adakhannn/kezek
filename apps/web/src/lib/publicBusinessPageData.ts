import { effectiveServiceAudience, toBusinessAudience, type BusinessAudience } from '@shared-client/audience';
import { businessLocalDate, isClientVisiblePromotion, isPromotionValidOnDay } from '@shared-client/promotions';
import type { RankingBadge } from '@shared-client/rankings';
import { cache } from 'react';

import { readPlaceChatEntry, type PlaceChatEntry } from '@/lib/assistant/placeChatEntry';
import { sanitizeDirectoryLinks } from '@/lib/directoryLinks';
import { keepAnswer } from '@/lib/keepAnswer';
import { isBusinessBookable } from '@/lib/publicCatalog';
import { readStaffRankingBadges } from '@/lib/rankings/rankingBadges';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

type AnonClient = ReturnType<typeof createSupabaseAnonClient>;

const BUSINESS_COLUMNS =
    'id,slug,name,address,phones,contact_phone,contact_whatsapp,contact_email,website_url,review_avg,review_count,tz,description,logo_url,cover_url,audience,walk_in_queue_mode,in_catalog';
const BRANCH_COLUMNS =
    'id,name,address,review_avg,review_count,directory_links,contact_phone,contact_whatsapp,contact_email,website_url,inherit_business_contacts';
// The specialty groups the salon page's services (direction C §3.5); specialties are public (20261210090200).
const SERVICE_COLUMNS = 'id,name_ru,name_ky,name_en,duration_min,price_from,price_to,branch_id,audience,specialty:specialties(slug)';
// With the ids of the services each master does: the first paint of a master's link already lists the right ones.
const STAFF_COLUMNS = 'id,full_name,branch_id,avatar_url,review_avg,review_count,service_staff(service_id)';
// At most this many active promotions per business are shown; a salon never runs that many at once.
const PROMOTION_LIMIT = 50;
// `!inner`: a promotion appears only with a branch the visitor can see. Row-level security shows anon
// only the active branches of an approved business (20261119080000), so promotions of archived
// branches drop out the same way the page hides those branches.
const PROMOTION_COLUMNS = 'id,branch_id,promotion_type,title_ru,title_ky,title_en,params,valid_from,valid_to,branches!inner(name)';

export type PublicBusiness = {
    id: string;
    slug: string;
    name: string;
    address: string;
    phones: string[];
    contact_phone?: string | null;
    contact_whatsapp?: string | null;
    contact_email?: string | null;
    website_url?: string | null;
    /** Public review rating (docs/RATINGS_V2.md §1): Bayesian mean, NULL below three reviews. */
    review_avg: number | null;
    review_count: number;
    tz?: string | null;
    description?: string | null;
    logo_url?: string | null;
    /** Salon cover photo (20261221090000_business_cover), 16:9 recommended, stored uncropped; null = none. */
    cover_url: string | null;
    /** Who the salon is for (docs/AUDIENCE_SPLIT.md). */
    audience?: BusinessAudience;
    /** false: the place opens only by its link (docs/EXAMPLE_PLACE.md), so its pages are not for search engines. */
    in_catalog?: boolean;
    /** Clients may join the live queue themselves (docs/WALK_IN_QUEUE.md): the page then asks whether it takes anybody now. */
    walk_in?: boolean;
};

export type PublicBranch = {
    id: string;
    name: string;
    address?: string | null;
    review_avg: number | null;
    review_count: number;
    contact_phone?: string | null;
    contact_whatsapp?: string | null;
    contact_email?: string | null;
    website_url?: string | null;
    inherit_business_contacts?: boolean | null;
    directory_links?: Record<string, string | null> | null;
};

export type PublicService = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from?: number | null;
    price_to?: number | null;
    branch_id: string;
    /** The effective audience: the salon's unless it is `all`, else the service's own. */
    audience?: BusinessAudience;
    /** `specialties.slug` (hair, barber, …), null without one. */
    specialty?: string | null;
};

export type PublicStaff = {
    id: string;
    full_name: string;
    branch_id: string;
    avatar_url?: string | null;
    review_avg: number | null;
    review_count: number;
    /** The services the master does (service_staff). */
    service_ids?: string[];
    /** The best ranking place of the last 12 months (docs/RATINGS_V2.md §3), or null. */
    badge?: RankingBadge | null;
};

export type PublicBusinessPromotion = {
    id: string;
    branch_id: string;
    promotion_type: string;
    title_ru: string | null;
    title_ky?: string | null;
    title_en?: string | null;
    params: Record<string, unknown>;
    valid_from?: string | null;
    valid_to?: string | null;
    branches?: { name: string };
};

/** What the public business page shows. */
export type PublicBusinessPageView = {
    biz: PublicBusiness;
    branches: PublicBranch[];
    services: PublicService[];
    staff: PublicStaff[];
    promotions: PublicBusinessPromotion[];
    /** What stands in the chat block, null for no block; missing where nobody asked (the chats themselves read this page, too). */
    chat?: PlaceChatEntry | null;
};

export type PublicBusinessPageData = PublicBusinessPageView & {
    /** Whether a client can book now (business_is_bookable); a failed check answers true. */
    bookable: boolean;
};

type StaffRow = Omit<PublicStaff, 'service_ids' | 'badge'> & { service_staff?: Array<{ service_id: string }> | null };

type ServiceRow = Omit<PublicService, 'specialty'> & { specialty?: { slug?: string | null } | Array<{ slug?: string | null }> | null };

function specialtySlug(value: ServiceRow['specialty']): string | null {
    const row = Array.isArray(value) ? value[0] : value;
    return typeof row?.slug === 'string' ? row.slug : null;
}

class PublicBusinessReadError extends Error {
    constructor(what: string, cause: unknown) {
        super(`Failed to load the public business page (${what})`);
        this.name = 'PublicBusinessReadError';
        this.cause = cause;
    }
}

function rows<T>(what: string, result: { data: T[] | null; error: unknown }): T[] {
    if (result.error) throw new PublicBusinessReadError(what, result.error);
    return result.data ?? [];
}

/**
 * Everything the public business page (/b/{slug}) and its booking page (/b/{slug}/booking) show, in
 * two database round trips: the business,
 * then its branches, services, staff, promotions and the bookable check together. `readChat` is asked beside them.
 */
export async function readPublicBusinessPage(
    supabase: AnonClient, slug: string, readChat?: (place: PublicBusiness) => Promise<PlaceChatEntry | null>,
): Promise<PublicBusinessPageData | null> {
    const business = await supabase
        .from('businesses')
        .select(BUSINESS_COLUMNS)
        .eq('slug', slug)
        .eq('is_approved', true)
        .limit(1)
        .maybeSingle();
    if (business.error) throw new PublicBusinessReadError('business', business.error);
    const row = business.data as unknown as (PublicBusiness & { walk_in_queue_mode?: string | null }) | null;
    if (!row) return null;
    const { walk_in_queue_mode: queueMode, ...shown } = row;
    const biz: PublicBusiness = { ...shown, cover_url: row.cover_url ?? null, audience: toBusinessAudience(row.audience), walk_in: queueMode === 'clients' };

    const [branchResult, serviceResult, staffResult, promotionResult, bookable, hiddenResult, chat] = await Promise.all([
        supabase
            .from('branches')
            .select(BRANCH_COLUMNS)
            .eq('biz_id', biz.id)
            .eq('is_active', true)
            .order('review_avg', { ascending: false, nullsFirst: false })
            .order('review_count', { ascending: false })
            .order('name', { ascending: true }),
        supabase
            .from('services')
            .select(SERVICE_COLUMNS)
            .eq('biz_id', biz.id)
            .eq('active', true)
            .order('name_ru', { ascending: true }),
        supabase
            .from('staff')
            .select(STAFF_COLUMNS)
            .eq('biz_id', biz.id)
            .eq('is_active', true)
            // Of the embedded links only: a master without services stays on the page.
            .eq('service_staff.is_active', true)
            .order('review_avg', { ascending: false, nullsFirst: false })
            .order('review_count', { ascending: false })
            .order('full_name', { ascending: true }),
        supabase
            .from('branch_promotions')
            .select(PROMOTION_COLUMNS)
            .eq('biz_id', biz.id)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(PROMOTION_LIMIT),
        isBusinessBookable(supabase, biz.id),
        // Masters over the plan's active-master limit take no online bookings (20261205090000).
        supabase.rpc('online_hidden_staff_ids', { p_biz: biz.id }),
        readChat?.(biz),
    ]);
    // A failed read only shows every master: their slots and the booking command still leave them out.
    const hidden = new Set(!hiddenResult.error && Array.isArray(hiddenResult.data) ? (hiddenResult.data as string[]) : []);

    // Buttons for 2GIS, Instagram and maps appear only when the link leads to that service's domain.
    const branches = rows('branches', branchResult as unknown as { data: PublicBranch[] | null; error: unknown }).map(
        (branch) => ({ ...branch, directory_links: sanitizeDirectoryLinks(branch.directory_links) }),
    );

    const staff = rows('staff', staffResult as unknown as { data: StaffRow[] | null; error: unknown }).filter(member => !hidden.has(member.id));
    // The badge is decoration: a failed read shows the masters without it.
    const badges = await readStaffRankingBadges(supabase, staff.map(member => member.id));

    return {
        biz,
        branches,
        services: rows('services', serviceResult as unknown as { data: ServiceRow[] | null; error: unknown }).map(
            ({ specialty, ...service }) => ({
                ...service,
                audience: effectiveServiceAudience(biz.audience, service.audience),
                specialty: specialtySlug(specialty),
            }),
        ),
        staff: staff.map(({ service_staff: links, ...member }) => ({
            ...member,
            service_ids: (links ?? []).map((link) => link.service_id),
            badge: badges.get(member.id) ?? null,
        })),
        // R1/R6/R12: only promotions a client can get today (the owner reads every own row through RLS).
        promotions: rows('promotions', promotionResult as unknown as { data: PublicBusinessPromotion[] | null; error: unknown })
            .filter((promotion) => isClientVisiblePromotion(promotion) && isPromotionValidOnDay(promotion, businessLocalDate(biz.tz))),
        bookable,
        ...(chat === undefined ? {} : { chat }),
    };
}

/**
 * Audit A1: the page data is public and read without cookies, so one answer serves every visitor of this
 * slug for PUBLIC_BUSINESS_TTL_S seconds and not longer (lib/keepAnswer): an edit of the owner shows up within
 * a minute, for the first visitor after a quiet night too. Slots are not part of it: they are fetched live by the
 * booking flow. A failed read throws and is not kept.
 */
export const PUBLIC_BUSINESS_TTL_S = 60;
const keptPublicBusinessPage = keepAnswer(
    (slug: string) => readPublicBusinessPage(createSupabaseAnonClient(), slug, readPlaceChatEntry),
    { name: 'public-business-page-v6', seconds: PUBLIC_BUSINESS_TTL_S, tag: 'public-business-page' },
);

/**
 * The page data and what was known of the place last time (lib/placePage shows it meanwhile). One load per request: generateMetadata and the page both
 * ask, and React's request cache makes the second call reuse the first instead of reading the cache again.
 */
export const publicBusinessPageAtHand = cache((slug: string) => keptPublicBusinessPage.atHand(slug));

export const loadPublicBusinessPage = (slug: string): Promise<PublicBusinessPageData | null> => publicBusinessPageAtHand(slug).now;
