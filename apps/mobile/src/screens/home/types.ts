export type HomeBusiness = {
    id: string;
    name: string;
    slug: string;
    address: string | null;
    phones: string[] | null;
    categories: string[] | null;
    /** Public review rating (docs/RATINGS_V2.md §1): NULL below three reviews; never rating_score. */
    review_avg?: number | null;
    review_count?: number | null;
    /** The salon photo or logo (package 3). */
    logo_url?: string | null;
    /** The salon cover photo (16:9, `cover_url` of GET /api/mobile/businesses); null/missing: the card keeps its logo layout. */
    cover_url?: string | null;
    /** Active promotions of the business, as the web card badge; missing until counted. */
    promotions_count?: number;
};

export type HomeBooking = {
    id: string;
    start_at: string;
    end_at: string;
    status: string;
    business: {
        name: string;
        slug: string | null;
        /** businesses.tz; missing from older servers (formatters fall back to Asia/Bishkek). */
        tz?: string | null;
    } | null;
    branch: {
        name: string | null;
    } | null;
    service: {
        name_ru: string | null;
        name_ky?: string | null;
        name_en?: string | null;
    } | null;
    /** A visit from the live queue. */
    walkIn?: boolean;
};

export type RecentPlace = {
    slug: string;
    name: string;
};

export type NearbyBranch = {
    id: string;
    businessId: string;
    businessName: string;
    businessSlug: string | null;
    branchName: string;
    address: string | null;
    distanceKm: number;
};

export type NearbyStatus =
    | 'idle'
    | 'locating'
    | 'loading'
    | 'ready'
    | 'denied'
    | 'unavailable'
    | 'error';
