import AssistantPageClient from './AssistantPageClient';

import { getT } from '@/app/_components/i18n/server';
import { SectionGate } from '@/app/dashboard/components/SectionGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { cabinetAssistantEnabled } from '@/lib/assistant/assistantConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Помощник» of the business dashboard (docs/assistant/ASSISTANT.md). The layout has already checked the owner / admin /
 * manager; the API checks again and counts the monthly questions. The conversation lives only in this page.
 */
export default async function AssistantPage() {
    const t = await getT();
    return (
        <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <div>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('assistant.title')}</h1>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('assistant.description')}</p>
            </div>
            {cabinetAssistantEnabled() ? <SectionGate section="assistant"><AssistantPageClient /></SectionGate> : <EmptyState title={t('assistant.unavailable')} />}
        </main>
    );
}
