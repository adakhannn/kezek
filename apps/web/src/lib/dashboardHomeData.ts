import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import type { getBizContextForManagers } from '@/lib/authBiz';
import { publicBookingUrl } from '@/lib/bookingLink';
import { readBusinessFavoritesTotal, type FavoriteDb } from '@/lib/favorites/favoritesService';
import { readKezekMonthStats, type KezekMonthStats } from '@/lib/kezekMonthStats';
import { loadLaunchState, type LaunchChecklist } from '@/lib/launchChecklist';
import { logError } from '@/lib/log';
import { isBusinessInOpenRankingCity } from '@/lib/rankings/rankingsOpen';
import { readReviewRequestStats, type ReviewRequestStats } from '@/lib/reviewRequests/reviewRequestService';
import { loadStaffApplicationSummary, type StaffApplicationSummary } from '@/lib/staffApplicationSummary';
import type { DbRpcClient, DbTableClient } from '@/lib/supabaseTypes';
import { getBusinessTimezone } from '@/lib/time';

type BizContext = Awaited<ReturnType<typeof getBizContextForManagers>>;

export type DashboardRatingWeights = {
    reviews: number;
    productivity: number;
    loyalty: number;
    discipline: number;
    windowDays: number;
};

/** What the business dashboard home (/dashboard) shows; the mobile app reads the same object. */
export type DashboardHomeData = {
    staffApplications: StaffApplicationSummary;
    bizName: string | null;
    bizCity: string | null;
    /** The moment the numbers were read (ISO); the client formats it in its locale. */
    formattedDate: string;
    /** businesses.tz, resolved (Asia/Bishkek when missing). */
    timezone: string;
    bookingsToday: number;
    staffActive: number;
    servicesActive: number;
    branchesCount: number;
    /** The launch checklist (launchChecklist.ts); the website and the app show its steps. */
    launchChecklist: LaunchChecklist;
    /** The public booking link to share (package 3), built from the site origin; null without a slug. */
    bookingLink: string | null;
    /** false: the place opens only by its link (docs/EXAMPLE_PLACE.md), the card with the link says so. */
    inCatalog: boolean;
    /** Not launchChecklist.ready: steps 1–5 are unfinished, the home shows «Завершить настройку». */
    needOnboarding: boolean;
    /**
     * Somebody has booked here or stood in the live queue, ever; true when it could not be read. Before the first client the home has no
     * numbers to show: it opens with the launch steps, then with the link to send to clients.
     */
    hadClients: boolean;
    /** The caller owns the business and has no active staff card: «Я тоже работаю мастером» is offered. */
    canAddSelfAsStaff: boolean;
    ratingScore: number | null;
    ratingConfigScope: 'biz' | 'global' | null;
    ratingWeights: DashboardRatingWeights | null;
    /**
     * «Индекс работы» is shown (audit P2): the business has an active branch in a city with enough
     * businesses with reviews (lib/rankings/rankingsOpen.ts). False → the home hides the rating card.
     */
    workIndexOpen: boolean;
    /** «Просьбы об отзыве за 30 дней: отправлено N, ответили M» (docs/REVIEW_REQUESTS.md); null if unreadable. */
    reviewRequests: ReviewRequestStats | null;
    /**
     * «В избранном у N клиентов» (favorites CONTRACT §3A): distinct clients with a branch of the business in
     * favorites; null when FAVORITES_ENABLED is off or the read failed.
     */
    favoritesTotal: number | null;
    /** «Kelchi в этом месяце» (audit P18): online bookings, new clients, reviews since the 1st; null if unreadable. */
    kezekMonth: KezekMonthStats | null;
};

type RatingConfigRow = {
    staff_reviews_weight: number;
    staff_productivity_weight: number;
    staff_loyalty_weight: number;
    staff_discipline_weight: number;
    window_days: number;
};

/**
 * The numbers of the business dashboard home: bookings today (business day), active staff,
 * services and branches, the rating formula and the pending staff applications (owner only).
 * Everything is read together: each read is a round trip, and the page waits for the slowest chain.
 * `null` when a count failed (FE-08): the caller shows a load error, never zeros.
 */
