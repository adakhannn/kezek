/**
 * Типы данных для формы бронирования
 */
import type { RankingBadge } from '@shared-client/rankings';


export type Biz = {
    id: string;
    slug: string;
    name: string;
    address: string;
    phones: string[];
    contact_phone?: string | null;
    contact_whatsapp?: string | null;
    contact_email?: string | null;
    website_url?: string | null;
    /** Public review rating (docs/RATINGS_V2.md §1); NULL below three reviews. */
    review_avg: number | null;
    review_count: number;
    tz?: string | null;
    /** Who the salon is for (docs/AUDIENCE_SPLIT.md). */
    audience?: 'women' | 'men' | 'all';
    /** Clients may join the live queue themselves (docs/WALK_IN_QUEUE.md). */
    walk_in?: boolean;
};

export type Branch = {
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
    directory_links?: {
        instagram?: string | null;
        two_gis?: string | null;
        google_maps?: string | null;
        yandex_maps?: string | null;
    } | null;
};

export type Service = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from?: number | null;
    price_to?: number | null;
    branch_id: string;
    /** The effective audience of the service (the salon's unless it is `all`). */
    audience?: 'women' | 'men' | 'all';
};

export type Staff = {
    id: string;
    full_name: string;
    branch_id: string;
    avatar_url?: string | null;
    review_avg: number | null;
    review_count: number;
    /** The best ranking place of the last 12 months, or null. */
    badge?: RankingBadge | null;
};

export type Promotion = {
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

export type Data = {
    biz: Biz;
    /** The client's side from the cookie or the profile (docs/AUDIENCE_SPLIT.md); null = all. */
    viewerAudience?: 'women' | 'men' | null;
    viewerSignedIn?: boolean;
    branches: Branch[];
    services: Service[];
    staff: Staff[];
    promotions?: Promotion[];
};

// Связь услуга ↔ мастер
export type ServiceStaffRow = {
    service_id: string;
    staff_id: string;
    is_active: boolean;
};

// RPC get_free_slots_service_day_v2
export type Slot = {
    staff_id: string;
    branch_id: string;
    start_at: string;
    end_at: string;
};

export type BookingStep = 1 | 2 | 3 | 4 | 5;

