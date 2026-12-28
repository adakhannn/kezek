import { sectionSwitchedOn, type SwitchableSection } from '@shared-client/sections';
import type { ReactNode } from 'react';

import { FinancePastNote } from './FinancePastNote';

import { SectionOff } from '@/app/_components/sections/SectionOff';
import { getBizContextForManagers } from '@/lib/authBiz';
import { canEditBusiness } from '@/lib/managerAccess';
import { loadSectionStates } from '@/lib/sections/businessSections';

/** A finance page of the dashboard; the owner may look at past periods (?past=1) while the section is off, and changes nothing there. */
export async function FinanceGate({ past, pastHref, children }: { past?: string | string[]; pastHref?: string; children: ReactNode }) {
    const context = await getBizContextForManagers();
    if ((await loadSectionStates(context.bizId)).finance !== 'off') return children;
    const isOwner = canEditBusiness(context);
    if (isOwner && pastHref && past === '1') return <><FinancePastNote />{children}</>;
    return (
        <div className="px-3 py-4 sm:px-4 sm:py-6 lg:px-8 lg:py-8">
            <SectionOff section="finance" ownerBizId={isOwner ? context.bizId : undefined} pastHref={isOwner ? pastHref : undefined} />
        </div>
    );
}

/**
 * The content of a dashboard page, or «Раздел выключен» while the owner keeps its section off (docs/BUSINESS_SECTIONS.md).
 * createsNew: a page that only creates something; it is closed while sold packages are still served (closing) too.
 * ownPadding: the content pads itself, so «Раздел выключен» needs the margins of a page.
 */
export async function SectionGate({ section, createsNew = false, ownPadding = false, children }: {
    section: SwitchableSection; createsNew?: boolean; ownPadding?: boolean; children: ReactNode;
}) {
    const context = await getBizContextForManagers();
    const state = (await loadSectionStates(context.bizId))[section];
    if (createsNew ? sectionSwitchedOn(state) : state !== 'off') return children;
    const off = <SectionOff section={section} ownerBizId={canEditBusiness(context) ? context.bizId : undefined} />;
    return ownPadding ? <div className="px-3 py-4 sm:px-4 sm:py-6 lg:px-8 lg:py-8">{off}</div> : off;
}
