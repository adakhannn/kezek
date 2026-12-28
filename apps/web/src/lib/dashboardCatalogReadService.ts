import { toBusinessAudience, type BusinessAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import type { ManagerBusinessContext } from '@/lib/bizContextResolver';
import { logError } from '@/lib/log';
import { isBusinessInOpenRankingCity } from '@/lib/rankings/rankingsOpen';
import { returnRemindersEnabled } from '@/lib/returnReminders/returnRemindersConfig';
import { serviceReturnReminderField } from '@/lib/returnReminders/returnRemindersMappers';
import { specialtySlugOf } from '@/lib/specialtyParam';
import type { DbClient } from '@/lib/supabaseTypes';
import { getBusinessTimezone } from '@/lib/time';

/**
 * Read models of the business dashboard's services, branches and settings pages, as JSON for the
 * mobile app (the same queries and permission rules as /dashboard/services, /dashboard/branches and
 * /dashboard/settings). Every read is scoped by the current business; callers check access first.
 */

type Failure = { ok: false; error: 'not_found' | 'forbidden' | 'server'; message: string; status: 403 | 404 | 500; details?: unknown };
type Result<T> = { ok: true; data: T } | Failure;

export type ServiceRow = {
    id: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number;
    price_from: number;
    price_to: number;
    active: boolean | null;
    branch_id: string;
    /** Who the service is for (docs/AUDIENCE_SPLIT.md); the same in every copy of the group. */
    audience?: string | null;
    /** The rankings' specialty (docs/RATINGS_V2.md §3), embedded as specialty:specialties(slug). */
    specialty?: { slug: string | null } | null;
};

/** One logical service of the management list: the copies of one name_ru across branches. */
export type GroupedService = {
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number;
    price_from: number;
    price_to: number;
    active: boolean;
    branch_ids: string[];
    /** Who the service is for: women, men or all (its own value; the salon's side wins when not `all`). */
    audience: BusinessAudience;
    /** The rankings' specialty slug, or null; the same in every copy of the group. */
    specialty: SpecialtySlug | null;
    /** The copy opened for editing. */
    first_id: string;
};

/**
 * Groups service copies by name_ru (the management list of /dashboard/services). Fully hidden
 * services stay listed for editing/reactivation; a hidden copy of a service that still has active
 * copies is left out, because update works on the name group, not on separate copies.
 */
export function groupServicesForManagement(services: ServiceRow[], branchFilter: string): GroupedService[] {
    const serviceMap = new Map<string, GroupedService>();
    const activeServiceNames = new Set(services.filter((s) => s.active).map((s) => s.name_ru));
    for (const s of services) {
        if (branchFilter && s.branch_id !== branchFilter) continue;
        if (!s.active && activeServiceNames.has(s.name_ru)) continue;
        const existing = serviceMap.get(s.name_ru);
        if (!existing) {
            serviceMap.set(s.name_ru, {
                name_ru: s.name_ru,
                name_ky: s.name_ky,
                name_en: s.name_en,
                duration_min: s.duration_min,
                price_from: s.price_from,
                price_to: s.price_to,
                active: s.active ?? false,
                branch_ids: [s.branch_id],
                audience: toBusinessAudience(s.audience),
                specialty: specialtySlugOf(s),
                first_id: s.id,
            });
            continue;
        }
        if (!existing.branch_ids.includes(s.branch_id)) existing.branch_ids.push(s.branch_id);
        if (s.active) existing.active = true;
    }
    return Array.from(serviceMap.values());
}

type Branch = { id: string; name: string };

function dbFailure(message: string, error: unknown): Failure {
    return { ok: false, error: 'server', message, status: 500, details: error instanceof Object && 'message' in error ? (error as { message: unknown }).message : undefined };
}

/** GET /api/dashboard/services: the grouped list, the active branches and the business. */
export async function loadServicesOverview(params: {
    supabase: DbClient;
    bizId: string;
    business: Pick<ManagerBusinessContext, 'name' | 'city'> | null;
    branchFilter: string;
}): Promise<Result<{ services: GroupedService[]; branches: Branch[]; bizName: string | null; bizCity: string | null; businessAudience: BusinessAudience }>> {
    const [{ data: branches, error: branchesError }, { data: services, error }, { data: bizRow, error: bizError }] = await Promise.all([
        params.supabase.from('branches').select('id,name').eq('biz_id', params.bizId).eq('is_active', true).order('name'),
        params.supabase
            .from('services')
            .select('id,name_ru,name_ky,name_en,duration_min,price_from,price_to,active,branch_id,audience,specialty:specialties(slug)')
            .eq('biz_id', params.bizId)
            .order('name_ru'),
        params.supabase.from('businesses').select('audience').eq('id', params.bizId).maybeSingle(),
    ]);
    // FE-08: a failed read is an error, never an empty list.
    if (branchesError) return dbFailure('Не удалось загрузить филиалы', branchesError);
    if (error) return dbFailure('Не удалось загрузить услуги', error);
    if (bizError) return dbFailure('Не удалось загрузить услуги', bizError);
    return {
        ok: true,
        data: {
            services: groupServicesForManagement((services ?? []) as ServiceRow[], params.branchFilter),
            branches: (branches ?? []) as Branch[],
            bizName: params.business?.name ?? null,
            bizCity: params.business?.city ?? null,
            // The service form shows «Для кого услуга» only when the salon is for everyone.
            businessAudience: toBusinessAudience(bizRow?.audience),
        },
    };
}

/** GET /api/dashboard/services/[id]: the service, the active branches and the branches of its copies. */
export async function loadServiceForEdit(params: {
    admin: DbClient;
    bizId: string;
    serviceId: string;
}): Promise<Result<{
    service: Omit<ServiceRow, 'active' | 'audience' | 'specialty'> & {
        active: boolean;
        audience: BusinessAudience;
        specialty: SpecialtySlug | null;
        /** Return reminders of the group (docs/RETURN_REMINDERS.md): only while RETURN_REMINDERS_ENABLED is on. */
        return_reminder?: { mode: string; days: number | null };
    };
    branches: Branch[];
    serviceBranchIds: string[];
    businessAudience: BusinessAudience;
}>> {
    const { admin, bizId, serviceId } = params;
    const [{ data: svc, error: svcError }, { data: branches, error: branchesError }, { data: bizRow, error: bizError }, reminder] = await Promise.all([
        admin
            .from('services')
            .select('id,name_ru,name_ky,name_en,duration_min,price_from,price_to,active,branch_id,biz_id,audience,specialty:specialties(slug)')
            .eq('id', serviceId)
            .eq('biz_id', bizId)
            .maybeSingle(),
        admin.from('branches').select('id,name').eq('biz_id', bizId).eq('is_active', true).order('name'),
        admin.from('businesses').select('audience').eq('id', bizId).maybeSingle(),
        // A separate read: before the return reminder migration the columns do not exist and the field is left out.
        returnRemindersEnabled()
            ? admin.from('services').select('return_reminder_mode,return_after_days').eq('id', serviceId).eq('biz_id', bizId).maybeSingle()
            : Promise.resolve({ data: null, error: null }),
    ]);
    if (svcError || branchesError || bizError) return dbFailure('Не удалось загрузить услугу', svcError ?? branchesError ?? bizError);
    if (!svc || String(svc.biz_id) !== String(bizId)) {
        return { ok: false, error: 'not_found', message: 'Услуга не найдена', status: 404 };
    }
    // A hidden service keeps its saved branch selection: copies with the same visibility.
    const { data: copies, error: copiesError } = await admin
        .from('services')
        .select('branch_id')
        .eq('biz_id', bizId)
        .eq('name_ru', svc.name_ru)
        .eq('active', !!svc.active);
    if (copiesError) return dbFailure('Не удалось загрузить услугу', copiesError);
    return {
        ok: true,
        data: {
            service: {
                id: String(svc.id),
                name_ru: String(svc.name_ru),
                name_ky: svc.name_ky || null,
                name_en: svc.name_en || null,
                duration_min: Number(svc.duration_min),
                price_from: Number(svc.price_from),
                price_to: Number(svc.price_to),
                active: !!svc.active,
                branch_id: String(svc.branch_id),
                audience: toBusinessAudience(svc.audience),
                specialty: specialtySlugOf(svc),
                ...serviceReturnReminderField(reminder.error ? null : (reminder.data as Record<string, unknown> | null)),
            },
            branches: (branches ?? []) as Branch[],
            businessAudience: toBusinessAudience(bizRow?.audience),
            serviceBranchIds: Array.from(new Set((copies ?? []).map((row: { branch_id: string }) => row.branch_id))),
        },
    };
}

type ContactFields = {
    contact_phone: string | null;
    contact_whatsapp: string | null;
    contact_email: string | null;
    website_url: string | null;
};

function contactsOf(row: Partial<ContactFields> | null | undefined): ContactFields {
    return {
        contact_phone: row?.contact_phone ?? null,
        contact_whatsapp: row?.contact_whatsapp ?? null,
        contact_email: row?.contact_email ?? null,
        website_url: row?.website_url ?? null,
    };
}

/** GET /api/dashboard/branches: every branch of the business and what the user may do with them. */
export async function loadBranchesOverview(params: {
    supabase: DbClient;
    userId: string;
    bizId: string;
    business: Pick<ManagerBusinessContext, 'name' | 'slug' | 'owner_id' | 'branch_limit'> & Partial<ContactFields> | null;
    /** The effective limit (manual limit or the plan's, private.business_branch_limit); falls back to the manual one. */
    branchLimit?: number | null | Promise<number | null>;
}): Promise<Result<{
    branches: Array<{ id: string; name: string; address: string | null; is_active: boolean | null }>;
    branchLimit: number;
    isSuperAdmin: boolean;
    canManageBranches: boolean;
    canCreateBranch: boolean;
    businessSlug: string | null;
    businessName: string | null;
    businessContacts: ContactFields;
}>> {
    const { supabase, userId, bizId, business } = params;
    const [{ data: isSuper }, { data: branches, error }, effectiveLimit] = await Promise.all([
        supabase.rpc('is_super_admin'),
        supabase.from('branches').select('id,name,address,is_active').eq('biz_id', bizId).order('name'),
        params.branchLimit,
    ]);
    if (error) return dbFailure('Не удалось загрузить филиалы', error);
    const branchLimit = effectiveLimit ?? business?.branch_limit ?? 1;
    // Creating a branch: the business's primary owner or a super admin (as /dashboard/branches/new).
    const canManageBranches = !!isSuper || business?.owner_id === userId;
    return {
        ok: true,
        data: {
            branches: (branches ?? []) as Array<{ id: string; name: string; address: string | null; is_active: boolean | null }>,
            branchLimit,
            isSuperAdmin: !!isSuper,
            canManageBranches,
            canCreateBranch: canManageBranches && (branches?.length ?? 0) < branchLimit,
            businessSlug: business?.slug ?? null,
            businessName: business?.name ?? null,
            businessContacts: contactsOf(business),
        },
    };
}

export type BranchRatingWeights = {
    reviews: number;
    productivity: number;
    loyalty: number;
    discipline: number;
    windowDays: number;
};

/** GET /api/dashboard/branches/[branchId]: what /dashboard/branches/[id] shows. */
export async function loadBranchForEdit(params: {
    supabase: DbClient;
    bizId: string;
    branchId: string;
}): Promise<Result<{
    branch: ContactFields & {
        id: string;
        name: string;
        address: string | null;
        is_active: boolean;
        lat: number | null;
        lon: number | null;
        rating_score: number | null;
        /** City for the masters ranking (docs/RATINGS_V2.md §3): osh, bishkek, other or null. */
        city: string | null;
        inherit_business_contacts: boolean;
    };
    schedule: Array<{ day_of_week: number; intervals: Array<{ start: string; end: string }>; breaks: Array<{ start: string; end: string }> }>;
    ratingWeights: BranchRatingWeights | null;
    /** «Индекс работы» is shown (audit P2): the business has an active branch in an open ranking city. */
    workIndexOpen: boolean;
    isSuperAdmin: boolean;
    bizSlug: string | null;
    bizName: string | null;
    businessContacts: ContactFields;
}>> {
    const { supabase, bizId, branchId } = params;
    const [
        { data: isSuper }, { data: branch, error }, { data: schedule, error: scheduleError }, { data: ratingConfig }, { data: business, error: businessError }, workIndexOpen,
    ] = await Promise.all([
        supabase.rpc('is_super_admin'),
        supabase
            .from('branches')
            .select('id,name,address,is_active,biz_id,lat,lon,rating_score,city,contact_phone,contact_whatsapp,contact_email,website_url,inherit_business_contacts')
            .eq('id', branchId)
            .eq('biz_id', bizId)
            .maybeSingle(),
        supabase
            .from('branch_working_hours')
            .select('day_of_week, intervals, breaks')
            .eq('biz_id', bizId)
            .eq('branch_id', branchId)
            .order('day_of_week'),
        supabase
            .from('rating_global_config')
            .select('staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, window_days')
            .eq('is_active', true)
            .order('valid_from', { ascending: false })
            .limit(1)
            .maybeSingle(),
        supabase
            .from('businesses')
            .select('slug,name,contact_phone,contact_whatsapp,contact_email,website_url')
            .eq('id', bizId)
            .maybeSingle(),
        isBusinessInOpenRankingCity(supabase, bizId),
    ]);
    if (error) return dbFailure('Не удалось открыть филиал', error);
    if (businessError) return dbFailure('Не удалось открыть филиал', businessError);
    if (!branch || !business) return { ok: false, error: 'not_found', message: 'Филиал не найден', status: 404 };

    // FE-08: an unread schedule must not look like "closed every day".
    if (scheduleError) return dbFailure('Не удалось открыть филиал', scheduleError);

    const config = ratingConfig as {
        staff_reviews_weight: number;
        staff_productivity_weight: number;
        staff_loyalty_weight: number;
        staff_discipline_weight: number;
        window_days: number;
    } | null;
    return {
        ok: true,
        data: {
            branch: {
                id: String(branch.id),
                name: String(branch.name),
                address: branch.address ?? null,
                is_active: !!branch.is_active,
                lat: branch.lat ?? null,
                lon: branch.lon ?? null,
                rating_score: branch.rating_score ?? null,
                city: branch.city ?? null,
                inherit_business_contacts: branch.inherit_business_contacts !== false,
                ...contactsOf(branch),
            },
            schedule: (schedule ?? []).map((row) => ({
                day_of_week: row.day_of_week,
                intervals: (row.intervals || []) as Array<{ start: string; end: string }>,
                breaks: (row.breaks || []) as Array<{ start: string; end: string }>,
            })),
            ratingWeights: config ? {
                reviews: config.staff_reviews_weight,
                productivity: config.staff_productivity_weight,
                loyalty: config.staff_loyalty_weight,
                discipline: config.staff_discipline_weight,
                windowDays: config.window_days,
            } : null,
            workIndexOpen,
            isSuperAdmin: !!isSuper,
            bizSlug: business.slug ?? null,
            bizName: business.name ?? null,
            businessContacts: contactsOf(business),
        },
    };
}

/** The live-queue settings of a business (docs/WALK_IN_QUEUE.md §6). */
export type WalkInQueueSettings = {
    mode: 'off' | 'staff' | 'clients'; max_waiting: number; max_wait_min: number; call_timeout_min: number;
    join_radius_m: number | null; requires_shift: boolean;
};

/**
 * Read apart from the rest of the settings, so a failure here does not take the whole page down. Null when it could not
 * be read: every screen then says so instead of showing «off» for a queue that may be on.
 */
export async function readWalkInQueueSettings(admin: DbClient, bizId: string): Promise<WalkInQueueSettings | null> {
    const { data, error } = await admin
        .from('businesses')
        .select('walk_in_queue_mode,walk_in_max_waiting,walk_in_max_wait_min,walk_in_call_timeout_min,walk_in_join_radius_m,walk_in_requires_shift')
        .eq('id', bizId)
        .maybeSingle();
    if (error || !data) {
        if (error) logError('WalkInQueueSettings', 'Failed to read the queue settings', { bizId, error });
        return null;
    }
    return {
        mode: data.walk_in_queue_mode === 'staff' || data.walk_in_queue_mode === 'clients' ? data.walk_in_queue_mode : 'off',
        max_waiting: data.walk_in_max_waiting ?? 5,
        max_wait_min: data.walk_in_max_wait_min ?? 120,
        call_timeout_min: data.walk_in_call_timeout_min ?? 5,
        join_radius_m: data.walk_in_join_radius_m === undefined ? 500 : data.walk_in_join_radius_m,
        requires_shift: data.walk_in_requires_shift !== false,
    };
}

/** GET /api/dashboard/contact-settings: the owner's settings form (public contacts and time zone). */
export async function loadBusinessSettings(params: {
    admin: DbClient;
    bizId: string;
}): Promise<Result<ContactFields & { tz: string; description: string | null; logo_url: string | null; cover_url: string | null; shift_open_radius_m: number | null; audience: BusinessAudience; ranking_opt_out: boolean; review_requests_enabled: boolean; walk_in_queue: WalkInQueueSettings | null }>> {
    const [{ data, error }, walkInQueue] = await Promise.all([
        params.admin
            .from('businesses')
            .select('contact_phone,contact_whatsapp,contact_email,website_url,tz,description,logo_url,cover_url,shift_open_radius_m,audience,ranking_opt_out,review_requests_enabled')
            .eq('id', params.bizId)
            .maybeSingle(),
        readWalkInQueueSettings(params.admin, params.bizId),
    ]);
    // FE-08: a blank form after a failed read would erase the real contacts on save.
    if (error) return dbFailure('Не удалось загрузить настройки бизнеса', error);
    if (!data) return { ok: false, error: 'not_found', message: 'Бизнес не найден', status: 404 };
    return {
        ok: true,
        data: {
            ...contactsOf(data),
            tz: getBusinessTimezone(data.tz),
            // Package 3: the salon description and photo the owner edits on the same page.
            description: data.description ?? null,
            logo_url: data.logo_url ?? null,
            // The salon cover (20261221090000_business_cover), edited on the same page.
            cover_url: data.cover_url ?? null,
            shift_open_radius_m: data.shift_open_radius_m ?? null,
            // «Для кого» (docs/AUDIENCE_SPLIT.md).
            audience: toBusinessAudience(data.audience),
            // The masters ranking (docs/RATINGS_V2.md §3): true keeps the business out.
            ranking_opt_out: data.ranking_opt_out === true,
            // Review requests after a visit (docs/REVIEW_REQUESTS.md); on unless the owner turned them off.
            review_requests_enabled: data.review_requests_enabled !== false,
            // The live queue (docs/WALK_IN_QUEUE.md §6); null: could not be read.
            walk_in_queue: walkInQueue,
        },
    };
}
