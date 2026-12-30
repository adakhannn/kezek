import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { createSignInClient, type SignInClient } from '@/lib/signInClient';
import { getServiceClient } from '@/lib/supabaseService';

export type VerifiedIdentitySession = { accessToken: string; refreshToken: string };

/** Opens a fresh session of this account in `client`: no password reset, email send or token storage. */
async function openSession(client: Pick<SupabaseClient, 'auth'>, userId: string) {
    const admin = getServiceClient();
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
    if (targetError || target.user?.id !== userId) throw new Error('Sign-in identity unavailable');
    let email = target.user.email;
    if (!email) {
        // Phone-only identities need an internal address for Auth generateLink.
        // Reached only after provider proof + PKCE; UUID avoids address collisions.
        email = `${userId}@auth.kezek.invalid`;
        const { error } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
        if (error) throw new Error('Sign-in identity unavailable');
    }
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (linkError || link.user?.id !== userId || !link.properties?.hashed_token) {
        throw new Error('Sign-in session unavailable');
    }
    const { data, error } = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
    if (error || data.user?.id !== userId || !data.session) throw new Error('Sign-in session unavailable');
    return data.session;
}

/** The tokens of a fresh session, for the app and for a page that keeps the session itself. */
export async function issueSessionForVerifiedUser(userId: string): Promise<VerifiedIdentitySession> {
    const client = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const session = await openSession(client, userId);
    return { accessToken: session.access_token, refreshToken: session.refresh_token };
}

/** A fresh session for the browser that has just proved who it is: `keepSession` puts it into the cookies of the answer. */
export async function signInBrowser(userId: string): Promise<SignInClient> {
    const client = await createSignInClient();
    await openSession(client.supabase, userId);
    return client;
}

