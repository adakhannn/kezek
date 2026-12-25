/**
 * What a booking request is about: the part its request id is kept under. After a lost answer the same attempt goes again with the same id
 * and is the same booking; the database compares the same part (create_confirmed_booking, 20261231730000).
 * With «Любой мастер» the master is no part of it: the list, read again meanwhile, may name another one for the same time.
 * Nor is the client's wish: one typed after the answer was lost belongs to the same visit, and the last one is what the business reads.
 */
export function bookingAttemptOf<T extends { staff_id: string; any_staff?: boolean; client_note?: string }>(
    request: T,
): Omit<T, 'client_note'> | Omit<T, 'staff_id' | 'client_note'> {
    const { client_note: _wish, ...visit } = request;
    if (!request.any_staff) return visit;
    const { client_note: _typed, staff_id: _listed, ...attempt } = request;
    return attempt;
}
