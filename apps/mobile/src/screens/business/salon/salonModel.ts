/*
 * The salon page of direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.5, §5.2, §4.4):
 * the pure rules behind it — which branch and day it opens on, which services are listed and how
 * they group, which ones cannot be combined with the current choice, the opening state and the texts
 * of the summary bar. The screen and its tests share them.
 */

import { parseClockMinutes, type HoursInterval } from '@shared-client/availability';
import { isAllDay } from '@shared-client/branchHours';
import { addCalendarDays } from '@shared-client/homePlates';

import { translatePlural, type Translate } from '../../../i18n';
import {
    filterStaffForServices,
    servicesWithStaff,
    summarizeServices,
    type ServiceStaffLink,
} from '../../booking/bookingSelection';
import { isSpecialtySlug, SPECIALTY_SLUGS, type SpecialtySlug } from '../../home/homeAvailability';
import { formatServicePrice, type BusinessPageBranch, type BusinessPageService } from '../businessPageModel';

// ---------------------------------------------------------------------------------------------
// Where the page opens
// ---------------------------------------------------------------------------------------------

/**
 * The branch the page opens on: the `branch` param when the salon has it (a home row, the map, «Лучшие
 * мастера»), else the branch of the first preticked service, else the first branch by name that has a
 * bookable service (so a salon never opens on an empty branch), else the first by name (as W3/W4).
 * `preticked.services` is the salon's whole service list.
 */
export function initialBranchId(
    branches: readonly BusinessPageBranch[],
    param: string | null | undefined,
    preticked?: { serviceIds: readonly string[]; services: readonly Pick<BusinessPageService, 'id' | 'branch_id'>[] },
): string | null {
    if (param && branches.some((branch) => branch.id === param)) return param;
    const first = preticked?.services.find((service) => service.id === preticked.serviceIds[0]);
    if (first && branches.some((branch) => branch.id === first.branch_id)) return first.branch_id;
    const sorted = [...branches].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const withServices = preticked ? sorted.find((branch) => preticked.services.some((service) => service.branch_id === branch.id)) : undefined;
    return (withServices ?? sorted[0])?.id ?? null;
}

/** The panel day: the `day` param when it is one of the 14 days S answers for (today … today + 13), else today. */
export function initialPanelDay(param: string | undefined, today: string): string {
    if (!param || !/^\d{4}-\d{2}-\d{2}$/.test(param)) return today;
    return param >= today && param <= addCalendarDays(today, 13) ? param : today;
}

/** The `specialty` param when it is a known tile slug. */
export function preferredSpecialty(param: string | undefined): SpecialtySlug | null {
    return isSpecialtySlug(param) ? param : null;
}

// ---------------------------------------------------------------------------------------------
// Who can do what (the booking commands' rule, bookingSelection)
// ---------------------------------------------------------------------------------------------

/**
 * The masters and service links the page reasons with. `staffAtBranch` are the masters who take
 * bookings at the selected branch on the booking days (home branch or a visiting day, C5), without
 * those hidden from online booking. null while they load or when they failed: then nothing is
 * restricted, and the time step still applies the rules.
 */
export type SalonRules = { links: ServiceStaffLink[]; staffAtBranch: { id: string }[] } | null;

/** The pool a choice must fit: the preset master alone, else everyone at the branch. */
function poolOf(rules: NonNullable<SalonRules>, staffId: string | null): { id: string }[] {
    return staffId ? rules.staffAtBranch.filter((person) => person.id === staffId) : rules.staffAtBranch;
}

/**
 * The services the page lists for the branch: someone there performs them (as the flow's service
 * step lists them), and with a master filter only that master's services.
 */
export function listedServices<T extends { id: string }>(services: readonly T[], rules: SalonRules, staffId: string | null): T[] {
    if (!rules || rules.links.length === 0) return [...services];
    const performable = servicesWithStaff([...services], rules.links, rules.staffAtBranch);
    if (!staffId) return performable;
    return performable.filter((service) => rules.links.some((link) => link.service_id === service.id && link.staff_id === staffId));
}

/**
 * The listed services that cannot join the current choice: no master of the pool performs all of the
 * chosen services and this one. A chosen service is never in the set (it can always be unticked).
 */
export function notCombinableIds(
    services: readonly { id: string }[],
    selectedIds: readonly string[],
    rules: SalonRules,
    staffId: string | null,
): Set<string> {
    const blocked = new Set<string>();
    if (!rules || rules.links.length === 0 || selectedIds.length === 0) return blocked;
    const pool = poolOf(rules, staffId);
    for (const service of services) {
        if (selectedIds.includes(service.id)) continue;
        if (filterStaffForServices(pool, rules.links, [...selectedIds, service.id]).length === 0) blocked.add(service.id);
    }
    return blocked;
}

