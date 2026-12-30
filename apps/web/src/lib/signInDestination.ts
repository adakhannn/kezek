import { readCurrentBusiness, saveCurrentBusiness } from '@/lib/currentBusinessService';
import { logWarn } from '@/lib/log';
import { decideSignInRedirect } from '@/lib/signInRedirectLogic';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import type { DbRpcClient } from '@/lib/supabaseTypes';
import { readViewerAccount } from '@/lib/viewerAccount';

/**
 * Where a person goes whom the server has just signed in; `supabase` acts as them, `returnPath` is the page they came from. The rule is
 * decideSignInRedirect, asked beside the database: a page of its own, «Авторизация…», used to load in the browser for it, and that page was most of the
 * wait after a sign-in (W-008).
 */
export function signInDestination(supabase: DbRpcClient, userId: string, returnPath: string | null | undefined): Promise<string> {
    return decideSignInRedirect({
        fetchAccount: (id) => readViewerAccount(supabase, id),
        async fetchCurrentBusinessState() {
            const state = await readCurrentBusiness(createSupabaseAdminClient(), userId);
            return state.ok ? state.data : null;
        },
        async setCurrentBusiness(bizId) {
            const saved = await saveCurrentBusiness(createSupabaseAdminClient(), userId, bizId);
            if (!saved.ok) throw new Error(saved.message);
        },
        warn: (message, details) => logWarn('SignIn', message, details),
    }, returnPath ?? '/', userId);
}
