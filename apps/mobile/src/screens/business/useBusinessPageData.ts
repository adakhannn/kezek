import { useQuery } from '@tanstack/react-query';
import { effectiveServiceAudience, toBusinessAudience } from '@shared-client/audience';

import { supabase } from '../../lib/supabase';
import { businessToday, promotionsShownToClients } from '../../lib/promotions';
import type {
    BusinessPageBranch,
    BusinessPageBusiness,
    BusinessPageData,
    BusinessPagePromotion,
    BusinessPageService,
    BusinessPageStaff,
} from './businessPageModel';

/**
 * The specialty of each active service (services.specialty_id → specialties.slug), which the salon
 * page groups by. A separate read that never fails the page: without it every service sits under
 * «Другое».
 */
async function readServiceSpecialties(bizId: string): Promise<Map<string, string>> {
    try {
        const { data, error } = await supabase
            .from('services')
            .select('id,specialty:specialties(slug)')
            .eq('biz_id', bizId)
            .eq('active', true);
        if (error || !Array.isArray(data)) return new Map();
        const map = new Map<string, string>();
        for (const row of data as { id: string; specialty?: { slug?: string | null } | { slug?: string | null }[] | null }[]) {
            const specialty = Array.isArray(row.specialty) ? row.specialty[0] : row.specialty;
            if (specialty?.slug) map.set(row.id, specialty.slug);
        }
        return map;
    } catch {
        return new Map();
    }
}

/**
 * The public data of one approved business, read with the anon key like the web page
 * (apps/web/src/app/b/[slug]/page.tsx): the same tables, columns, filters and order, so RLS
 * lets it through signed out. null: no approved business has this slug.
 */
export async function fetchBusinessPage(slug: string): Promise<BusinessPageData | null> {
    const { data: business, error } = await supabase
        .from('businesses')
        .select('id,slug,name,address,phones,contact_phone,contact_whatsapp,contact_email,website_url,review_avg,review_count,tz,description,logo_url,cover_url,audience')
        .eq('slug', slug)
        .eq('is_approved', true)
        .limit(1)
        .maybeSingle();

    if (error) throw error;
    if (!business) return null;

    const biz = { ...business, audience: toBusinessAudience((business as { audience?: unknown }).audience) } as BusinessPageBusiness;
    const [branchesResult, servicesResult, staffResult, bookableResult, specialties] = await Promise.all([
        supabase
            .from('branches')
            .select('id,name,address,review_avg,review_count,directory_links,contact_phone,contact_whatsapp,contact_email,website_url,inherit_business_contacts')
            .eq('biz_id', biz.id)
            .eq('is_active', true)
            .order('review_avg', { ascending: false, nullsFirst: false })
            .order('review_count', { ascending: false })
            .order('name', { ascending: true }),
        supabase
            .from('services')
            .select('id,name_ru,name_ky,name_en,duration_min,price_from,price_to,branch_id,audience')
            .eq('biz_id', biz.id)
            .eq('active', true)
            .order('name_ru', { ascending: true }),
        supabase
            .from('staff')
            .select('id,full_name,branch_id,avatar_url,review_avg,review_count')
            .eq('biz_id', biz.id)
            .eq('is_active', true)
            .order('review_avg', { ascending: false, nullsFirst: false })
            .order('review_count', { ascending: false })
            .order('full_name', { ascending: true }),
        // The website's rule (package 3): can a client book this business now?
        supabase.rpc('business_is_bookable', { p_biz_id: biz.id }),
        readServiceSpecialties(biz.id),
    ]);

    if (branchesResult.error) throw branchesResult.error;
    if (servicesResult.error) throw servicesResult.error;
    if (staffResult.error) throw staffResult.error;

    const branches = (branchesResult.data ?? []) as BusinessPageBranch[];
    let promotions: BusinessPagePromotion[] = [];

    if (branches.length > 0) {
        // RLS returns only the active promotions inside their validity dates to clients; owners and
        // managers read every row of their business, so the dates and types are checked again (R12).
        const promotionsResult = await supabase
            .from('branch_promotions')
            .select('id,branch_id,promotion_type,title_ru,title_ky,title_en,description_ru,description_ky,description_en,params,valid_from,valid_to')
            .in('branch_id', branches.map((branch) => branch.id))
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(50);

        if (promotionsResult.error) throw promotionsResult.error;
        promotions = promotionsShownToClients((promotionsResult.data ?? []) as BusinessPagePromotion[], businessToday(biz.tz));
    }

    return {
        business: biz,
        branches,
        // «Для кого»: each service carries its effective audience (the salon's side wins).
        services: ((servicesResult.data ?? []) as (BusinessPageService & { audience?: unknown })[]).map((service) => ({
            ...service,
            audience: effectiveServiceAudience(biz.audience, service.audience),
            specialty: specialties.get(service.id) ?? null,
        })),
        staff: (staffResult.data ?? []) as BusinessPageStaff[],
        promotions,
        // A failed check keeps the page as read (the website does the same).
        bookable: bookableResult.error ? true : bookableResult.data === true,
    };
}

export function useBusinessPageData(slug: string | undefined) {
    return useQuery({
        queryKey: ['business-page', slug],
        queryFn: () => fetchBusinessPage(slug!),
        enabled: !!slug,
    });
}
