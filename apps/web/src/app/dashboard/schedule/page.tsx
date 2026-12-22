
import { getT } from '@/app/_components/i18n/server';
import TeamSchedule from '@/components/scheduling/TeamSchedule';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { getBizContextForManagers } from '@/lib/authBiz';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «График» of the business (docs/design/SCHEDULE_SIMPLIFICATION.md, step 5): the week of the team and the day card. The
 * layout has already checked the cabinet; the old model of schedules has no team week, so the page then says where to go.
 */
export default async function TeamSchedulePage() {
    const t = await getT();
    const { bizId } = await getBizContextForManagers();
    return (
        <main className="mx-auto max-w-6xl space-y-5 px-3 py-4 sm:px-4 sm:py-6 lg:px-8 lg:py-8">
            <div className="space-y-1">
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('teamSchedule.title')}</h1>
                <p className="text-sm text-[var(--text-secondary)]">{t('teamSchedule.subtitle')}</p>
            </div>
            {explicitSchedulingEnabled()
                ? <TeamSchedule bizId={String(bizId)} />
                : <EmptyState title={t('teamSchedule.title')} description={t('teamSchedule.disabled')}
                    action={<Link href="/dashboard/staff" className="font-semibold text-[var(--accent-text)] underline">{t('dashboard.nav.staff')}</Link>} />}
        </main>
    );
}
