import type { DayOffClaimResult, DayOffLogItem, DayOffMode, DayOffSettings, DayOffTeamBoard } from '@shared-client/dayOff';

import { apiRequest } from '../../lib/api';
import type { DayOffEnvelope } from '../../lib/dayOff';
import { ensureCurrentBusiness } from '../manage/currentBusiness';

/**
 * The manager's day-off routes (day-off CONTRACT §4, /api/dashboard/days-off/*). They act on the current
 * business, so the business is made current first, like every management screen.
 */

export const manageDaysOffKeys = {
    business: (bizId: string) => ['manage-days-off', bizId] as const,
    board: (bizId: string, weekStart: string | null) => ['manage-days-off', bizId, 'board', weekStart] as const,
    log: (bizId: string, weekStart: string | null) => ['manage-days-off', bizId, 'log', weekStart] as const,
};

async function call<T>(bizId: string, endpoint: string, init: RequestInit | undefined, valid: (data: unknown) => boolean): Promise<T> {
    await ensureCurrentBusiness(bizId);
    const response = await apiRequest<DayOffEnvelope<T>>(endpoint, init);
    if (!response?.ok || response.data === undefined || !valid(response.data)) {
        throw new Error('Unexpected day-off response');
    }
    return response.data;
}

const isObject = (data: unknown) => !!data && typeof data === 'object';
const json = (method: 'POST' | 'PUT', body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export function isTeamBoard(data: unknown): data is DayOffTeamBoard {
    const board = data as Partial<DayOffTeamBoard> | null;
    return !!board && typeof board === 'object' && !!board.window && !!board.settings
        && Array.isArray(board.groups) && Array.isArray(board.staff) && Array.isArray(board.conflicts);
}

/** No weekStart: the server's default, next week (W+1). */
export function fetchTeamBoard(bizId: string, weekStart: string | null): Promise<DayOffTeamBoard> {
    const query = weekStart ? `?weekStart=${encodeURIComponent(weekStart)}` : '';
    return call(bizId, `/api/dashboard/days-off${query}`, undefined, isTeamBoard);
}

/** force: over the place rule and the quota, only after the manager confirmed the refusal (§11 #7). */
export function assignDayOff(bizId: string, staffId: string, date: string, force = false): Promise<DayOffClaimResult> {
    return call(bizId, '/api/dashboard/days-off', json('POST', force ? { staffId, date, force: true } : { staffId, date }), isObject);
}

export function releaseDayOff(bizId: string, claimId: string): Promise<{ claimId: string; date: string }> {
    return call(bizId, `/api/dashboard/days-off/${encodeURIComponent(claimId)}/cancel`, json('POST', {}), isObject);
}

export function keepDayOffOverRule(bizId: string, claimId: string): Promise<{ claimId: string }> {
    return call(bizId, `/api/dashboard/days-off/${encodeURIComponent(claimId)}/keep`, json('POST', {}), isObject);
}

export type SettingsPatch = Partial<Pick<DayOffSettings, 'enabled' | 'defaultMode' | 'defaultQuota'>>;

export function updateDayOffSettings(bizId: string, patch: SettingsPatch): Promise<DayOffSettings> {
    return call(bizId, '/api/dashboard/days-off/settings', json('PUT', patch), isObject);
}

/** A missing key leaves the value; null returns it to the business default. */
export type ProfilePatch = { mode?: DayOffMode | null; quotaPerWeek?: number | null };

export function updateDayOffProfile(bizId: string, staffIds: string[], patch: ProfilePatch): Promise<{ updated: number }> {
    return call(bizId, '/api/dashboard/days-off/profile', json('PUT', { staffIds, ...patch }), isObject);
}

export type DayOffLogPage = { items: DayOffLogItem[]; nextBefore: number | null };

export function fetchDayOffLog(bizId: string, weekStart: string | null, before: number | null): Promise<DayOffLogPage> {
    const params = [weekStart ? `weekStart=${encodeURIComponent(weekStart)}` : null, before ? `before=${before}` : null].filter(Boolean);
    return call(bizId, `/api/dashboard/days-off/log${params.length ? `?${params.join('&')}` : ''}`, undefined,
        (data) => isObject(data) && Array.isArray((data as DayOffLogPage).items));
}
