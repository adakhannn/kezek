import 'server-only';

import { redirect } from 'next/navigation';

import { loadAdministratorBranches, type AdministratorBranch } from './access';

import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

export type AdministratorPage = { userId: string; admin: ReturnType<typeof getServiceClient>; branches: AdministratorBranch[] };

/** The administrator of a page: signs in first and comes back; no branch means an empty list, and the page says so. */
export async function administratorPage(path: string): Promise<AdministratorPage> {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect(`/auth/sign-in?redirect=${encodeURIComponent(path)}`);
    const admin = getServiceClient();
    return { userId: user.id, admin, branches: await loadAdministratorBranches(admin, user.id) };
}

/** The branch of the address, else the first one. A branch that is not theirs is never opened, only replaced. */
export function chosenBranch(branches: AdministratorBranch[], wanted: string | undefined): AdministratorBranch | null {
    return branches.find(({ id }) => id === wanted) ?? branches[0] ?? null;
}
