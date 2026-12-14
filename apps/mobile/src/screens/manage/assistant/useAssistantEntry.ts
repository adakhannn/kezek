import { useQuery } from '@tanstack/react-query';

import { assistantKeys, fetchAssistantQuota, isBusinessMismatch } from './assistantApi';

/**
 * The «Помощник» tile of the Business tab: shown only when GET /api/dashboard/assistant/quota answers `enabled: true`
 * for this business (deployment on and the plan has questions). Hidden while loading and on any failure (an older
 * server, no access, offline): it is an extra entry, never a broken one. The screen reads the same query.
 * The counter is read with `X-Kezek-Biz-Id` and never makes the business current; when the website has another business
 * current (409 business_mismatch) the tile stays: opening it makes this business current, then the screen reads again.
 */
export function useAssistantEntry(bizId: string | null) {
    const quota = useQuery({
        queryKey: assistantKeys.quota(bizId ?? 'none'),
        queryFn: () => fetchAssistantQuota(bizId as string),
        enabled: !!bizId,
        retry: false,
        staleTime: 60_000,
    });
    return { visible: !!bizId && (quota.data?.enabled === true || isBusinessMismatch(quota.error)) };
}
