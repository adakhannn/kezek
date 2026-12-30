import { getSupabaseUrl } from '@/lib/env';
import { cookiesOfThePersonTaken } from '@/lib/keptCookies';
import { logWarn } from '@/lib/log';
import type { DbAuthClient } from '@/lib/supabaseTypes';

/**
 * Ends the session at Supabase Auth, as `supabase.auth.signOut()` of the browser does: all sessions of the account. The browser asks as well, but it
 * leaves its pages while it asks, and the session of a request that was called off could still be renewed. Whatever comes back, the browser forgets it.
 */
export async function endSession({ userClient, admin }: { userClient: DbAuthClient; admin: DbAuthClient }): Promise<void> {
  // A session that has run out is renewed first: only a token that still works can end it.
  const { data: { session } } = await userClient.auth.getSession();
  if (!session) return;
  const { error } = await admin.auth.admin.signOut(session.access_token);
  // 401, 403 and 404: it is over already, the browser was quicker.
  if (error && ![401, 403, 404].includes(error.status ?? 0)) logWarn('AuthSignOut', 'The session was not ended', error);
}

export function clearSupabaseAuthCookies<T extends {
  cookies: {
    delete: (name: string) => void;
    set: (name: string, value: string, options: Record<string, unknown>) => void;
  };
}>(response: T): T {
  const url = getSupabaseUrl();
  const projectRef = url.split('//')[1].split('.')[0];
  const cookieNames = [
    `sb-${projectRef}-auth-token`,
    `sb-${projectRef}-auth-token-code-verifier`,
  ];

  cookieNames.forEach((name) => {
    response.cookies.delete(name);
    response.cookies.set(name, '', { expires: new Date(0), path: '/' });
    response.cookies.set(name, '', { expires: new Date(0), path: '/', domain: undefined });
  });
  // The answer to the page has taken them already (middleware.ts); a tab that is still open may have written some of them since.
  for (const { name, value, options } of cookiesOfThePersonTaken()) response.cookies.set(name, value, options);

  return response;
}
