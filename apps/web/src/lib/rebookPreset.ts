/**
 * «Записаться снова» (owner request, 4 December 2026; docs/REBOOK.md).
 *
 * A completed visit (status `paid`, «Выполнено») becomes a preset for a new booking: the same business,
 * branch, master and services. What the client can still book is checked against the public catalog,
 * the same data the booking form shows to everyone (anon client):
 * - the business takes no online bookings (business_is_bookable) → no button (`null`);
 * - none of the visit's services is active in that branch any more → the business page;
 * - the master is dismissed, hidden from online booking (plan limit), moved to another branch or no
 *   longer performs every remaining service → the form keeps branch + services and asks to choose a
 *   master (`choose_staff`);
 * - otherwise → the time step with the nearest free day (`slots`).
 * Nothing here books or reserves anything; the booking command re-checks everything as usual.
 */

export type RebookAction = 'slots' | 'choose_staff' | 'business_page';

export type RebookVisitService = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
};

export type RebookVisit = {
    bookingId: string;
    startAt: string;
    business: { id: string; slug: string; name: string; tz?: string | null };
    branch: { id: string; name: string } | null;
    staff: { id: string; full_name: string } | null;
    /** The visit's services in visit order; names may be missing for an archived service. */
    serviceIds: string[];
    services: RebookVisitService[];
};

export type RebookPreset = {
    action: RebookAction;
    branchId: string | null;
    /** The visit's master when they can still be booked for these services, else null. */
    staffId: string | null;
    /** The visit's services that are still active in the branch, in visit order. */
    serviceIds: string[];
    /** Path on the website: the booking form with the preset, or the business page. */
    webPath: string;
};

export type RebookCatalog = {
    bookableBusinessIds: Set<string>;
    /** Active services: id → branch_id. */
    activeServices: Map<string, string>;
    activeBranchIds: Set<string>;
    /** Active masters who take online bookings: id → home branch_id. */
    bookableStaff: Map<string, string>;
    /** Active service_staff pairs as `${serviceId}:${staffId}`. */
    staffServices: Set<string>;
};

export type RebookCandidate = {
    booking_id: string;
    last_visit_at: string;
    action: RebookAction;
    /** tz: businesses.tz, for showing the last visit date in the business zone. */
    business: { id: string; slug: string; name: string; tz: string | null };
    branch: { id: string; name: string } | null;
    /** The master of the visit (shown as «к кому»); `staff_available` says whether they are preset. */
    staff: { id: string; full_name: string } | null;
    staff_available: boolean;
    /** Services preset in the form (still available); for `business_page` — the visit's services. */
    services: RebookVisitService[];
    preset: { branch_id: string | null; staff_id: string | null; service_ids: string[] };
    web_path: string;
};

export const REBOOK_CANDIDATES_DEFAULT_LIMIT = 3;
export const REBOOK_CANDIDATES_MAX_LIMIT = 10;

export function rebookBookingPath(slug: string, preset: { branchId: string | null; staffId: string | null; serviceIds: string[] }): string {
    const params = new URLSearchParams();
    // With a master the form opens on the time step; without one, on the master step (branch is
    // known, services travel in the link and are kept until a master is chosen).
    params.set('step', preset.staffId ? '5' : '3');
    if (preset.branchId) params.set('branch', preset.branchId);
    if (preset.staffId) params.set('staff', preset.staffId);
    for (const id of preset.serviceIds) params.append('service', id);
    params.set('rebook', '1');
    return `/b/${encodeURIComponent(slug)}/booking?${params}`;
}

export function businessPagePath(slug: string): string {
    return `/b/${encodeURIComponent(slug)}`;
}

/** The pure rule: what «Записаться снова» does for one visit, or null when it is hidden. */
export function resolveRebookPreset(visit: RebookVisit, catalog: RebookCatalog): RebookPreset | null {
    const { business, branch, staff } = visit;
    if (!business.slug || !catalog.bookableBusinessIds.has(business.id)) return null;

    const branchId = branch?.id ?? null;
    const uniqueServiceIds = [...new Set(visit.serviceIds.filter(Boolean))];
    const available = branchId && catalog.activeBranchIds.has(branchId)
        ? uniqueServiceIds.filter((id) => catalog.activeServices.get(id) === branchId)
        : [];

    if (!branchId || available.length === 0) {
        return { action: 'business_page', branchId: null, staffId: null, serviceIds: [], webPath: businessPagePath(business.slug) };
    }

    const staffId = staff?.id ?? null;
    const staffOk = !!staffId
        && catalog.bookableStaff.get(staffId) === branchId
        && available.every((serviceId) => catalog.staffServices.has(`${serviceId}:${staffId}`));

    const preset = { branchId, staffId: staffOk ? staffId : null, serviceIds: available };
    return {
        action: staffOk ? 'slots' : 'choose_staff',
        ...preset,
        webPath: rebookBookingPath(business.slug, preset),
    };
}
