'use client';

import { useCallback, useRef } from 'react';

import type { BranchHoursRow } from './scheduleDays';

/** Reads a branch's opening hours once per branch (GET only; nothing is written). */
export function useBranchHours() {
    const cache = useRef(new Map<string, Promise<BranchHoursRow[]>>());
    return useCallback((branchId: string): Promise<BranchHoursRow[]> => {
        const cached = cache.current.get(branchId);
        if (cached) return cached;
        const request = fetch(`/api/branches/${branchId}/schedule`, { cache: 'no-store' })
            .then(async response => {
                const payload = await response.json();
                if (!response.ok || !payload.ok) throw new Error(payload.message || 'BRANCH_HOURS_FAILED');
                const rows = payload.data?.schedule ?? payload.schedule;
                return Array.isArray(rows) ? rows as BranchHoursRow[] : [];
            });
        // A failed read is retried next time instead of being cached.
        request.catch(() => cache.current.delete(branchId));
        cache.current.set(branchId, request);
        return request;
    }, []);
}
