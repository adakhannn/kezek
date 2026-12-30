import { sanitizeAuthReturnPath } from '@/lib/authReturnUrl';
import type { ViewerAccount } from '@/lib/viewerAccount';

export type CurrentBusinessState = {
    currentBizId: string | null;
    businesses: { id: string }[];
};
export type SignInRedirectDeps = {
    /** Null when the account could not be read. */
    fetchAccount(userId: string): Promise<ViewerAccount | null>;
    /** Asked for an owner only. */
    fetchCurrentBusinessState(): Promise<CurrentBusinessState | null>;
    setCurrentBusiness(bizId: string): Promise<void>;
    warn(message: string, details?: unknown): void;
};

/**
 * Where to go after a sign-in: to the cabinet of the person, a client to the home page. The person waits meanwhile, so it takes one question
 * (viewer_account), an owner two: six were asked one after another, and a client waited for all of them (W-006). The server asks them when it is the one
 * that signs the person in (signInDestination), the browser only when it got the session itself.
 */
export async function decideSignInRedirect(deps: SignInRedirectDeps, fallback: string, userId: string): Promise<string> {
    const destination = sanitizeAuthReturnPath(fallback);

    // An explicit in-app destination resumes the user's flow. Role defaults are
    // only for generic sign-in; authorization remains the destination's job.
    if (destination !== '/') return destination;

    const account = await deps.fetchAccount(userId);
    if (!account) return destination;
    if (account.superAdmin) return '/admin';
    if (account.owner) return ownerCabinet(deps);
    // Administrator of a salon's branch: the desk comes before the master's own cabinet.
    if (account.administrator) return '/administrator';
    return account.staffCard || account.staffRole ? '/staff' : destination;
}

/** The owner of several businesses says which one first. */
async function ownerCabinet(deps: SignInRedirectDeps): Promise<string> {
    let state: CurrentBusinessState | null = null;
    try {
        state = await deps.fetchCurrentBusinessState();
    } catch (error) {
        deps.warn('fetchCurrentBusinessState failed', error);
    }
    const [only, another] = state?.businesses ?? [];
    if (another) return '/select-business';
    // The saved choice may be a business that they manage no longer: the cabinet would refuse it, so the new one is saved before it opens.
    if (only && only.id !== state?.currentBizId) {
        await deps.setCurrentBusiness(only.id).catch((error: unknown) => deps.warn('setCurrentBusiness failed', error));
    }
    return '/dashboard';
}
