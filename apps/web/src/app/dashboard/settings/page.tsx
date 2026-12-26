import { toBusinessAudience } from '@shared-client/audience';

import { BookingCancelSettingsForm } from './BookingCancelSettingsForm';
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
import { readWalkInQueueSettings } from '@/lib/dashboardCatalogReadService';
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

    // Read apart; null when it failed: the form then says so and offers a retry, never a wrong «Выключена».
    const walkInQueue = await readWalkInQueueSettings(admin, bizId);
    const [{ data, error }, me] = await Promise.all([
        admin
            .from('businesses')
            .select('contact_phone,contact_whatsapp,contact_email,website_url,tz,description,logo_url,cover_url,shift_open_radius_m,audience,ranking_opt_out,review_requests_enabled')
            .eq('id', bizId)
            .maybeSingle(),
        // Offered to the owner while the business has no phone: clients see it only after a press and a save.
        owner ? admin.from('profiles').select('phone').eq('id', userId).maybeSingle().then((profile) => profile.data) : null,
    ]);

    // FE-08: a blank form after a failed read would erase the real contacts on save.
    if (error) {
        logError('BusinessSettingsPage', 'Failed to load business contacts', { bizId, error });
        return <LoadFailedNotice page />;
    }

    return (
        // The key drops a form's unsaved values when the business changes: they belong to the previous one.
        <main key={bizId} className="mx-auto max-w-4xl space-y-6 p-6 lg:p-8">
            <PageHeader
                title={t('business.contactSettings.title')}
                description={business?.name || t('business.contactSettings.selectedBusiness')}
            />
            <SectionsSettingsCard />
            <BusinessProfileSettingsForm
                bizId={bizId}
                initial={{ description: data?.description ?? null, logo_url: data?.logo_url ?? null }}
            />
            <BusinessCoverSettingsForm bizId={bizId} initial={data?.cover_url ?? null} />
            <BusinessContactSettingsForm
                bizId={bizId}
                initial={{
                    contact_phone: data?.contact_phone ?? '',
                    contact_whatsapp: data?.contact_whatsapp ?? '',
                    contact_email: data?.contact_email ?? '',
                    website_url: data?.website_url ?? '',
                }}
                ownPhone={me?.phone ?? null}
            />
            <BusinessAudienceSettingsForm bizId={bizId} initial={toBusinessAudience(data?.audience)} />
            <RankingOptOutSettingsForm bizId={bizId} initial={data?.ranking_opt_out === true} />
            <ReviewRequestSettingsForm bizId={bizId} initial={data?.review_requests_enabled !== false} />
            {/* Only with RETURN_REMINDERS_ENABLED on; reads its own route and still hides on a 503. */}
            {returnRemindersUiEnabled() ? <ReturnReminderSettingsForm bizId={bizId} /> : null}
            <BookingCancelSettingsForm bizId={bizId} />
            <WalkInQueueSettingsForm bizId={bizId} initial={walkInQueue} />
            <ClientAssistantSettingsForm bizId={bizId} />
            <WeeklyDigestSettingsForm bizId={bizId} />
            <BusinessTimeZoneSettingsForm bizId={bizId} initial={getBusinessTimezone(data?.tz)} />
            <ShiftLocationSettingsForm bizId={bizId} initial={data ? data.shift_open_radius_m ?? null : 300} />
        </main>
    );
}
