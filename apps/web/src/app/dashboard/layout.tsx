// apps/web/src/app/dashboard/layout.tsx
import { hiddenSections, type SectionStates } from '@shared-client/sections';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { DashboardBizProvider } from './components/DashboardBizContext';
import { DashboardLayoutClient } from './components/DashboardLayoutClient';
import { LaunchGuide } from './components/LaunchGuide';
import { MobileSidebar } from './components/MobileSidebar';

import { WorkTexts } from '@/app/_components/i18n/WorkTexts';
import { getT } from '@/app/_components/i18n/server';
import { BusinessTimeZoneProvider } from '@/components/BusinessTimeZoneContext';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { getBizContextForManagers, BizAccessError } from '@/lib/authBiz';
import { readInbox } from '@/lib/clientChat/clientChatService';
import { canEditBusiness } from '@/lib/managerAccess';
import { loadDeskInMenu } from '@/lib/reception/pageData';
import { loadSectionStates } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('dashboard.meta.title', 'Kelchi — кабинет бизнеса') };
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
    return <WorkTexts>{await DashboardLayoutContent({ children })}</WorkTexts>;
}

async function DashboardLayoutContent({ children }: { children: React.ReactNode }) {
    let bizId: string;
    let businessTz: string | null = null;
    let sections: SectionStates;
    let canEdit = false;
    let messages = false;
    let reception = false;
    try {
        const context = await getBizContextForManagers();
        bizId = context.bizId;
        businessTz = context.business?.tz ?? null;
        let inbox;
        [sections, inbox, reception] = await Promise.all([
            loadSectionStates(bizId), readInbox(getServiceClient(), context.userId, bizId), loadDeskInMenu(bizId, context.access),
        ]);
        // «Сообщения» (docs/assistant/ASSISTANT.md §v7): while clients may call a person, or somebody still waits for an answer.
        messages = inbox.ok && (inbox.data.enabled || inbox.data.waiting > 0);
        // Only when there is something to offer («Ещё разделы»).
        canEdit = hiddenSections(sections).length > 0 && canEditBusiness(context);
    } catch (e: unknown) {
        if (e instanceof BizAccessError) {
            if (e.code === 'NOT_AUTHENTICATED') {
                redirect('/auth/sign-in?redirect=/dashboard');
            }
            if (e.code === 'SERVICE_UNAVAILABLE') {
                return <DashboardLayoutClient errorType="SERVICE_UNAVAILABLE" />;
            }
            if (e.code === 'NO_BIZ_ACCESS') {
                return (
                    <DashboardLayoutClient
                        errorType="NO_BIZ_ACCESS"
                        diagnostics={e.diagnostics}
                    />
                );
            }
        } else if (e instanceof Error) {
            // Fallback для старых/других ошибок по message
            if (e.message === 'UNAUTHORIZED') {
                redirect('/auth/sign-in?redirect=/dashboard');
            }
            if (e.message === 'NO_BIZ_ACCESS') {
                const diagnostics = e instanceof BizAccessError ? e.diagnostics : undefined;
                return (
                    <DashboardLayoutClient
                        errorType="NO_BIZ_ACCESS"
                        diagnostics={diagnostics}
                    />
                );
            }
        }
        return (
            <DashboardLayoutClient
                errorType="GENERAL"
                errorMessage={e instanceof Error ? e.message : undefined}
            />
        );
    }

    return (
        <div data-cabinet="dashboard" className="min-h-screen bg-[var(--surface-canvas)]">
            <div className="flex items-start">
                <MobileSidebar bizId={bizId} sections={sections} canEditSections={canEdit} messages={messages} reception={reception} />
                <section className="min-h-screen min-w-0 flex-1 pb-8 pt-4 md:pb-0 lg:pt-0">
                    {/* A business change must discard the previous business's data and drafts. */}
                    <ErrorBoundary key={bizId}>
                        <DashboardBizProvider bizId={bizId} sections={sections}>
                            <BusinessTimeZoneProvider timeZone={businessTz}>{children}</BusinessTimeZoneProvider>
                            <LaunchGuide bizId={bizId} />
                        </DashboardBizProvider>
                    </ErrorBoundary>
                </section>
            </div>
        </div>
    );
}
