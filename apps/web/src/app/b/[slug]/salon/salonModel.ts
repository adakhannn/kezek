/**
 * The salon page of client direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.5, §5.2, §4.2):
 * the pure part — which branch opens, how services group by specialty, which services can still be
 * combined with the choice, the opening line and the «Выбрать время» link. No React and no fetch, so the
 * rules are easy to test and to mirror in the app (M3).
 */
import { localDayAndMinutes, parseClockMinutes, type HoursInterval } from '@shared-client/availability';
import { isAllDay } from '@shared-client/branchHours';
import { isSpecialtySlug, type SpecialtySlug } from '@shared-client/rankings';

import { filterStaffForServices, staffForBranch, type ServiceStaffLink, type WorkLocation } from '../bookingSelection';

import { addCalendarDays, HOME_TILE_SLUGS } from '@/app/_components/home/homeModel';

export type SalonService = {
    id: string;
    name_ru: string;
    duration_min: number;
    price_from?: number | null;
    price_to?: number | null;
    branch_id: string;
    /** `specialties.slug` of the service, null without one. */
    specialty?: string | null;
};

export type SalonStaff = { id: string; branch_id: string };
export type SalonBranch = { id: string; name: string };

/** `branch_working_hours` of one branch: weekday (0 = Sunday, the S convention) → intervals. */
export type WeekHours = Partial<Record<number, HoursInterval[]>>;

// ---------- entry params (direction §4.2) ----------

export type SalonParams = {
    branch: string | null;
    specialty: SpecialtySlug | null;
    /** The panel day as given (`today`, `tomorrow` or a date); resolved against «today» on the client. */
    day: string | null;
    staff: string | null;
    services: string[];
};

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | null {
    const raw = Array.isArray(value) ? value[0] : value;
    const trimmed = (raw ?? '').trim();
    return trimmed || null;
}

/** `?branch&s&d&staff&service…` of a salon link (home rows, «Лучшие мастера», back from «Время»). */
export function parseSalonParams(params: RawParams): SalonParams {
    const specialty = first(params.s);
    const services = params.service === undefined ? [] : (Array.isArray(params.service) ? params.service : [params.service]);
    return {
        branch: first(params.branch),
        specialty: specialty && specialty !== 'other' && isSpecialtySlug(specialty) ? specialty : null,
        day: first(params.d),
        staff: first(params.staff),
        services: [...new Set(services.map((id) => id.trim()).filter(Boolean))],
    };
}

/**
 * The branch the page opens on (direction §5.2): the link's branch, else the first branch by name that
 * has a bookable service (a salon never opens on an empty branch), else the first by name. `services`
 * is the salon's list of bookable services; without it only the name order counts.
 */
export function defaultBranchId(
    branches: readonly SalonBranch[],
    requested: string | null,
    locale = 'ru',
    services: readonly Pick<SalonService, 'branch_id'>[] = [],
): string | null {
    if (requested && branches.some((branch) => branch.id === requested)) return requested;
    const sorted = [...branches].sort((a, b) => a.name.localeCompare(b.name, locale));
    const withServices = sorted.find((branch) => services.some((service) => service.branch_id === branch.id));
    return (withServices ?? sorted[0])?.id ?? null;
}

// ---------- services ----------

/** Same group = same `name_ru` (the rule the flow and «в 2 филиалах» use). */
function groupKey(service: Pick<SalonService, 'name_ru'>): string {
    return service.name_ru.trim().toLowerCase();
}

/**
 * The chosen services as the copies of another branch: each maps to the service of the same group there;
 * one without a copy drops out. Order kept, no duplicates.
 */
export function mapServicesToBranch(
    serviceIds: readonly string[],
    services: readonly SalonService[],
    branchId: string,
): string[] {
    const out: string[] = [];
    for (const id of serviceIds) {
        const service = services.find((item) => item.id === id);
        if (!service) continue;
        const copy = service.branch_id === branchId
            ? service
            : services.find((item) => item.branch_id === branchId && groupKey(item) === groupKey(service));
        if (copy && !out.includes(copy.id)) out.push(copy.id);
    }
    return out;
}

export type ServiceGroup<T extends SalonService> = {
    /** The specialty slug, or `other` for services without one. */
    key: SpecialtySlug | 'other';
    services: T[];
};

/**
 * Services grouped by specialty in the tiles' order, «Другое» last; the specialty from the link (`s`)
 * comes first. Inside a group the catalogue order (by name) stays.
 */
export function groupServicesBySpecialty<T extends SalonService>(services: readonly T[], preferred: SpecialtySlug | null): ServiceGroup<T>[] {
    const groups = new Map<SpecialtySlug | 'other', T[]>();
    for (const service of services) {
        const slug = service.specialty && service.specialty !== 'other' && isSpecialtySlug(service.specialty) ? service.specialty : 'other';
        const list = groups.get(slug) ?? [];
        list.push(service);
        groups.set(slug, list);
    }
    const rank = (key: SpecialtySlug | 'other') => {
        if (key === 'other') return 1000;
        if (preferred && key === preferred) return -1;
        const index = HOME_TILE_SLUGS.indexOf(key);
        return index === -1 ? 500 : index;
    };
    return [...groups.entries()]
        .sort(([a], [b]) => rank(a) - rank(b))
        .map(([key, list]) => ({ key, services: list }));
}

export type SelectionRules = {
    /** Active service–master links of the salon; null while they load (then everything is combinable). */
    links: readonly ServiceStaffLink[] | null;
    /** Masters who can take a booking at the branch (home branch or visiting). */
    staffAtBranch: readonly SalonStaff[];
    /** The master filter from a master card or the link. */
    staffId: string | null;
};

