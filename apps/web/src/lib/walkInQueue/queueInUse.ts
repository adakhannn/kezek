import { readWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
import { logError } from '@/lib/log';
import type { DbClient } from '@/lib/supabaseTypes';

const ACTIVE = ['waiting', 'called', 'serving'];

/**
 * Whether the team sees the live queue: it is on, or people are still served after it was switched off. A failed read is not «off»: the
 * board that opens reads it again and shows its own error.
 */
export async function queueInUse(admin: DbClient, bizId: string): Promise<boolean> {
    const [settings, tickets] = await Promise.all([
        readWalkInQueueSettings(admin, bizId),
        admin.from('walk_in_queue_entries').select('id', { count: 'exact', head: true }).eq('biz_id', bizId).in('status', ACTIVE),
    ]);
    if (tickets.error) logError('WalkInQueue', 'Failed to count active queue tickets', { bizId, error: tickets.error });
    return !settings || settings.mode !== 'off' || Boolean(tickets.error) || (tickets.count ?? 0) > 0;
}

/** The same for one master, who may be kept out of the queue («Принимает живую очередь» in the card). */
export async function queueInUseBy(admin: DbClient, bizId: string, staffId: string): Promise<boolean> {
    const [settings, card, tickets] = await Promise.all([
        readWalkInQueueSettings(admin, bizId),
        admin.from('staff').select('walk_in_enabled').eq('id', staffId).maybeSingle(),
        admin.from('walk_in_queue_entries').select('id', { count: 'exact', head: true }).eq('staff_id', staffId).in('status', ACTIVE),
    ]);
    const error = card.error ?? tickets.error;
    if (error) {
        logError('WalkInQueue', 'Failed to read the queue of a master', { bizId, staffId, error });
        return settings?.mode !== 'off' || Boolean(tickets.error);
    }
    return (settings?.mode !== 'off' && card.data?.walk_in_enabled !== false) || (tickets.count ?? 0) > 0;
}
