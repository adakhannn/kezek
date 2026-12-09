/** «Записаться» on the map (direction §5.8): the salon page on that branch, where services are chosen. */
export function branchBookingHref(businessSlug: string, branchId: string) {
    return `/b/${encodeURIComponent(businessSlug)}?${new URLSearchParams({ branch: branchId })}`;
}
