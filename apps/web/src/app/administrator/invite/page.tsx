import { InviteClient } from './InviteClient';

import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

/** The one-time link of an owner. The token is after «#», so only the browser knows it (docs/ADMINISTRATOR.md). */
export default async function AdministratorInvitePage() {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    return <InviteClient key={user?.id ?? ''} signedIn={Boolean(user)} />;
}
