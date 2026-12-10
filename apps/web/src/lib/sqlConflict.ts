/**
 * SQLSTATE that our SQL functions raise for a business refusal the caller answers with 409 or "busy, try
 * again": a stale revision, a closed shift, a booking that changed, a lost outbox lease (20261226090600).
 *
 * Never 40001 or 40P01 for such a refusal: PostgREST (v13, as Supabase runs it) re-runs a transaction that
 * fails with 40001 again and again, so a refusal hung the request for minutes and held a connection
 * (mark-attendance, 10 Dec 2026). PT409 is not retried, and PostgREST answers it with HTTP 409.
 * See docs/FINANCE_RULES.md.
 */
export const BUSINESS_CONFLICT_SQLSTATE = 'PT409';

/** A real serialization failure from Postgres (40001) or a business conflict refusal (PT409). */
export function isConflictSqlState(code: string | null | undefined): boolean {
    return code === '40001' || code === BUSINESS_CONFLICT_SQLSTATE;
}
