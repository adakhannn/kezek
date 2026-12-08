/**
 * The booking lead time: clients are offered only starts more than this many minutes from now.
 * The time step of the website and the app, and the public availability SQL
 * (get_public_branch_starts_v1, `now() + interval '30 minutes'`), use the same value; a web test reads
 * the migration and fails when they differ.
 */
export const BOOKING_MIN_LEAD_MIN = 30;
