import { redirect } from 'next/navigation';
import type { ReactElement } from 'react';

import { getT } from '@/app/_components/i18n/server';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

/**
 * The first line of an admin page that reads with the service client: null for a super admin, for anybody else what the
 * page shows instead. The check of the layout does not protect a page: Next renders the two apart and puts everything
 * the page has read into the answer, whatever the layout shows, and a request for data can leave the layout out.
 */
export async function refuseUnlessSuperAdmin(path: string): Promise<ReactElement | null> {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) redirect(`/auth/sign-in?redirect=${path}`);

    const { isSuperAdmin, error: roleError } = await checkCurrentUserIsSuperAdmin(supabase, user.id);
    if (isSuperAdmin && !roleError) return null;

    const t = await getT();
    return <p className="p-4">{roleError ? t('admin.catalog.common.accessCheckFailed') : t('admin.noAccess.title')}</p>;
}
