import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Room the database plan gives, in megabytes: 500 on a free Supabase project. Above it Supabase warns and then stops answering, and the site and the app stop with
 * it. After the move to Supabase Pro this is 8192 (docs/OWNER_ACTIONS.md, row 14).
 */
export const DATABASE_LIMIT_MB = 500;
/** At this share the daily health check starts to warn: months before the end, there is time to clean or to move to a bigger plan. */
const WARN_PERCENT = 80;
const ALARM_PERCENT = 95;
const MB = 1024 * 1024;

export type DatabaseSizeHealth = {
    ok: boolean;
    sizeMb: number;
    limitMb: number;
    percent: number;
    /** What takes the most room, with the indexes: it says what to clean. */
    largest: Array<{ table: string; sizeMb: number }>;
};

const isSize = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** In December 2026 the logs of two extensions had quietly taken 338 of 406 MB, and nobody could see it. */
export async function readDatabaseSizeHealth(client: Pick<SupabaseClient, 'rpc'>): Promise<DatabaseSizeHealth> {
    const { data, error } = await client.rpc('database_size_health').abortSignal(AbortSignal.timeout(3000));
    const answer = data as { bytes?: unknown; largest?: unknown } | null;
    if (error || !answer || typeof answer !== 'object' || !isSize(answer.bytes) || answer.bytes === 0 || !Array.isArray(answer.largest)
        || answer.largest.some((row) => typeof row?.table !== 'string' || !isSize(row?.bytes))) {
        throw new Error('DATABASE_SIZE_UNAVAILABLE');
    }
    const percent = Math.round((answer.bytes / (DATABASE_LIMIT_MB * MB)) * 100);
    return {
        ok: percent < WARN_PERCENT,
        sizeMb: Math.round(answer.bytes / MB),
        limitMb: DATABASE_LIMIT_MB,
        percent,
        largest: (answer.largest as Array<{ table: string; bytes: number }>).map((row) => ({ table: row.table, sizeMb: Math.round(row.bytes / MB) })),
    };
}

/** The alert of the daily check, null while there is room. */
export function databaseSizeAlert(size: DatabaseSizeHealth) {
    if (size.ok) return null;
    return {
        type: size.percent >= ALARM_PERCENT ? ('error' as const) : ('warning' as const),
        message: `Database size: ${size.sizeMb} of ${size.limitMb} MB (${size.percent}%)`,
        details: { sizeMb: size.sizeMb, limitMb: size.limitMb, percent: size.percent, largest: size.largest.map((row) => `${row.table} ${row.sizeMb} MB`).join(', ') },
    };
}
