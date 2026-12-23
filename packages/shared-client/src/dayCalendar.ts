/*
 * The day of a business by master: «Записи» → «День» on the website (CalendarDaySection) and in the app
 * (BookingsCalendarTab).
 */

type DayMaster = { id: string; full_name: string; branch_id: string };
type DayBooking = { id: string; staff_id: string | null; staff_name?: string | null; branch_id?: string | null; start_at: string };

export type MasterDay<B> = { member: DayMaster; bookings: B[] };

/**
 * Masters with their bookings of one day, in the order of time. A branch narrows the day to its own bookings, and to the
 * masters who work there or have a booking there (moved to it for the day). A master who is not in the list any more
 * (dismissed, hidden) keeps a place while the day has their bookings: no visit disappears from the calendar.
 */
export function groupDayByMaster<B extends DayBooking>(staff: readonly DayMaster[], bookings: readonly B[], branchId: string | null = null): MasterDay<B>[] {
    const byMaster = new Map<string, B[]>();
    for (const booking of [...bookings].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))) {
        if (branchId && booking.branch_id && booking.branch_id !== branchId) continue;
        const id = booking.staff_id ?? '';
        const own = byMaster.get(id);
        if (own) own.push(booking);
        else byMaster.set(id, [booking]);
    }
    const days: MasterDay<B>[] = staff
        .filter((member) => !branchId || member.branch_id === branchId || byMaster.has(member.id))
        .map((member) => ({ member, bookings: byMaster.get(member.id) ?? [] }));
    const listed = new Set(staff.map((member) => member.id));
    for (const [id, own] of byMaster) {
        if (listed.has(id)) continue;
        days.push({ member: { id, full_name: own[0].staff_name?.trim() || '—', branch_id: own[0].branch_id ?? '' }, bookings: own });
    }
    return days;
}
