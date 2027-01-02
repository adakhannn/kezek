import { readWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
import { logError } from '@/lib/log';
import type { DbClient } from '@/lib/supabaseTypes';

/** Who still has to be called. Whoever sits with a master is no queue: «Принять клиента» works without one. */
const WAITING = ['waiting', 'called'];

/**
 * Whether the team sees the live queue: it is on, or people still wait after it was switched off. A failed read is not «off»: the
 * board that opens reads it again and shows its own error.
 */
export async function queueInUse(admin: DbClient, bizId: string): Promise<boolean> {
    const [settings, tickets] = await Promise.all([
        readWalkInQueueSettings(admin, bizId),
        admin.from('walk_in_queue_entries').select('id', { count: 'exact', head: true }).eq('biz_id', bizId).in('status', WAITING),
    ]);
    if (tickets.error) logError('WalkInQueue', 'Failed to count active queue tickets', { bizId, error: tickets.error });
    return !settings || settings.mode !== 'off' || Boolean(tickets.error) || (tickets.count ?? 0) > 0;
}
