/**
 * What a booking request is about: the part its request id is kept under. After a lost answer the same attempt goes again with the same id
 * and is the same booking; the database compares the same part (create_confirmed_booking, 20261231730000).
 * With «Любой мастер» the master is no part of it: the list, read again meanwhile, may name another one for the same time.
 */
export function bookingAttemptOf<T extends { staff_id: string; any_staff?: boolean }>(request: T): T | Omit<T, 'staff_id'> {
    if (!request.any_staff) return request;
    const { staff_id: _listed, ...attempt } = request;
    return attempt;
}
