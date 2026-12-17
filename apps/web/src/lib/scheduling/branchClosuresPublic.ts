import type { ClosurePeriod } from '@shared-client/branchClosures';

import { logWarn } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/** Closed periods of each branch, the soonest first; a branch without closures is absent. */
export type ClosuresByBranch = Record<string, ClosurePeriod[]>;

/** The function is not in the database yet (PostgREST schema cache or PostgreSQL): no branch can be closed. */
export const isMissingFunction = (error: unknown) => ['PGRST202', '42883'].includes(String((error as { code?: unknown } | null)?.code ?? ''));

/**
 * The closures of these branches that are not over on `from` (20261231310000), with the words meant for clients; for the service client, which
 * must have checked that the branches are public. It only explains why there is no free time, so a failed read says nothing and never
 * fails the page; a database before the migration has no closures.
 */
export async function readClosuresAhead(db: DbRpcClient, branchIds: readonly string[], from: string): Promise<ClosuresByBranch> {
    if (!branchIds.length) return {};
    try {
        const { data, error } = await db.rpc('branch_closures_ahead', { p_branches: [...branchIds], p_from: from });
        if (error) {
            if (!isMissingFunction(error)) logWarn('BranchClosures', 'Closures of the branches could not be read', { code: error.code ?? null });
            return {};
        }
        const out: ClosuresByBranch = {};
        for (const row of (Array.isArray(data) ? data : []) as Array<{ branch_id?: unknown; date_from?: unknown; date_to?: unknown; note?: unknown }>) {
            if (typeof row?.branch_id !== 'string' || typeof row.date_from !== 'string' || typeof row.date_to !== 'string') continue;
            (out[row.branch_id] ??= []).push({ from: row.date_from, to: row.date_to, note: typeof row.note === 'string' ? row.note : null });
        }
        return out;
    } catch (error) {
        logWarn('BranchClosures', 'Closures of the branches could not be read', { error: error instanceof Error ? error.name : 'unknown' });
        return {};
    }
}