function activeLinks(links: readonly ServiceStaffLink[]): ServiceStaffLink[] {
    return links.filter((link) => link.is_active !== false);
}

/** The masters who could do all of `serviceIds` at the branch (the flow's «Мастер» rule). */
export function mastersFor(serviceIds: readonly string[], rules: SelectionRules): SalonStaff[] {
    if (!rules.links) return [...rules.staffAtBranch];
    const pool = rules.staffId ? rules.staffAtBranch.filter((person) => person.id === rules.staffId) : [...rules.staffAtBranch];
    return filterStaffForServices(pool, rules.links, serviceIds);
}

/**
 * Services listed for the branch: the ones someone there performs (all of them while the links load
 * or when the salon has no links at all), only the master's own with a master filter.
 */
export function listedServices<T extends SalonService>(services: readonly T[], branchId: string, rules: SelectionRules): T[] {
    const atBranch = services.filter((service) => service.branch_id === branchId);
    if (!rules.links || activeLinks(rules.links).length === 0) return atBranch;
    return atBranch.filter((service) => mastersFor([service.id], rules).length > 0);
}

/**
 * Whether `serviceId` can join the current choice: some master at the branch (the filtered one, if any)
 * performs all of them. A chosen service is always «combinable» (it can be unticked).
 */
export function canCombine(serviceId: string, selected: readonly string[], rules: SelectionRules): boolean {
    if (selected.includes(serviceId)) return true;
    if (!rules.links || activeLinks(rules.links).length === 0) return true;
    return mastersFor([...selected, serviceId], rules).length > 0;
}

/** Masters at the branch: its own and those working there on one of the next days (flow rule). */
export function salonStaffAtBranch<T extends SalonStaff>(staff: readonly T[], branchId: string, locations: readonly WorkLocation[]): T[] {
    return staffForBranch([...staff], branchId, locations);
}

/** Sum of the chosen services' prices, from–to (the flow's summary rule). */
export function selectionTotals(selected: readonly SalonService[]): { from: number; to: number; duration: number } {
    let from = 0;
    let to = 0;
    let duration = 0;
    for (const service of selected) {
        duration += service.duration_min;
        if (typeof service.price_from === 'number') from += service.price_from;
        if (typeof service.price_to === 'number') to += service.price_to;
    }
    return { from, to, duration };
}

// ---------- the «Выбрать время» link ----------

/**
 * The flow link (direction §4.2): branch, the services, the master (none = «Любой мастер»), the day. The
 * flow opens on «Время» whenever the link has services (W4).
 */
export function chooseTimeHref({
    slug,
    branchId,
    serviceIds,
    staffId,
    day,
}: {
    slug: string;
    branchId: string;
    serviceIds: readonly string[];
    staffId: string | null;
    day: string | null;
}): string {
    const params = new URLSearchParams();
    params.set('branch', branchId);
    for (const id of serviceIds) params.append('service', id);
    if (staffId) params.set('staff', staffId);
    if (day) params.set('day', day);
    return `/b/${slug}/booking?${params.toString()}`;
}

// ---------- the opening line (direction §5.2) ----------

export type OpeningState =
    | { kind: 'open'; until: string }
    /** Today round the clock. */
    | { kind: 'allDay' }
    | { kind: 'opensAt'; at: string }
    | { kind: 'opensTomorrow'; at: string }
    | { kind: 'closedToday' }
    | { kind: 'closed' };

function weekday(day: string): number {
    return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function intervalsOf(hours: WeekHours, day: string): Array<{ start: number; end: number; startText: string; endText: string }> {
    return (hours[weekday(day)] ?? [])
        .map((item) => ({ start: parseClockMinutes(item.start), end: parseClockMinutes(item.end), startText: item.start, endText: item.end }))
        .filter((item): item is { start: number; end: number; startText: string; endText: string } =>
            item.start !== null && item.end !== null && item.end > item.start)
        .sort((a, b) => a.start - b.start);
}

/**
 * «Открыто до 20:00», «Закрыто · откроется в 09:00» (later today), «… завтра в 09:00», «Сегодня выходной»,
 * or plain «Закрыто» when the next opening is further away. Null when the branch has no working hours at
 * all (then the page says nothing rather than «выходной»).
 */
export function openingState(hours: WeekHours | null | undefined, tz: string, now: Date = new Date()): OpeningState | null {
    if (!hours || !Object.values(hours).some((list) => (list ?? []).length > 0)) return null;
    const local = localDayAndMinutes(now, tz);
    if (!local) return null;
    if (isAllDay(hours[weekday(local.day)])) return { kind: 'allDay' };
    const today = intervalsOf(hours, local.day);
    const current = today.find((item) => local.minutes >= item.start && local.minutes < item.end);
    if (current) return { kind: 'open', until: current.endText.slice(0, 5) };
    const later = today.find((item) => item.start > local.minutes);
    if (later) return { kind: 'opensAt', at: later.startText.slice(0, 5) };
    if (today.length === 0) return { kind: 'closedToday' };
    const tomorrow = intervalsOf(hours, addCalendarDays(local.day, 1));
    return tomorrow.length ? { kind: 'opensTomorrow', at: tomorrow[0].startText.slice(0, 5) } : { kind: 'closed' };
}

/**
 * The choice as the page can book it: only listed services (a master filter or another branch may hide
 * some), and — when a link preticked services no master can do together — the longest prefix that still
 * combines. Order kept.
 */
export function validSelection(selected: readonly string[], listedIds: readonly string[], rules: SelectionRules): string[] {
    const out: string[] = [];
    for (const id of selected) {
        if (!listedIds.includes(id) || out.includes(id)) continue;
        if (canCombine(id, out, rules)) out.push(id);
    }
    return out;
}
