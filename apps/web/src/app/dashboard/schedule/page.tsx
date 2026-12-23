
import { getT } from '@/app/_components/i18n/server';
import TeamSchedule from '@/components/scheduling/TeamSchedule';
import { getBizContextForManagers } from '@/lib/authBiz';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «График» of the business (docs/design/SCHEDULE_SIMPLIFICATION.md, step 5): the week of the team and the day card. The
 * layout has already checked the cabinet.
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
            <TeamSchedule bizId={String(bizId)} />
        </main>
    );
}
