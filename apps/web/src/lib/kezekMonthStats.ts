import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import { logError } from '@/lib/log';
import type { DbRpcClient, DbTableClient } from '@/lib/supabaseTypes';

/**
 * «Kelchi в этом месяце» on the cabinet home (audit P18): what the service brought the business since the 1st of
 * the month in its time zone. Online bookings (bookings.created_via = 'online', holds excluded) and new clients
 * (first visit ever in the business) come from business_reports, the same numbers as «Отчёты»; reviews are the
 * reviews written this month on the business's bookings. Secondary: a failed read hides the card.
 */
export type KezekMonthStats = { from: string; onlineBookings: number; newClients: number; reviews: number };

type Report = { bookings?: { online?: unknown } | null; clients?: { new?: unknown } | null } | null;

export async function readKezekMonthStats(
    admin: DbTableClient & DbRpcClient,
    scope: { bizId: string; actorId: string; timezone: string },
    now: Date = new Date(),
): Promise<KezekMonthStats | null> {
    const from = formatInTimeZone(now, scope.timezone, 'yyyy-MM-01');
    const to = formatInTimeZone(now, scope.timezone, 'yyyy-MM-dd');
    try {
        const [report, reviews] = await Promise.all([
            admin.rpc('business_reports', {
                p_biz_id: scope.bizId, p_actor_id: scope.actorId, p_from: from, p_to: to,
                p_branch_id: null as unknown as string, p_staff_id: null as unknown as string,
                p_locale: 'ru', p_sections: ['clients'],
            }),
            admin.from('reviews')
                .select('id, booking:bookings!reviews_booking_id_fkey!inner(biz_id)', { count: 'exact', head: true })
                .eq('booking.biz_id', scope.bizId)
                .gte('created_at', fromZonedTime(`${from}T00:00:00`, scope.timezone).toISOString()),
        ]);
        if (report.error || reviews.error) {
            logError('DashboardHome', 'Failed to read the month numbers', { bizId: scope.bizId, error: report.error ?? reviews.error });
            return null;
        }
        const data = report.data as Report;
        const online = Number(data?.bookings?.online);
        const fresh = Number(data?.clients?.new);
        if (!Number.isFinite(online) || !Number.isFinite(fresh)) return null;
        return { from, onlineBookings: online, newClients: fresh, reviews: reviews.count ?? 0 };
    } catch (error) {
        logError('DashboardHome', 'Failed to read the month numbers', { bizId: scope.bizId, error });
        return null;
    }
}