export async function loadDashboardHomeData(
    ctx: Pick<BizContext, 'supabase' | 'bizId' | 'business' | 'userId'>,
    admin: DbTableClient & DbRpcClient,
    now: Date = new Date(),
): Promise<DashboardHomeData | null> {
    const { supabase, bizId, business, userId } = ctx;
    const biz = business as (typeof business & { city?: string | null }) | null;

    // "Today" is the business day in the business time zone.
    const businessTz = getBusinessTimezone(biz?.tz);
    const todayStr = formatInTimeZone(now, businessTz, 'yyyy-MM-dd');
    const start = fromZonedTime(`${todayStr}T00:00:00`, businessTz).toISOString();
    const end = fromZonedTime(`${todayStr}T23:59:59.999`, businessTz).toISOString();

    const [
        { count: bookingsTodayCount, error: bookingsTodayError },
        { data: ratingConfig },
        { data: bizRatingConfig },
        staffApplications,
        launch,
        ownCard,
        reviewRequests,
        favoritesTotal,
        kezekMonth,
        workIndexOpen,
        hadClients,
    ] = await Promise.all([
        supabase
            .from('bookings')
            .select('id', { count: 'exact', head: true })
            .eq('biz_id', bizId)
            // The number leads to the day calendar, which has no cancelled bookings.
            .neq('status', 'cancelled')
            .gte('start_at', start)
            .lte('start_at', end),
        supabase
            .from('rating_global_config')
            .select('staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, window_days')
            .eq('is_active', true)
            .order('valid_from', { ascending: false })
            .limit(1)
            .maybeSingle<RatingConfigRow>(),
        supabase
            .from('rating_biz_config')
            .select('staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, window_days')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('valid_from', { ascending: false })
            .limit(1)
            .maybeSingle<RatingConfigRow>(),
        loadStaffApplicationSummary(userId, bizId),
        loadLaunchState(admin, bizId, business, now),
        readOwnStaffCard(admin, bizId, userId),
        readHomeReviewRequestStats(admin, bizId),
        readBusinessFavoritesTotal(admin as unknown as FavoriteDb, bizId),
        readKezekMonthStats(admin, { bizId, actorId: userId, timezone: businessTz }, now),
        isBusinessInOpenRankingCity(admin, bizId),
        readHadClients(admin, bizId),
    ]);

    if (bookingsTodayError) {
        logError('DashboardHome', 'Failed to count today bookings', { bizId, error: bookingsTodayError });
    }
    if (bookingsTodayError || !launch) {
        return null;
    }
    const { checklist: launchChecklist, staffActive, servicesActive, branchesCount } = launch;
    const bookingsToday = bookingsTodayCount ?? 0;

    const effectiveRatingConfig = bizRatingConfig ?? ratingConfig;

    return {
        staffApplications,
        bizName: biz?.name || null,
        bizCity: biz?.city || null,
        formattedDate: now.toISOString(),
        timezone: businessTz,
        bookingsToday,
        staffActive,
        servicesActive,
        branchesCount,
        launchChecklist,
        bookingLink: biz?.slug ? publicBookingUrl(biz.slug) : null,
        inCatalog: biz?.in_catalog !== false,
        // Setup is missing data, not a quiet day: once a client can really book (steps 1–5) and there
        // are no bookings today, the home shows the "growth" focus instead of «Завершить настройку».
        needOnboarding: !launchChecklist.ready,
        hadClients,
        canAddSelfAsStaff: Boolean(biz?.owner_id && biz.owner_id === userId && ownCard !== 'active'),
        ratingScore: biz?.rating_score ?? null,
        ratingConfigScope: effectiveRatingConfig ? (bizRatingConfig ? 'biz' : 'global') : null,
        ratingWeights: effectiveRatingConfig
            ? {
                  reviews: Number(effectiveRatingConfig.staff_reviews_weight),
                  productivity: Number(effectiveRatingConfig.staff_productivity_weight),
                  loyalty: Number(effectiveRatingConfig.staff_loyalty_weight),
                  discipline: Number(effectiveRatingConfig.staff_discipline_weight),
                  windowDays: Number(effectiveRatingConfig.window_days),
              }
            : null,
        workIndexOpen,
        reviewRequests,
        favoritesTotal,
        kezekMonth,
    };
}

/** Whether anybody has ever booked here or stood in the live queue. A failed read says yes: the home then looks as it always does. */
async function readHadClients(admin: DbTableClient, bizId: string): Promise<boolean> {
    // The queue is asked only where there is no booking: a working business answers with the first read.
    for (const table of ['bookings', 'walk_in_queue_entries'] as const) {
        const { data, error } = await admin.from(table).select('id').eq('biz_id', bizId).limit(1);
        if (error) {
            logError('DashboardHome', 'Failed to read whether the business had clients', { bizId, table, error });
            return true;
        }
        if ((data ?? []).length > 0) return true;
    }
    return false;
}

/** The review-request numbers are secondary: a failed read hides the line instead of failing the home. */
async function readHomeReviewRequestStats(admin: DbRpcClient, bizId: string): Promise<ReviewRequestStats | null> {
    try {
        return await readReviewRequestStats(admin, bizId, 30);
    } catch (error) {
        logError('DashboardHome', 'Failed to read review request stats', { bizId, error });
        return null;
    }
}

/** The caller's own staff card in this business: 'active', 'inactive' or 'none' (a failed read: 'active', so nothing is offered). */
export async function readOwnStaffCard(admin: DbTableClient, bizId: string, userId: string): Promise<'active' | 'inactive' | 'none'> {
    const { data, error } = await admin
        .from('staff')
        .select('id, is_active')
        .eq('biz_id', bizId)
        .eq('user_id', userId)
        .maybeSingle();
    if (error) {
        logError('DashboardHome', 'Failed to read the caller staff card', { bizId, error });
        return 'active';
    }
    if (!data) return 'none';
    return (data as { is_active: boolean | null }).is_active ? 'active' : 'inactive';
}
