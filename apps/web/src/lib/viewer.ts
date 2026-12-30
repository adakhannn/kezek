import 'server-only';

import type { User } from '@supabase/supabase-js';
import { unstable_rethrow } from 'next/navigation';
import { cache } from 'react';

import { getUserAndReadAhead } from '@/lib/callerAhead';
import { logError, logWarn } from '@/lib/log';
import { isAuthSessionMissingError } from '@/lib/supabaseAuthRecovery';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { readViewerAccount, type ViewerAccount } from '@/lib/viewerAccount';

export type Viewer =
    | { status: 'unavailable' }
    | { status: 'anonymous' }
    /** `account` is null when it could not be read. */
    | { status: 'signed-in'; user: Pick<User, 'id' | 'email' | 'phone'>; account: ViewerAccount | null };

async function loadViewer(): Promise<Viewer> {
    let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
    try {
        supabase = await createSupabaseServerClient();
    } catch (error) {
        // Reading cookies while a page is prerendered throws Next's own signal, not a configuration error.
        unstable_rethrow(error);
        logWarn('Viewer', 'Supabase runtime configuration is invalid', error);
        return { status: 'unavailable' };
    }
    // Every page waits for this, so the account is read together with the check of who this is. In a wrapping: a reading that has failed is an
    // answer too and is not asked for again, or the page of a database that is down would wait for it twice.
    const read = async (userId: string) => ({ account: await readViewerAccount(supabase, userId) });
    try {
        const { data, error, ahead } = await getUserAndReadAhead(supabase, read);
        if (error) throw error;
        const { user } = data;
        if (user) {
            const { account } = ahead ?? await read(user.id);
            // One answer carries all the cabinets. When it stops coming, every owner and master just sees the header of a client, and only this alarm
            // says so: the warning with the reason, a line before it, does not raise one.
            if (!account) logError('Viewer', 'The cabinets of a signed-in person could not be read');
            return { status: 'signed-in', user, account };
        }
    } catch (error) {
        if (!isAuthSessionMissingError(error)) logWarn('Viewer', 'Supabase user lookup failed', error);
    }
    return { status: 'anonymous' };
}

/** Who has opened the page, asked once however many parts of the page want to know. */
export const getViewer = cache(loadViewer);
