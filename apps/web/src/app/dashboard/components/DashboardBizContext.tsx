'use client';

import type { SectionStates } from '@shared-client/sections';
import { createContext, useContext, type ReactNode } from 'react';

const DashboardBizContext = createContext<string | null>(null);
const DashboardSectionsContext = createContext<SectionStates | null>(null);

/**
 * The business the dashboard is showing (getBizContextForManagers in the layout), for client components that call
 * APIs taking an explicit bizId (the client card). Null outside the business dashboard.
 */
export function useDashboardBizId(): string | null {
    return useContext(DashboardBizContext);
}

/**
 * The section states of that business (docs/BUSINESS_SECTIONS.md), as the menu draws them; null outside the dashboard,
 * which sectionVisible and sectionAcceptsNew read as everything on.
 */
export function useDashboardSections(): SectionStates | null {
    return useContext(DashboardSectionsContext);
}

export function DashboardBizProvider({ bizId, sections = null, children }: { bizId: string; sections?: SectionStates | null; children: ReactNode }) {
    return (
        <DashboardBizContext.Provider value={bizId}>
            <DashboardSectionsContext.Provider value={sections}>{children}</DashboardSectionsContext.Provider>
        </DashboardBizContext.Provider>
    );
}
