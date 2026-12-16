import {
    featureSwitchRequest, parseSectionsSettings, type FeatureSwitch, type QueueMode, type SectionsSettings, type SwitchableSection,
} from '@shared-client/sections';

import { bizHeaders } from '@/lib/requestedBusinessHeader';

/**
 * The site's calls of «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md). The section calls name the business on screen:
 * when another tab has switched to a different one the server refuses (409 business_mismatch) instead of changing that one.
 */
type Result<T> = { ok: true; data: T } | { ok: false; message: string | null };

async function call<T>(bizId: string, path: string, method: string, body: unknown, read: (json: unknown) => T | null): Promise<Result<T>> {
    try {
        const response = await fetch(path, {
            method,
            cache: 'no-store',
            headers: { ...bizHeaders(bizId), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: unknown } | null;
        const data = response.ok && json?.ok ? read(json) : null;
        return data === null ? { ok: false, message: typeof json?.message === 'string' ? json.message : null } : { ok: true, data };
    } catch {
        return { ok: false, message: null };
    }
}

export const loadSections = (bizId: string): Promise<Result<SectionsSettings>> =>
    call(bizId, '/api/dashboard/sections', 'GET', undefined, parseSectionsSettings);

export const saveSection = (bizId: string, section: SwitchableSection, on: boolean): Promise<Result<SectionsSettings>> =>
    call(bizId, '/api/dashboard/sections', 'PUT', { section, on }, parseSectionsSettings);

/** Through the feature's own route, which stays the only writer of its value. */
export function saveFeature(bizId: string, key: FeatureSwitch, value: boolean | QueueMode): Promise<Result<true>> {
    const request = featureSwitchRequest(key, value);
    return call(bizId, request.path, request.method, request.body, () => true as const);
}
