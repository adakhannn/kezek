import { linkId } from '@shared-client/shareLinks';

import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { getServiceClient } from '@/lib/supabaseService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the page of a hall QR shows: public words of a public place, of one branch. Null: there is no such branch for the clients. */
export async function loadHall(branchId: string) {
    if (!UUID.test(branchId)) return null;
    const { data, error } = await getServiceClient().from('branches')
        .select('id, business:businesses!branches_biz_id_fkey!inner(slug)').eq('id', branchId).eq('is_active', true).maybeSingle();
    if (error) throw error;
    const slug = (data?.business as unknown as { slug?: string | null } | null)?.slug;
    const page = slug ? await loadPublicBusinessPage(slug) : null;
    const branch = page?.branches.find(({ id }) => id === branchId);
    if (!page || !branch) return null;
    return {
        bizId: page.biz.id,
        slug: page.biz.slug,
        name: page.biz.name,
        timezone: page.biz.tz,
        bookable: page.bookable,
        branch: { id: branch.id, name: branch.name },
        several: page.branches.length > 1,
        /** The page of the place, opened at this branch. */
        bookHref: `/b/${page.biz.slug}?branch=${linkId(branch.id, page.branches.map(({ id }) => id))}`,
        services: page.services.filter((service) => service.branch_id === branchId)
            .map(({ id, name_ru, name_ky, name_en, duration_min, branch_id }) => ({ id, name_ru, name_ky, name_en, duration_min, branch_id })),
        staff: page.staff.filter((member) => member.branch_id === branchId).map(({ id, full_name, branch_id }) => ({ id, full_name, branch_id })),
    };
}

export type Hall = NonNullable<Awaited<ReturnType<typeof loadHall>>>;
