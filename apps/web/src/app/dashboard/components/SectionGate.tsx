import type { SwitchableSection } from '@shared-client/sections';
import type { ReactNode } from 'react';

import { SectionOff } from '@/app/_components/sections/SectionOff';
import { getBizContextForManagers } from '@/lib/authBiz';
import { canEditSections, loadSectionStates } from '@/lib/sections/businessSections';

/** The content of a dashboard page, or «Раздел выключен» while the owner keeps its section off (docs/BUSINESS_SECTIONS.md). */
export async function SectionGate({ section, children }: { section: SwitchableSection; children: ReactNode }) {
    const context = await getBizContextForManagers();
    if ((await loadSectionStates(context.bizId))[section] !== 'off') return children;
    return <SectionOff section={section} ownerBizId={await canEditSections(context) ? context.bizId : undefined} />;
}
