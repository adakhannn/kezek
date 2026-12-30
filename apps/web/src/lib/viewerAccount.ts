import { isAudienceChoice, type AudienceChoice } from '@shared-client/audience';

import { logWarn } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/** What every page knows about the signed-in person: the answer of viewer_account(), one question to the database (W-006). */
export type ViewerAccount = {
    superAdmin: boolean;
    /** Owns a business or is its co-owner. */
    owner: boolean;
    /** Has an active card of a master in at least one business: a master of several has one card in each (ARCH-02). */
    staffCard: boolean;
    /** Has the role of a master, whether or not there is a card. */
    staffRole: boolean;
    /** Administrator of at least one branch (branch_admins). */
    administrator: boolean;
    fullName: string | null;
    /** Telegram is linked and confirmed. */
    telegram: boolean;
    /** «Кому» of the profile; null = not chosen. */
    audience: AudienceChoice | null;
};

/** The answer of viewer_account(), about `userId` and nobody else. There is none for a person whose access has been taken away. */
function parseAccount(answer: unknown, userId: string): ViewerAccount {
    const row = answer as Record<string, unknown> | null;
    if (row?.user_id !== userId) throw new Error('viewer_account: the answer is not about who asked');
    // One that is not there is not a «no» (ARCH-06): a database older than the site would take a cabinet away from everybody, and the app would
    // remember it.
    const flag = (name: string): boolean => {
        const value = row[name];
        if (typeof value !== 'boolean') throw new Error(`viewer_account: no ${name} in the answer`);
        return value;
    };
    return {
        superAdmin: flag('super_admin'),
        owner: flag('owner'),
        staffCard: flag('staff_card'),
        staffRole: flag('staff_role'),
        administrator: flag('administrator'),
        fullName: typeof row.full_name === 'string' ? row.full_name.trim() || null : null,
        telegram: flag('telegram'),
        audience: isAudienceChoice(row.audience) ? row.audience : null,
    };
}

/** What is known about the caller of `supabase`, whose id is `userId`; null when it could not be read. That is not «no roles» (ARCH-06). */
export async function readViewerAccount(supabase: DbRpcClient, userId: string): Promise<ViewerAccount | null> {
    try {
        const { data, error } = await supabase.rpc('viewer_account');
        if (error) throw error;
        return parseAccount(data, userId);
    } catch (error) {
        logWarn('Viewer', 'The account of the signed-in person could not be read', error);
        return null;
    }
}
