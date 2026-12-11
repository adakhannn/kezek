'use client';

import { createContext, useContext, type ReactNode } from 'react';

const DashboardBizContext = createContext<string | null>(null);

/**
 * The business the dashboard is showing (getBizContextForManagers in the layout), for client components that call
 * APIs taking an explicit bizId (the client card). Null outside the business dashboard.
 */
export function useDashboardBizId(): string | null {
    return useContext(DashboardBizContext);
}

export function DashboardBizProvider({ bizId, children }: { bizId: string; children: ReactNode }) {
    return <DashboardBizContext.Provider value={bizId}>{children}</DashboardBizContext.Provider>;
}
