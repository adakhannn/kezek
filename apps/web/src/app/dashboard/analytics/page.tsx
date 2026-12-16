import ReportsPageClient from './ReportsPageClient';

import { getT } from '@/app/_components/i18n/server';
import { SectionGate } from '@/app/dashboard/components/SectionGate';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Отчёты» of the business dashboard (docs/analytics/REPORTS.md). The URL stays /dashboard/analytics. The layout has
 * already checked the owner / admin / manager; GET /api/dashboard/reports checks again and applies the tariff.
 */
export default async function ReportsPage() {
    const t = await getT();
    return (
        <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <div>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('reports.title')}</h1>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('reports.description')}</p>
            </div>
            <SectionGate section="reports"><ReportsPageClient /></SectionGate>
        </main>
    );
}
