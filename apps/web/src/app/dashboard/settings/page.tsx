import { toBusinessAudience } from '@shared-client/audience';

import { BusinessAudienceSettingsForm } from './BusinessAudienceSettingsForm';
import { BusinessContactSettingsForm } from './BusinessContactSettingsForm';
import { BusinessCoverSettingsForm } from './BusinessCoverSettingsForm';
import { BusinessProfileSettingsForm } from './BusinessProfileSettingsForm';
import { BusinessTimeZoneSettingsForm } from './BusinessTimeZoneSettingsForm';
import { ClientAssistantSettingsForm } from './ClientAssistantSettingsForm';
import { RankingOptOutSettingsForm } from './RankingOptOutSettingsForm';
import { ReturnReminderSettingsForm } from './ReturnReminderSettingsForm';
import { ReviewRequestSettingsForm } from './ReviewRequestSettingsForm';
import { SectionsSettingsCard } from './SectionsSettingsCard';
import { ShiftLocationSettingsForm } from './ShiftLocationSettingsForm';
import { WalkInQueueSettingsForm } from './WalkInQueueSettingsForm';
import { WeeklyDigestSettingsForm } from './WeeklyDigestSettingsForm';

import { getServerLocale, getT } from '@/app/_components/i18n/server';
import { returnRemindersUiEnabled } from '@/app/_components/returnReminders/returnRemindersGate';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { PageHeader } from '@/components/ui/PageHeader';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
import { logError } from '@/lib/log';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import { getBusinessTimezone } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function BusinessSettingsPage() {
    const t = getT(await getServerLocale());
    const { supabase, userId, bizId, business } = await getBizContextForManagers();
    const admin = getServiceClient();
    const [{ data: isSuper }, owner] = await Promise.all([
        supabase.rpc('is_super_admin'),
        isBusinessOwner({ admin, userId, bizId }),
    ]);

    if (!isSuper && !owner) {
        return (
            <main className="mx-auto max-w-4xl p-6">
                <AlertBanner
                    variant="danger"
                    title={t('business.contactSettings.noAccessTitle')}
                    message={t('business.contactSettings.noAccessDescription')}
                />
            </main>
        );
    }

    // Read apart: a database without the walk-in columns reads as «off» (docs/WALK_IN_QUEUE.md §16).
    const walkInQueue = await loadWalkInQueueSettings(admin, bizId);
    const { data, error } = await admin
        .from('businesses')
        .select('contact_phone,contact_whatsapp,contact_email,website_url,tz,description,logo_url,cover_url,shift_open_radius_m,audience,ranking_opt_out,review_requests_enabled')
        .eq('id', bizId)
        .maybeSingle();

    // FE-08: a blank form after a failed read would erase the real contacts on save.
    if (error) {
        logError('BusinessSettingsPage', 'Failed to load business contacts', { bizId, error });
        return <LoadFailedNotice page />;
    }

    return (
        <main className="mx-auto max-w-4xl space-y-6 p-6 lg:p-8">
            <PageHeader
                title={t('business.contactSettings.title')}
                description={`${t('business.contactSettings.publicContacts')} ${business?.name || t('business.contactSettings.selectedBusiness')}`}
            />
            <SectionsSettingsCard />
            <BusinessProfileSettingsForm
                initial={{ description: data?.description ?? null, logo_url: data?.logo_url ?? null }}
            />
            <BusinessCoverSettingsForm initial={data?.cover_url ?? null} />
            <BusinessAudienceSettingsForm initial={toBusinessAudience(data?.audience)} />
            <RankingOptOutSettingsForm initial={data?.ranking_opt_out === true} />
            <ReviewRequestSettingsForm initial={data?.review_requests_enabled !== false} />
            {/* Only with RETURN_REMINDERS_ENABLED on; reads its own route and still hides on a 503. */}
            {returnRemindersUiEnabled() ? <ReturnReminderSettingsForm /> : null}
            <WalkInQueueSettingsForm initial={walkInQueue} />
            <ClientAssistantSettingsForm />
            <WeeklyDigestSettingsForm />
            <BusinessContactSettingsForm
                initial={{
                    contact_phone: data?.contact_phone ?? '',
                    contact_whatsapp: data?.contact_whatsapp ?? '',
                    contact_email: data?.contact_email ?? '',
                    website_url: data?.website_url ?? '',
                }}
            />
            <BusinessTimeZoneSettingsForm initial={getBusinessTimezone(data?.tz)} />
            <ShiftLocationSettingsForm initial={data ? data.shift_open_radius_m ?? null : 300} />
        </main>
    );
}
