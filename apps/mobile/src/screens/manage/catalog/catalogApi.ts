import type { BusinessAudience } from '@shared-client/audience';
import { readBranchClosures, type BranchClosures } from '@shared-client/branchClosures';

import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';
import type { PlanLimits } from '../billing/billingData';
import { bizHeaders } from '../assistant/assistantApi';
import { ensureCurrentBusiness, refreshCurrentBusiness } from '../currentBusiness';

/**
 * The web cabinet's routes behind the services, branches and settings screens (the website's
 * /dashboard/services, /dashboard/branches, /dashboard/settings). Every call first makes the
 * screen's business the current one, because the routes act on the current business.
 */

export type CatalogBranch = { id: string; name: string };

/** One logical service: the copies of one name_ru across branches (GET /api/dashboard/services). */
export type ManagedService = {
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number;
    price_from: number;
    price_to: number;
    active: boolean;
    branch_ids: string[];
    first_id: string;
    /** Who the service is for (docs/AUDIENCE_SPLIT.md); missing on an older server. */
    audience?: BusinessAudience;
};

export type ServicesOverview = {
    services: ManagedService[];
    branches: CatalogBranch[];
    bizName: string | null;
    bizCity: string | null;
    /** Who the salon is for; the service form asks «Для кого услуга» only when it is `all`. */
    businessAudience?: BusinessAudience;
};

export type ServiceForEdit = {
    service: {
        id: string;
        name_ru: string;
        name_ky: string | null;
        name_en: string | null;
        duration_min: number;
        price_from: number;
        price_to: number;
        active: boolean;
        branch_id: string;
        /** The service's own audience (the salon's side wins when it is not `all`). */
        audience?: BusinessAudience;
        /** The masters ranking's specialty slug or null; missing on an older server. */
        specialty?: string | null;
        /** The group's return reminder `{ mode, days }` (return reminders CONTRACT §3B); absent while the feature is off. */
        return_reminder?: unknown;
    };
    branches: CatalogBranch[];
    serviceBranchIds: string[];
    businessAudience?: BusinessAudience;
};

export type ContactFields = {
    contact_phone: string | null;
    contact_whatsapp: string | null;
    contact_email: string | null;
    website_url: string | null;
};

export type BranchesOverview = {
    branches: { id: string; name: string; address: string | null; is_active: boolean | null }[];
    branchLimit: number;
    isSuperAdmin: boolean;
    canManageBranches: boolean;
    canCreateBranch: boolean;
    businessSlug: string | null;
    businessName: string | null;
    businessContacts: ContactFields;
    /** The plan's limits (tariffs): after launch branchLimit is the plan's limit; null when unread. */
    planLimits?: PlanLimits | null;
};

export type TimeRange = { start: string; end: string };
export type BranchScheduleRow = { day_of_week: number; intervals: TimeRange[]; breaks: TimeRange[] };

export type BranchRatingWeights = {
    reviews: number;
    productivity: number;
    loyalty: number;
    discipline: number;
    windowDays: number;
};

export type BranchForEdit = {
    branch: ContactFields & {
        id: string;
        name: string;
        address: string | null;
        is_active: boolean;
        lat: number | null;
        lon: number | null;
        rating_score: number | null;
        inherit_business_contacts: boolean;
        /** The city for the masters ranking: osh, bishkek, other or null; missing on an older server. */
        city?: string | null;
    };
    schedule: BranchScheduleRow[];
    ratingWeights: BranchRatingWeights | null;
    /** Audit P2: «Индекс работы» shows only when true; missing on an older server = hidden. */
    workIndexOpen?: boolean;
    isSuperAdmin: boolean;
    bizSlug: string | null;
    bizName: string | null;
    businessContacts: ContactFields;
};

/** `description` and `logo_url`: the salon description and photo (package 3); missing on an older server. */
export type BusinessSettings = ContactFields & {
    tz: string;
    description?: string | null;
    logo_url?: string | null;
    /** The salon cover photo (POST/DELETE /api/dashboard/business-cover); missing on an older server. */
    cover_url?: string | null;
    /** Masters open the day's shift within this many metres of the branch; null: not checked. */
    shift_open_radius_m?: number | null;
    /** Who the salon is for (docs/AUDIENCE_SPLIT.md); missing on an older server. */
    audience?: BusinessAudience;
    /** The business keeps out of the Kelchi masters ranking (docs/RATINGS_V2.md §3); missing on an older server. */
    ranking_opt_out?: boolean;
    /** «Просить клиентов оставить отзыв» (docs/REVIEW_REQUESTS.md); missing on an older server. */
    review_requests_enabled?: boolean;
    /** «Живая очередь» (docs/WALK_IN_QUEUE.md §6); missing on an older server (the block is hidden then); null: could not be read. */
    walk_in_queue?: WalkInQueueSettingsRead | null;
};

