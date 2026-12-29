/**
 * Choices of the booking flow in the order Филиал → Услуга → Мастер → Время (client design §4.4, D1).
 * The same rules as the app (apps/mobile/src/screens/booking/bookingSelection.ts): a master is offered
 * at a branch when it is their home branch or they work there on one of the booking days, and only when
 * they perform every chosen service.
 */

export type WorkLocation = { staff_id: string; branch_id: string; date_on: string };
export type ServiceStaffLink = { service_id: string; staff_id: string; is_active?: boolean };

/** The days of the day strip: `count` business dates from `fromDay` (YYYY-MM-DD), never past `maxDay`. */
export const BOOKING_STRIP_DAYS = 30;

export function bookingStripDays(fromDay: string, maxDay: string, count = BOOKING_STRIP_DAYS): string[] {
    const days: string[] = [];
    const start = Date.parse(`${fromDay}T00:00:00Z`);
    if (!Number.isFinite(start)) return days;
    for (let i = 0; i < count; i += 1) {
        const day = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
        if (maxDay && day > maxDay) break;
        days.push(day);
    }
    return days;
}

/** Masters at the branch: its own, and those who work there on one of the booking days. */
export function staffForBranch<T extends { id: string; branch_id: string }>(
    staff: T[],
    branchId: string,
    locations: readonly WorkLocation[],
): T[] {
    const visiting = new Set(locations.filter((row) => row.branch_id === branchId).map((row) => row.staff_id));
    return staff.filter((person) => person.branch_id === branchId || visiting.has(person.id));
}

/** Who does what as the page brought it with the masters; undefined when it did not (then the browser asks). */
export function linksOfStaff(staff: readonly { id: string; service_ids?: readonly string[] }[]): Array<Required<ServiceStaffLink>> | undefined {
    if (staff.length === 0 || staff.some((person) => !person.service_ids)) return undefined;
    return staff.flatMap((person) => (person.service_ids ?? []).map((serviceId) => ({ service_id: serviceId, staff_id: person.id, is_active: true })));
}

function activeLinks(links: readonly ServiceStaffLink[]) {
    return links.filter((link) => link.is_active !== false);
}

/** Masters who perform every chosen service (all of them while nothing is chosen). */
export function filterStaffForServices<T extends { id: string }>(
    staff: T[],
    links: readonly ServiceStaffLink[],
    serviceIds: readonly string[],
): T[] {
    if (serviceIds.length === 0) return staff;
    const active = activeLinks(links);
    return staff.filter((person) =>
        serviceIds.every((serviceId) => active.some((link) => link.service_id === serviceId && link.staff_id === person.id)),
    );
}

/** Services someone at the branch performs; a business without any links keeps every service. */
export function servicesWithStaff<T extends { id: string }>(
    services: T[],
    links: readonly ServiceStaffLink[],
    staffAtBranch: readonly { id: string }[],
): T[] {
    const active = activeLinks(links);
    if (active.length === 0) return services;
    const present = new Set(staffAtBranch.map((person) => person.id));
    return services.filter((service) => active.some((link) => link.service_id === service.id && present.has(link.staff_id)));
}

/**
 * The days on which one of `staffIds` works at the branch, or null when that is unknown: the
 * work-location answer is not loaded. Then no day is marked as a day off; the slot list still tells.
 */
export function workingDaysOf(
    answer: { locations: readonly WorkLocation[]; complete: boolean } | null | undefined,
    branchId: string,
    staffIds: readonly string[] | null,
): Set<string> | null {
    if (!answer?.complete || !branchId) return null;
    const staff = staffIds ? new Set(staffIds) : null;
    return new Set(answer.locations
        .filter((row) => row.branch_id === branchId && (!staff || staff.has(row.staff_id)))
        .map((row) => row.date_on));
}
