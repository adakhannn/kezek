import type { SupabaseClient } from '@supabase/supabase-js';

import { readWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
import { logError, logWarn } from '@/lib/log';
import { isBusinessInOpenRankingCity } from '@/lib/rankings/rankingsOpen';
import { readStaffAccount, type StaffAccount } from '@/lib/staffAccount';
import { loadStaffApplicationSummary, type StaffApplicationSummary } from '@/lib/staffApplicationSummary';
import { projectStaffDetailReviews } from '@/lib/staffDetailReviews';
import { readLiveStaffLinks, type LiveStaffLink } from '@/lib/staffInvitationLink';
import { listPendingInvitationStaffIds } from '@/lib/staffInvitationService';
import { readStaffPrivateFields } from '@/lib/staffPrivateFields';
import { readStaffReadiness } from '@/lib/staffReadiness';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * Reads of the manager's staff pages (/dashboard/staff, /dashboard/staff/[id], its schedule), shared
 * by the server components and the JSON routes the mobile app uses, so both show the same data.
 * Every caller has resolved the manager context first (getBizContextForManagers): `supabase` acts
 * as that user (RLS), `bizId` is the current business.
 */
export type DashboardStaffContext = { supabase: SupabaseClient; bizId: string; userId: string; tz?: string | null };

/**
 * What invites to a card and has no answer yet: the invitation of an account (API-06) and a link that nobody has used. A failed read is logged and
 * reads as nothing: a new link simply replaces the one that could not be shown. Service client; the caller's right to the business is checked.
 */
async function readWaitingInvitations(admin: SupabaseClient, bizId: string, staffId?: string): Promise<{ invited: Set<string>; links: Map<string, LiveStaffLink> }> {
    const [invitations, links] = await Promise.all([listPendingInvitationStaffIds(admin, bizId), readLiveStaffLinks(admin, bizId, staffId)]);
    if (!invitations.ok) logWarn('StaffPage', 'Pending invitations unavailable', { bizId, error: invitations.error });
    if (!links.ok) logWarn('StaffPage', 'Invitation links unavailable', { bizId, error: links.error });
    return { invited: new Set(invitations.ok ? invitations.staffIds : []), links: links.ok ? links.links : new Map() };
}

export type DashboardStaffRow = {
    id: string;
    full_name: string;
    is_active: boolean | null;
    branch_id: string;
    /** Public photo URL (the master uploads it in the staff cabinet); null shows initials. */
    avatar_url: string | null;
    /** Contacts the owner already sees on the card; the app uses them to tell apart namesakes. */
    email: string | null;
    phone: string | null;
    /** The card is linked to a Kelchi account; a card without one can be linked by invitation. */
    has_account: boolean;
    /** Does a service on sale, has working hours: without either no client can be booked. Null: could not be read. */
    has_services: boolean | null;
    has_schedule: boolean | null;
    // join объектом, а не массивом
    branches: { name: string } | null;
};

export type DashboardStaffList = {
    rows: DashboardStaffRow[];
    /** Cards waiting for the invited person: an account invited (API-06) or a link not used yet. */
    pendingInvitationStaffIds: string[];
    staffApplications: StaffApplicationSummary;
};

export async function loadDashboardStaffList(ctx: DashboardStaffContext): Promise<{ ok: true; data: DashboardStaffList } | { ok: false }> {
    const { supabase, bizId, userId } = ctx;
    const staffApplications = await loadStaffApplicationSummary(userId, bizId);

    const { data: rows, error } = await supabase
        .from('staff')
        .select('id,full_name,is_active,branch_id,avatar_url,user_id,branches(name)')
        .eq('biz_id', bizId)
        .order('full_name')
        .returns<(Pick<DashboardStaffRow, 'id' | 'full_name' | 'is_active' | 'branch_id' | 'avatar_url' | 'branches'> & { user_id: string | null })[]>();

    if (error) {
        logError('DashboardStaffPage', 'Failed to load staff', { bizId, error });
        return { ok: false };
    }

    // E-mail and phone are closed to `authenticated` (20261117170000), so the user's client cannot
    // select them. The manager's business context was resolved above; read the contacts of exactly
    // the cards RLS let this manager see, with the service role, limited to this business.
    const contacts = new Map<string, { email: string | null; phone: string | null }>();
    const visibleIds = (rows ?? []).map((row) => row.id);
    if (visibleIds.length > 0) {
        const { data: contactRows, error: contactsError } = await createSupabaseAdminClient()
            .from('staff')
            .select('id,email,phone')
            .eq('biz_id', bizId)
            .in('id', visibleIds)
            .returns<{ id: string; email: string | null; phone: string | null }[]>();
        if (contactsError) {
            logError('DashboardStaffPage', 'Failed to load staff contacts', { bizId, error: contactsError });
            return { ok: false };
        }
        for (const row of contactRows ?? []) contacts.set(row.id, { email: row.email, phone: row.phone });
    }

    // Service role only; the manager's business context was resolved above, and every query is limited to that business.
    let pendingInvitationStaffIds: string[] = [];
    let readiness: Awaited<ReturnType<typeof readStaffReadiness>> = null;
    try {
        const admin = createSupabaseAdminClient();
        const [waiting, ready] = await Promise.all([readWaitingInvitations(admin, bizId), readStaffReadiness(admin, bizId, { tz: ctx.tz })]);
        pendingInvitationStaffIds = [...new Set([...waiting.invited, ...waiting.links.keys()])];
        readiness = ready;
    } catch (error) {
        logWarn('StaffPage', 'Invitations and readiness unavailable', { bizId, error });
    }

    // The account id itself stays on the server.
    const listed: DashboardStaffRow[] = (rows ?? []).map(({ user_id: userIdOfCard, ...row }) => ({
        ...row,
        email: contacts.get(row.id)?.email ?? null,
        phone: contacts.get(row.id)?.phone ?? null,
        has_account: Boolean(userIdOfCard),
        has_services: readiness && readiness.withServices.has(row.id),
        has_schedule: readiness && readiness.withSchedule.has(row.id),
    }));
    return { ok: true, data: { rows: listed, pendingInvitationStaffIds, staffApplications } };
}

export type DashboardStaffDetail = {
    /** Always true; installed app builds before 2026-12-23 choose the schedule screen by it. */
    explicitScheduling: true;
    staff: {
        id: string;
        full_name: string;
        email: string | null;
        phone: string | null;
        branch_id: string;
        is_active: boolean;
        percent_master: number | null;
        percent_salon: number | null;
        hourly_rate: number | null;
    };
    branches: Array<{ id: string; name: string; is_active: boolean }>;
    reviews: ReturnType<typeof projectStaffDetailReviews>;
    ratingScore: number | null;
    ratingWeights: {
        reviews: number;
        productivity: number;
        loyalty: number;
        discipline: number;
        windowDays: number;
    } | null;
    /** «Индекс работы» is shown (audit P2): the business has a branch in an open ranking city. */
    workIndexOpen: boolean;
    /** «Принимает живую очередь» (docs/WALK_IN_QUEUE.md §5); null: the queue is off in this business, or its state could not be read. */
    walkIn: { accepts: boolean } | null;
    /** A week with hours, in force or planned; without one no client can be booked. Null: could not be read. */
    hasSchedule: boolean | null;
    access: StaffAccess;
};

/** «Вход в Kelchi» of a card: who holds it, or what invites its master. */
export type StaffAccess = {
    has_account: boolean;
    /** The card of whoever is looking. */
    own: boolean;
    /** Whose account it is; null: nobody's or one's own. */
    account: StaffAccount | null;
    /** An account the owner found was invited and has not answered (API-06). */
    invited: boolean;
    /** A link made earlier that nobody has used. */
    link: LiveStaffLink | null;
};

export type DashboardStaffDetailResult =
    | { ok: true; data: DashboardStaffDetail }
    | { ok: false; reason: 'not_found' | 'load_failed' };

export async function loadDashboardStaffDetail(ctx: DashboardStaffContext, id: string): Promise<DashboardStaffDetailResult> {
    const { supabase, bizId, userId } = ctx;

    // Грузим сотрудника, список филиалов и конфиг рейтинга
    const [
        { data: staff, error: eStaff },
        { data: branches, error: eBr },
        { data: ratingConfig },
        workIndexOpen,
    ] = await Promise.all([
        // Контакты и условия оплаты доступны только руководству бизнеса и самому сотруднику.
        readStaffPrivateFields(supabase, id),
        supabase
            .from('branches')
            .select('id,name,is_active')
            .eq('biz_id', bizId)
            .order('name'),
        supabase
            .from('rating_global_config')
            .select('staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, window_days')
            .eq('is_active', true)
            .order('valid_from', { ascending: false })
            .limit(1)
            .maybeSingle<{
                staff_reviews_weight: number;
                staff_productivity_weight: number;
                staff_loyalty_weight: number;
                staff_discipline_weight: number;
                window_days: number;
            }>(),
        // The caller's own branches: readable with the manager's session.
        isBusinessInOpenRankingCity(supabase, bizId),
    ]);

    if (eStaff?.code === '42501') {
        return { ok: false, reason: 'not_found' };
    }
    if (eStaff) {
        logError('StaffDetailPage', 'Failed to load the staff card', { staffId: id, bizId, error: eStaff });
        return { ok: false, reason: 'load_failed' };
    }
    if (!staff || String(staff.biz_id) !== String(bizId)) {
        return { ok: false, reason: 'not_found' };
    }
    if (eBr) {
        logError('StaffDetailPage', 'Failed to load branches', { bizId, error: eBr });
        return { ok: false, reason: 'load_failed' };
    }

    // Service client для обхода RLS при загрузке отзывов (опционально).
    // В dev окружениях ключ может отсутствовать — тогда работаем через server client с RLS и не падаем.
    let admin = supabase;
    try {
        admin = getServiceClient();
    } catch (e) {
        logWarn('StaffDetailPage', 'SUPABASE_SERVICE_ROLE_KEY not set, using server client (RLS) for reviews', {
            error: e instanceof Error ? e.message : String(e),
        });
    }

    // Оптимизированный запрос: загружаем bookings с отзывами и услугами в одном запросе (фильтр по biz_id)
    const { data: bookingsData, error: bookingsError } = await admin
        .from('bookings')
        .select(`
            id,
            start_at,
            end_at,
            client_name,
            client_phone,
            service_id,
            services:services!bookings_service_id_fkey(name_ru, name_ky, name_en),
            reviews:reviews!reviews_booking_id_fkey(id, rating, comment, created_at)
        `)
        .eq('biz_id', bizId)
        .eq('staff_id', id)
        .order('start_at', { ascending: false })
        .limit(100);

    // FE-08: a failed read is an error, not "no reviews yet".
    if (bookingsError) {
        logError('StaffDetailPage', 'Failed to load staff bookings and reviews', { staffId: id, bizId, error: bookingsError });
        return { ok: false, reason: 'load_failed' };
    }

    const own = Boolean(staff.user_id) && staff.user_id === userId;
    const [queue, card, readiness, waiting, account] = await Promise.all([
        readWalkInQueueSettings(admin, bizId),
        admin.from('staff').select('walk_in_enabled').eq('id', id).maybeSingle<{ walk_in_enabled: boolean | null }>(),
        readStaffReadiness(admin, bizId, { tz: ctx.tz, staffId: id }),
        staff.user_id ? null : readWaitingInvitations(admin, bizId, id),
        staff.user_id && !own ? readStaffAccount(admin, bizId, staff.user_id) : null,
    ]);
    if (card.error) logError('StaffDetailPage', 'Failed to read whether the master takes the live queue', { staffId: id, bizId, error: card.error });
    const walkIn = queue && queue.mode !== 'off' && !card.error ? { accepts: card.data?.walk_in_enabled !== false } : null;

    const ratingScore: number | null =
        typeof (staff as { rating_score?: unknown }).rating_score === 'number'
            ? ((staff as { rating_score?: number }).rating_score as number)
            : null;

    return {
        ok: true,
        data: {
            explicitScheduling: true,
            staff: {
                id: String(staff.id),
                full_name: String(staff.full_name),
                email: staff.email,
                phone: staff.phone,
                branch_id: String(staff.branch_id),
                is_active: Boolean(staff.is_active),
                percent_master: staff.percent_master,
                percent_salon: staff.percent_salon,
                hourly_rate: staff.hourly_rate,
            },
            branches: (branches ?? []).map((b) => ({
                id: String(b.id),
                name: String(b.name),
                is_active: Boolean(b.is_active),
            })),
            reviews: projectStaffDetailReviews(bookingsData ?? []),
            ratingScore,
            ratingWeights: ratingConfig
                ? {
                      reviews: Number(ratingConfig.staff_reviews_weight),
                      productivity: Number(ratingConfig.staff_productivity_weight),
                      loyalty: Number(ratingConfig.staff_loyalty_weight),
                      discipline: Number(ratingConfig.staff_discipline_weight),
                      windowDays: Number(ratingConfig.window_days),
                  }
                : null,
            workIndexOpen,
            walkIn,
            hasSchedule: readiness && readiness.withSchedule.has(id),
            access: {
                has_account: Boolean(staff.user_id),
                own,
                account,
                invited: waiting?.invited.has(id) ?? false,
                link: waiting?.links.get(id) ?? null,
            },
        },
    };
}

export type DashboardStaffScheduleContext = {
    staff: { id: string; full_name: string; branch_id: string };
    /** Active branches of the business, by name. */
    branches: Array<{ id: string; name: string }>;
    /** Always true and null; installed app builds before 2026-12-23 choose the editor by them. */
    explicitScheduling: true;
    legacy: null;
};

export type DashboardStaffScheduleContextResult =
    | { ok: true; data: DashboardStaffScheduleContext }
    | { ok: false; reason: 'not_found' | 'load_failed'; stage?: 'staff' | 'branches'; message?: string };

/** What the schedule page of a master reads on the server. */
export async function loadDashboardStaffScheduleContext(ctx: DashboardStaffContext, id: string): Promise<DashboardStaffScheduleContextResult> {
    const { supabase, bizId } = ctx;

    // сотрудник
    const { data: staff, error: eStaff } = await supabase
        .from('staff')
        .select('id, full_name, branch_id, biz_id')
        .eq('id', id)
        .maybeSingle();

    if (eStaff) return { ok: false, reason: 'load_failed', stage: 'staff', message: eStaff.message };
    if (!staff || String(staff.biz_id) !== String(bizId)) return { ok: false, reason: 'not_found' };

    // филиалы бизнеса
    const { data: branches, error: eBranches } = await supabase
        .from('branches')
        .select('id,name,is_active')
        .eq('biz_id', bizId)
        .order('name');

    if (eBranches) return { ok: false, reason: 'load_failed', stage: 'branches', message: eBranches.message };

    return {
        ok: true,
        data: {
            staff: { id: String(staff.id), full_name: String(staff.full_name || ''), branch_id: String(staff.branch_id) },
            branches: (branches ?? [])
                .filter((b) => b.is_active === true)
                .map((b) => ({ id: String(b.id), name: String(b.name) })),
            explicitScheduling: true,
            legacy: null,
        },
    };
}