/** The live queue settings as GET /api/dashboard/contact-settings reads them. */
export type WalkInQueueSettingsRead = {
    mode: 'off' | 'staff' | 'clients';
    max_waiting: number;
    max_wait_min: number;
    call_timeout_min: number;
    join_radius_m: number | null;
    requires_shift: boolean;
};

/** The `walkInQueue` patch of POST /api/dashboard/contact-settings. */
export type WalkInQueuePatch = {
    mode?: WalkInQueueSettingsRead['mode'];
    maxWaiting?: number;
    maxWaitMin?: number;
    callTimeoutMin?: number;
    joinRadiusM?: number | null;
    requiresShift?: boolean;
};

/** `note` is shown to clients. */
export type ClosePayload = { branchIds: string[] | 'all'; from: string; to: string; note: string | null; closeWithBookings?: boolean };

type Envelope<T> = { ok?: boolean; data?: T; archived?: boolean };

async function call<T>(bizId: string, endpoint: string, init?: RequestInit): Promise<Envelope<T>> {
    await ensureCurrentBusiness(bizId);
    const response = await apiRequest<Envelope<T>>(endpoint, init);
    if (response?.ok === false) throw new Error('Request was not applied');
    return response;
}

/** A write that names the business on screen: the server refuses it when another one was opened meanwhile. */
async function command<T>(bizId: string, endpoint: string, init: RequestInit): Promise<Envelope<T>> {
    await refreshCurrentBusiness(bizId);
    return call<T>(bizId, endpoint, { ...init, headers: bizHeaders(bizId) });
}

async function read<T>(bizId: string, endpoint: string): Promise<T> {
    const response = await call<T>(bizId, endpoint);
    if (!response?.ok || response.data === undefined) throw new Error('Unexpected response');
    return response.data;
}

function post(body: unknown, method = 'POST'): RequestInit {
    return { method, body: JSON.stringify(body) };
}

const id = encodeURIComponent;