/** The chosen services a master performs (a master card keeps only those ticked). */
export function selectionForMaster(selectedIds: readonly string[], rules: SalonRules, staffId: string): string[] {
    if (!rules || rules.links.length === 0) return [...selectedIds];
    return selectedIds.filter((id) => rules.links.some((link) => link.service_id === id && link.staff_id === staffId));
}

/**
 * The chosen services carried to another branch: the same service there (same `name_ru`, the rule the
 * flow's branch sheet uses); services the other branch does not have are dropped.
 */
export function mapSelectionToBranch(
    selectedIds: readonly string[],
    services: readonly Pick<BusinessPageService, 'id' | 'name_ru' | 'branch_id'>[],
    branchId: string,
): string[] {
    const key = (name: string) => name.trim().toLowerCase();
    const result: string[] = [];
    for (const id of selectedIds) {
        const source = services.find((service) => service.id === id);
        if (!source) continue;
        const target = services.find((service) => service.branch_id === branchId && key(service.name_ru) === key(source.name_ru));
        if (target && !result.includes(target.id)) result.push(target.id);
    }
    return result;
}

// ---------------------------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------------------------

export type ServiceGroup<T> = { slug: SpecialtySlug | null; services: T[] };

/**
 * Services grouped by specialty in the tiles' order, those without one under «Другое» last; with a
 * preferred specialty (the home tile) its group comes first.
 */
export function groupBySpecialty<T extends { id: string; specialty?: string | null }>(
    services: readonly T[],
    preferred: SpecialtySlug | null,
): ServiceGroup<T>[] {
    const groups = new Map<SpecialtySlug | null, T[]>();
    for (const service of services) {
        const slug = isSpecialtySlug(service.specialty) ? service.specialty : null;
        const list = groups.get(slug) ?? [];
        list.push(service);
        groups.set(slug, list);
    }
    const order: (SpecialtySlug | null)[] = [...SPECIALTY_SLUGS, null];
    if (preferred) order.sort((a, b) => (a === preferred ? -1 : b === preferred ? 1 : 0));
    return order.filter((slug) => groups.has(slug)).map((slug) => ({ slug, services: groups.get(slug)! }));
}

// ---------------------------------------------------------------------------------------------
// Opening state (from package S `hours` of today)
// ---------------------------------------------------------------------------------------------

export type OpeningState =
    | { kind: 'open'; until: string }
    /** Today round the clock. */
    | { kind: 'allDay' }
    | { kind: 'opensAt'; at: string }
    | { kind: 'closedToday' }
    | { kind: 'closed' };

/**
 * Whether the branch is open now by today's working intervals (business-local minutes). Times stay
 * two-digit («09:00»), as everywhere on the page and on the website.
 */
export function openingStateOf(hours: readonly HoursInterval[] | null | undefined, nowMinutes: number): OpeningState | null {
    if (!hours) return null;
    if (isAllDay(hours)) return { kind: 'allDay' };
    const intervals = hours
        .map((interval) => ({ start: parseClockMinutes(interval.start), end: parseClockMinutes(interval.end), raw: interval }))
        .filter((interval): interval is { start: number; end: number; raw: HoursInterval } => interval.start !== null && interval.end !== null)
        .sort((a, b) => a.start - b.start);
    if (intervals.length === 0) return { kind: 'closedToday' };
    for (const interval of intervals) {
        if (nowMinutes < interval.start) return { kind: 'opensAt', at: interval.raw.start };
        if (nowMinutes < interval.end) return { kind: 'open', until: interval.raw.end };
    }
    return { kind: 'closed' };
}

export function openingStateText(state: OpeningState, t: Translate): string {
    switch (state.kind) {
        case 'open':
            return t('discovery.salon.open.until', { time: state.until });
        case 'allDay':
            return t('discovery.salon.open.allDay');
        case 'opensAt':
            return t('discovery.salon.open.opensAt', { time: state.at });
        case 'closedToday':
            return t('discovery.salon.open.closedToday');
        default:
            return t('discovery.salon.open.closed');
    }
}

// ---------------------------------------------------------------------------------------------
// Summary bar
// ---------------------------------------------------------------------------------------------

/** «2 услуги · 1 600–2 400 сом» (prices summed from–to, as the flow's summary adds them up). */
export function summaryTitle(services: readonly Pick<BusinessPageService, 'duration_min' | 'price_from' | 'price_to'>[], t: Translate): string {
    const total = summarizeServices(services.map((service, index) => ({
        id: String(index),
        duration_min: service.duration_min,
        price_from: service.price_from ?? null,
        price_to: service.price_to ?? null,
    })));
    return `${translatePlural(t, 'discovery.salon.serviceCount', services.length)} · ${formatServicePrice(total, t)}`;
}
