import { staffWithWorkingWeek } from '@/lib/launchChecklist';
import { logWarn } from '@/lib/log';
import type { DbTableClient } from '@/lib/supabaseTypes';
import { getBusinessTimezone, todayDateString } from '@/lib/time';

/** Masters who do a service on sale, and masters whose week in force or a planned one has hours: with both, clients can be booked. */
export type StaffReadiness = { withServices: ReadonlySet<string>; withSchedule: ReadonlySet<string> };

/**
 * «Нет услуг» and «Нет графика» of the staff list and the card, by the rules of the launch checklist. For a caller whose right to this business is
 * already checked; the service client, because schedules are hidden from some managers by RLS. Null: could not be read, and nobody is called unready.
 */
export async function readStaffReadiness(admin: DbTableClient, bizId: string, { tz, staffId }: { tz?: string | null; staffId?: string } = {}): Promise<StaffReadiness | null> {
    let links = admin.from('service_staff').select('staff_id, service:services!service_staff_service_id_fkey!inner(id)')
        .eq('is_active', true).eq('service.biz_id', bizId).eq('service.active', true);
    let weeks = admin.from('staff_schedule_versions').select('staff_id, effective_from, revision, days').eq('biz_id', bizId).eq('kind', 'week');
    if (staffId) {
        links = links.eq('staff_id', staffId);
        weeks = weeks.eq('staff_id', staffId);
    }
    const [services, schedules] = await Promise.all([links, weeks.order('effective_from', { ascending: false }).order('revision', { ascending: false })]);
    if (services.error || schedules.error) {
        logWarn('StaffReadiness', 'Services and schedules of the masters are unavailable', { bizId, error: services.error ?? schedules.error });
        return null;
    }
    return {
        withServices: new Set((services.data ?? []).map((row) => row.staff_id)),
        withSchedule: staffWithWorkingWeek(schedules.data ?? [], todayDateString(getBusinessTimezone(tz))),
    };
}
