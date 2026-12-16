import {
    featureSwitchRequest,
    parseSectionStates,
    parseSectionsSettings,
    type FeatureSwitch,
    type QueueMode,
    type SectionsSettings,
    type SectionStates,
    type SwitchableSection,
} from '@shared-client/sections';

import { apiRequest } from '../../../lib/api';
import { bizHeaders } from '../assistant/assistantApi';
import { refreshCurrentBusiness } from '../currentBusiness';

/**
 * «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md). The states are read by anybody on the team for the business or the
 * staff card they name, without making it current; the settings are the owner's and act on the current business, so it is
 * made current first and every call names it (409 business_mismatch when the website has switched meanwhile).
 */
export type SectionsActor = { bizId: string } | { staffId: string };

/** financeOffSince: the instant the day of the switch began, while «Финансы» are off; a master marks his visits from it on. */
export type MemberSections = { canEdit: boolean; states: SectionStates; financeOffSince: string | null };

export const sectionsKeys = {
    member: (actor: SectionsActor | null) => ['business-sections', actor ? ('bizId' in actor ? `biz:${actor.bizId}` : `staff:${actor.staffId}`) : 'none'] as const,
    settings: (bizId: string) => ['manage', bizId, 'sections'] as const,
};

export async function fetchMemberSections(actor: SectionsActor): Promise<MemberSections> {
    const query = 'bizId' in actor ? `bizId=${encodeURIComponent(actor.bizId)}` : `staffId=${encodeURIComponent(actor.staffId)}`;
    const json = await apiRequest<{ ok?: boolean; can_edit?: boolean; sections?: unknown; finance_off_since?: unknown }>(`/api/me/business-sections?${query}`);
    if (!json?.ok) throw new Error('Sections were not read');
    const since = json.finance_off_since;
    return {
        canEdit: json.can_edit === true, states: parseSectionStates(json.sections),
        financeOffSince: typeof since === 'string' && !Number.isNaN(Date.parse(since)) ? since : null,
    };
}

function settingsFrom(json: unknown): SectionsSettings {
    const settings = parseSectionsSettings(json);
    if (!settings) throw new Error('Sections were not read');
    return settings;
}

export async function fetchSectionsSettings(bizId: string): Promise<SectionsSettings> {
    await refreshCurrentBusiness(bizId);
    return settingsFrom(await apiRequest('/api/dashboard/sections', { headers: bizHeaders(bizId) }));
}

export async function saveSection(bizId: string, section: SwitchableSection, on: boolean): Promise<SectionsSettings> {
    await refreshCurrentBusiness(bizId);
    return settingsFrom(await apiRequest('/api/dashboard/sections', {
        method: 'PUT', headers: bizHeaders(bizId), body: JSON.stringify({ section, on }),
    }));
}

/** Through the route the feature's own settings use: it stays the only writer of the value. */
export async function saveFeature(bizId: string, key: FeatureSwitch, value: boolean | QueueMode): Promise<void> {
    const request = featureSwitchRequest(key, value);
    await refreshCurrentBusiness(bizId);
    const json = await apiRequest<{ ok?: boolean }>(request.path, { method: request.method, headers: bizHeaders(bizId), body: JSON.stringify(request.body) });
    if (!json?.ok) throw new Error('The setting was not saved');
}
