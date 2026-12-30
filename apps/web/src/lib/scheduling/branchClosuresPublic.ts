import type { ClosurePeriod } from '@shared-client/branchClosures';

import { logWarn } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/** Closed periods of each branch, the soonest first; a branch without closures is absent. */
export type ClosuresByBranch = Record<string, ClosurePeriod[]>;

/** The function is not in the database yet (PostgREST schema cache or PostgreSQL): no branch can be closed. */
export const isMissingFunction = (error: unknown) => ['PGRST202', '42883'].includes(String((error as { code?: unknown } | null)?.code ?? ''));

/**
 * The closures of these branches that are not over on `from` (20261231310000), with the words meant for clients; for the service client, which
 * must have checked that the branches are public. A database before the migration has no closures. Throws when they cannot be read: for an answer
 * that is kept.
 */
export async function askClosuresAhead(db: DbRpcClient, branchIds: readonly string[], from: string): Promise<ClosuresByBranch> {
    if (!branchIds.length) return {};
    const { data, error } = await db.rpc('branch_closures_ahead', { p_branches: [...branchIds], p_from: from });
    if (error) {
        if (isMissingFunction(error)) return {};
        throw Object.assign(new Error('Closures of the branches could not be read'), { code: error.code ?? null });
    }
    const out: ClosuresByBranch = {};
    for (const row of (Array.isArray(data) ? data : []) as Array<{ branch_id?: unknown; date_from?: unknown; date_to?: unknown; note?: unknown }>) {
        if (typeof row?.branch_id !== 'string' || typeof row.date_from !== 'string' || typeof row.date_to !== 'string') continue;
        (out[row.branch_id] ??= []).push({ from: row.date_from, to: row.date_to, note: typeof row.note === 'string' ? row.note : null });
    }
    return out;
}

/** They only explain why there is no free time, so closures that cannot be read fail no page: it says nothing of them. */
export function closuresUnread(error: unknown): ClosuresByBranch {
    const { code } = error as { code?: unknown };
    logWarn('BranchClosures', 'Closures of the branches could not be read', code === undefined ? { error: error instanceof Error ? error.name : 'unknown' } : { code });
    return {};
}

/** The same for who asks now. */
export const readClosuresAhead = (db: DbRpcClient, branchIds: readonly string[], from: string): Promise<ClosuresByBranch> =>
    askClosuresAhead(db, branchIds, from).catch(closuresUnread);
