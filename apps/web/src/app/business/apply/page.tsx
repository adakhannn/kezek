import type { BusinessCategoryOption } from './BusinessApplicationForm';
import { BusinessApplicationPageContent } from './BusinessApplicationPageContent';

import { selectBusinessApplicationPhone } from '@/lib/businessApplicationDefaults';
import { readMyLatestBusinessApplication } from '@/lib/businessApplicationService';
import { logError } from '@/lib/log';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The person's latest application, so that the page opens on the right screen; undefined = not read here, the page asks for it itself. */
async function readApplication(userId: string) {
    try {
        return await readMyLatestBusinessApplication({ admin: createSupabaseAdminClient(), userId });
    } catch (error) {
        logError('BusinessApplicationPage', 'The application was not read on the server', error);
        return undefined;
    }
}

export default async function BusinessApplicationPage() {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return <BusinessApplicationPageContent isAuthenticated={false} />;

    const [categoriesResult, profileResult, application] = await Promise.all([
        supabase
            .from('categories')
            .select('slug,name_ru')
            .eq('is_active', true)
            .order('name_ru', { ascending: true }),
        supabase
            .from('profiles')
            .select('full_name,phone,whatsapp_phone,whatsapp_verified,telegram_id,telegram_verified,notify_telegram')
            .eq('id', user.id)
            .maybeSingle(),
        readApplication(user.id),
    ]);

    const categories: BusinessCategoryOption[] = (categoriesResult.data ?? []).flatMap((category) => (
        typeof category.slug === 'string' && typeof category.name_ru === 'string'
            ? [{ slug: category.slug, name: category.name_ru }]
            : []
    ));
    const profile = profileResult.data;
    const metadata = user.user_metadata as { full_name?: unknown; phone?: unknown } | null;

    return (
        <BusinessApplicationPageContent
            isAuthenticated
            categories={categories}
            initialValues={{
                contact_name: profile?.full_name?.trim()
                    || (typeof metadata?.full_name === 'string' ? metadata.full_name.trim() : ''),
                phone: selectBusinessApplicationPhone({
                    profilePhone: profile?.phone,
                    accountPhone: user.phone,
                    metadataPhone: typeof metadata?.phone === 'string' ? metadata.phone.trim() : '',
                    whatsAppPhone: profile?.whatsapp_phone,
                    whatsAppVerified: profile?.whatsapp_verified,
                }),
            }}
            application={application}
            telegramReady={Boolean(profile?.telegram_id && profile.telegram_verified && profile.notify_telegram !== false)}
        />
    );
}
