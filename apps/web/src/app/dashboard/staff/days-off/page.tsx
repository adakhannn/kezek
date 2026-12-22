
import TeamDaysOffClient from './TeamDaysOffClient';

import { getT } from '@/app/_components/i18n/server';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Выходные команды» of the business dashboard (day-off SPEC v3 §4.6). The layout has already checked the
 * manager; the deployment flag off (DAY_OFF_PICKS_ENABLED) gives a calm «пока недоступно», not an error.
 */
export default async function TeamDaysOffPage() {
    const t = await getT();
    return (
        <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <div className="space-y-2">
                <Link href="/dashboard/schedule" className="text-sm font-semibold text-[var(--accent-text)]">← {t('teamSchedule.title')}</Link>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('manageDaysOff.title')}</h1>
                <p className="text-sm text-[var(--text-secondary)]">{t('manageDaysOff.subtitle')}</p>
            </div>
            {dayOffPicksEnabled() ? <TeamDaysOffClient /> : <EmptyState title={t('manageDaysOff.unavailableTitle')} description={t('manageDaysOff.unavailableMessage')} />}
        </main>
    );
}
