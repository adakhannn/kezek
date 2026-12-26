import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import {
    selectApplicationPhone,
    type BusinessApplicationForm,
    type BusinessOption,
    type CategoryOption,
    type EvidenceLinks,
    type MyBusinessApplication,
    type MyRoleApplication,
    type RoleApplicationMode,
} from './applicationModel';

export type BusinessApplicationDefaults = {
    categories: CategoryOption[];
    contact_name: string;
    phone: string;
    /** The decision reaches this account in Telegram. */
    telegram_ready: boolean;
};

/**
 * What the website's /business/apply page reads before the form: the active categories, the
 * applicant's name and phone (profile, account, confirmed WhatsApp) and whether Telegram is connected.
 * Read with the user's session; RLS applies as on the website's server component.
 */
export async function fetchBusinessApplicationDefaults(): Promise<BusinessApplicationDefaults> {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) throw new Error('Not signed in');

    const [categoriesResult, profileResult] = await Promise.all([
        supabase.from('categories').select('slug,name_ru').eq('is_active', true).order('name_ru', { ascending: true }),
        supabase
            .from('profiles')
            .select('full_name,phone,whatsapp_phone,whatsapp_verified,telegram_id,telegram_verified,notify_telegram')
            .eq('id', user.id)
            .maybeSingle(),
    ]);
    if (categoriesResult.error) throw categoriesResult.error;

    const categories = ((categoriesResult.data ?? []) as { slug: unknown; name_ru: unknown }[]).flatMap((category) =>
        typeof category.slug === 'string' && typeof category.name_ru === 'string' ? [{ slug: category.slug, name: category.name_ru }] : []);
    const profile = (profileResult.data ?? null) as {
        full_name?: string | null;
        phone?: string | null;
        whatsapp_phone?: string | null;
        whatsapp_verified?: boolean | null;
        telegram_id?: number | null;
        telegram_verified?: boolean | null;
        notify_telegram?: boolean | null;
    } | null;
    const metadata = (user.user_metadata ?? {}) as { full_name?: unknown; phone?: unknown };
    const metadataName = typeof metadata.full_name === 'string' ? metadata.full_name.trim() : '';
    const metadataPhone = typeof metadata.phone === 'string' ? metadata.phone.trim() : '';

    return {
        categories,
        contact_name: profile?.full_name?.trim() || metadataName,
        phone: selectApplicationPhone({
            profilePhone: profile?.phone,
            accountPhone: user.phone,
            metadataPhone,
            whatsAppPhone: profile?.whatsapp_phone,
            whatsAppVerified: profile?.whatsapp_verified,
        }),
        telegram_ready: Boolean(profile?.telegram_id && profile.telegram_verified && profile.notify_telegram !== false),
    };
}

/** The signed-in user's latest business application (null when there is none), as on the website. */
export async function fetchMyBusinessApplication(): Promise<MyBusinessApplication | null> {
    const response = await apiRequest<{ ok?: boolean; application?: MyBusinessApplication | null }>('/business-applications');
    if (!response?.ok) throw new Error('Business application status was not loaded');
    return response.application ?? null;
}

/** The id of the new application. */
export async function submitBusinessApplication(form: BusinessApplicationForm, category: string): Promise<string | null> {
    const response = await apiRequest<{ ok?: boolean; id?: string | null; code?: string }>('/business-applications', {
        method: 'POST',
        // `website` is the website's hidden anti-bot field: always empty from the app.
        body: JSON.stringify({ ...form, website: '', category }),
    });
    if (!response?.ok) throw Object.assign(new Error('Application was not sent'), { details: response });
    return response.id ?? null;
}

export async function searchBusinesses(query: string, signal?: AbortSignal): Promise<BusinessOption[]> {
    const response = await apiRequest<{ ok?: boolean; items?: BusinessOption[] }>(
        `/businesses/search?q=${encodeURIComponent(query.trim())}`,
        { signal },
    );
    if (!response?.ok || !Array.isArray(response.items)) throw new Error('Business search failed');
    return response.items;
}

export async function fetchMyRoleApplications(mode: RoleApplicationMode): Promise<MyRoleApplication[]> {
    const response = await apiRequest<{ ok?: boolean; items?: MyRoleApplication[] }>(`/business-role-applications?requested_role=${mode}`);
    if (!response?.ok) throw new Error('Role applications were not loaded');
    return response.items ?? [];
}

export async function submitRoleApplication(params: {
    bizId: string;
    mode: RoleApplicationMode;
    message: string;
    evidence: EvidenceLinks;
}): Promise<void> {
    const response = await apiRequest<{ ok?: boolean; message?: string }>('/business-role-applications', {
        method: 'POST',
        body: JSON.stringify({
            biz_id: params.bizId,
            requested_role: params.mode,
            message: params.message,
            evidence_links: params.evidence,
        }),
    });
    if (!response?.ok) throw new Error(response?.message || 'Role application was not sent');
}

export async function cancelRoleApplication(id: string): Promise<void> {
    const response = await apiRequest<{ ok?: boolean; message?: string }>(`/business-role-applications/${encodeURIComponent(id)}`, {
        method: 'DELETE',
    });
    if (!response?.ok) throw new Error(response?.message || 'Role application was not cancelled');
}

/** Whether the profile has a name: the staff form asks for one first, as on the website. */
export async function fetchProfileHasName(): Promise<boolean> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const { data, error } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
    if (error) return true;
    return !!(data as { full_name?: string | null } | null)?.full_name?.trim();
}