export const catalogApi = {
    services: (bizId: string, branchFilter: string) =>
        read<ServicesOverview>(bizId, `/dashboard/services${branchFilter ? `?branch=${id(branchFilter)}` : ''}`),
    service: (bizId: string, serviceId: string) => read<ServiceForEdit>(bizId, `/dashboard/services/${id(serviceId)}`),
    /** The new service in every branch chosen; `masters_linked` null: its masters could not be saved with it. */
    createService: async (bizId: string, payload: unknown) =>
        (await call<{ ids?: string[]; masters_linked?: number | null }>(bizId, '/services/create', post(payload))).data ?? {},
    updateService: (bizId: string, serviceId: string, payload: unknown) =>
        call(bizId, `/services/${id(serviceId)}/update`, post(payload)),
    /** Whether the master performs the service (audit M19): the wanted state, so a repeat changes nothing. */
    setServiceMaster: (bizId: string, serviceId: string, staffId: string, enabled: boolean) =>
        command(bizId, `/dashboard/services/${id(serviceId)}/masters`, post({ staff_id: staffId, enabled }, 'PUT')),
    /** `archived`: the service had bookings, so it was switched off instead of deleted (DB-14). */
    deleteService: async (bizId: string, serviceId: string) =>
        !!(await call(bizId, `/services/${id(serviceId)}/delete`, { method: 'POST' })).archived,

    branches: (bizId: string) => read<BranchesOverview>(bizId, '/dashboard/branches'),
    branch: (bizId: string, branchId: string) => read<BranchForEdit>(bizId, `/dashboard/branches/${id(branchId)}`),
    /** `schedule_saved` false: the branch is there, its hours could not be saved with it. */
    createBranch: async (bizId: string, payload: unknown) =>
        (await call<{ id?: string; schedule_saved?: boolean }>(bizId, '/branches/create', post(payload))).data ?? {},
    updateBranch: (bizId: string, branchId: string, payload: unknown) =>
        call(bizId, `/branches/${id(branchId)}/update`, post(payload)),
    deleteBranch: (bizId: string, branchId: string) => call(bizId, `/branches/${id(branchId)}/delete`, { method: 'POST' }),
    saveSchedule: (bizId: string, branchId: string, schedule: BranchScheduleRow[]) =>
        call(bizId, `/branches/${id(branchId)}/schedule`, post({ schedule })),

    /** Closed dates of the branches; null on a server that cannot close them (503, or a database before the feature). */
    closures: async (bizId: string): Promise<BranchClosures | null> => {
        try {
            const data = await read<{ available?: boolean }>(bizId, '/branches/closures');
            return data.available === false ? null : readBranchClosures(data);
        } catch (error) {
            if ([404, 405, 503].includes(getApiErrorStatus(error) ?? 0)) return null;
            throw error;
        }
    },
    /** Returns how many bookings were left to decide. */
    closeBranches: async (bizId: string, payload: ClosePayload) =>
        Number((await command<{ openBookings?: number }>(bizId, '/branches/closures', post(payload))).data?.openBookings) || 0,
    openBranches: (bizId: string, ids: string[]) => command(bizId, '/branches/closures', post({ ids }, 'PATCH')),

    promotions: async (bizId: string, branchId: string) =>
        (await read<{ promotions?: Promotion[] }>(bizId, `/dashboard/branches/${id(branchId)}/promotions`)).promotions ?? [],
    createPromotion: (bizId: string, branchId: string, payload: unknown) =>
        command(bizId, `/dashboard/branches/${id(branchId)}/promotions`, post(payload)),
    updatePromotion: (bizId: string, branchId: string, promotionId: string, payload: unknown) =>
        command(bizId, `/dashboard/branches/${id(branchId)}/promotions/${id(promotionId)}`, post(payload, 'PATCH')),
    /** `archived`: clients already used it, so it was switched off instead of deleted (DB-14). */
    deletePromotion: async (bizId: string, branchId: string, promotionId: string) =>
        !!(await command(bizId, `/dashboard/branches/${id(branchId)}/promotions/${id(promotionId)}`, { method: 'DELETE' })).archived,

    settings: (bizId: string) => read<BusinessSettings>(bizId, '/dashboard/contact-settings'),
    saveSettings: async (
        bizId: string,
        patch: Partial<Omit<BusinessSettings, 'walk_in_queue'>> & { rankingOptOut?: boolean; reviewRequests?: boolean; walkInQueue?: WalkInQueuePatch },
    ) => {
        const response = await call<BusinessSettings>(bizId, '/dashboard/contact-settings', post(patch));
        return response.data ?? null;
    },
};

export type PromotionType =
    | 'free_after_n_visits'
    | 'referral_free'
    | 'referral_discount_50'
    | 'birthday_discount'
    | 'first_visit_discount';

export type Promotion = {
    id: string;
    promotion_type: PromotionType;
    params: Record<string, unknown>;
    title_ru: string;
    title_ky?: string | null;
    title_en?: string | null;
    description_ru?: string | null;
    description_ky?: string | null;
    description_en?: string | null;
    is_active: boolean;
    valid_from?: string | null;
    valid_to?: string | null;
    created_at: string;
    usage_count?: number;
    /** Stopped with the «Акции» section: future visits booked before that, which lose the discount if it is deleted. */
    promised_bookings?: number | null;
};

/** react-query keys: everything of one business shares the prefix, so a write refreshes it all. */
export const catalogKeys = {
    all: (bizId: string) => ['manage', bizId] as const,
    services: (bizId: string, branchFilter: string) => ['manage', bizId, 'services', branchFilter] as const,
    categories: (bizId: string) => ['manage', bizId, 'categories'] as const,
    service: (bizId: string, serviceId: string) => ['manage', bizId, 'service', serviceId] as const,
    serviceMasters: (bizId: string, serviceId: string) => ['manage', bizId, 'serviceMasters', serviceId] as const,
    branches: (bizId: string) => ['manage', bizId, 'branches'] as const,
    branch: (bizId: string, branchId: string) => ['manage', bizId, 'branch', branchId] as const,
    closures: (bizId: string) => ['manage', bizId, 'closures'] as const,
    promotions: (bizId: string, branchId: string) => ['manage', bizId, 'promotions', branchId] as const,
    settings: (bizId: string) => ['manage', bizId, 'settings'] as const,
};
