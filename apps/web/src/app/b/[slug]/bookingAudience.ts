import { audienceVisibleTo, type ClientAudience } from '@shared-client/audience';

/**
 * «Для кого» in the booking form (docs/AUDIENCE_SPLIT.md). The side is a visibility filter, never a
 * booking rule: a service the client already chose — from a link (`?service=`, «Повторить запись», a
 * shared link), the state restored after sign-in, or a pick made before switching the side — stays in
 * the list even when it is for the other side. Everything else follows the side.
 */
export function visibleBookingServices<T extends { id: string; audience?: string | null }>(
    services: T[],
    audience: ClientAudience | null,
    selectedIds: readonly string[],
): T[] {
    if (!audience) return services;
    const selected = new Set(selectedIds);
    return services.filter((service) => selected.has(service.id) || audienceVisibleTo(service.audience, audience));
}
