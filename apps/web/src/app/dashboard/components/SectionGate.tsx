import { sectionSwitchedOn, type SwitchableSection } from '@shared-client/sections';
import type { ReactNode } from 'react';

import { SectionOff } from '@/app/_components/sections/SectionOff';
import { getBizContextForManagers } from '@/lib/authBiz';
import { canEditSections, loadSectionStates } from '@/lib/sections/businessSections';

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
    const off = <SectionOff section={section} ownerBizId={await canEditSections(context) ? context.bizId : undefined} />;
    return ownPadding ? <div className="px-3 py-4 sm:px-4 sm:py-6 lg:px-8 lg:py-8">{off}</div> : off;
}
