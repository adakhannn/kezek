import { formatInTimeZone } from 'date-fns-tz';

import { bookingCountForm } from '@/lib/bookingCountForm';

/*
 * The client's side of the live queue on the website («Записаться следующим», docs/WALK_IN_QUEUE.md §5, §11;
 * contracts in docs/api/CLIENT_AND_AUTH_FLOWS.md «Живая очередь»). Pure shapes and rules shared by the salon
 * page block, the join form and «Моя очередь»; the app has the same rules (apps/mobile clientQueueApi.ts).
 */

export type Translate = (key: string, fallback?: string) => string;
export type Locale = 'ru' | 'ky' | 'en';

export type QueueAvailabilityBranch = { branch_id: string; open_staff: number; needs_location: boolean };
export type QueueAvailability = { enabled: boolean; requires_shift: boolean; branches: QueueAvailabilityBranch[] };

export type QueueOption = {
    staff_id: string | null;
    available: boolean;
    reason: string | null;
    eta_start: string | null;
    position: number | null;
    waiting_count: number | null;
};
export type QueuePreview = QueueOption & { options: QueueOption[] };

export type ClientQueueService = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number };

export type ClientQueueEntry = {
    id: string;
    status: string;
    close_reason: string | null;
    booking_id: string;
    staff_id: string;
    start_at: string;
    end_at: string;
    eta_start: string | null;
    position: number | null;
    people_ahead: number | null;
    joined_at: string;
    called_at: string | null;
    serving_at: string | null;
    closed_at: string | null;
    services: ClientQueueService[];
    business: { name: string; slug: string | null; tz: string | null } | null;
    branch: { name: string; address: string | null } | null;
    staff: { id: string; name: string } | null;
};

export const MAX_QUEUE_SERVICES = 5;
/** Docs §8: the ticket screen polls every 15 s while it is visible. */
export const CLIENT_QUEUE_POLL_MS = 15_000;
const ACTIVE = ['waiting', 'called', 'serving'];
const FREE_NOW_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
const str = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const int = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** Fills {name}-style placeholders. */
export function fill(text: string, params: Record<string, string | number>): string {
    return Object.entries(params).reduce((result, [key, value]) => result.split(`{${key}}`).join(String(value)), text);
}

function plural(t: Translate, locale: Locale, key: string, count: number, params: Record<string, string | number> = {}): string {
    return fill(t(`${key}.${bookingCountForm(count, locale)}`), { ...params, count });
}

// ---------------------------------------------------------------- availability

export function parseQueueAvailability(data: unknown): QueueAvailability {
    if (!isRecord(data) || data.enabled !== true) return { enabled: false, requires_shift: false, branches: [] };
    return {
        enabled: true,
        requires_shift: data.requires_shift !== false,
        branches: (Array.isArray(data.branches) ? data.branches : []).filter(isRecord)
            .filter((row) => typeof row.branch_id === 'string')
            .map((row) => ({ branch_id: row.branch_id as string, open_staff: int(row.open_staff) ?? 0, needs_location: row.needs_location === true })),
    };
}

/** The branches where «Встать в очередь» is offered: clients may queue and a master is on shift (if the salon needs one). */
export function queueBranches(availability: QueueAvailability | null | undefined): QueueAvailabilityBranch[] {
    if (!availability?.enabled) return [];
    return availability.branches.filter((branch) => !availability.requires_shift || branch.open_staff > 0);
}

// ---------------------------------------------------------------- preview

function parseOption(value: unknown): QueueOption | null {
    if (!isRecord(value)) return null;
    return {
        staff_id: str(value.staff_id),
        available: value.available === true,
        reason: str(value.reason),
        eta_start: str(value.eta_start),
        position: int(value.position),
        waiting_count: int(value.waiting_count),
    };
}

export function parseQueuePreview(data: unknown): QueuePreview | null {
    const top = parseOption(data);
    if (!top || !isRecord(data)) return null;
    return {
        ...top,
        options: (Array.isArray(data.options) ? data.options : []).map(parseOption)
            .filter((option): option is QueueOption => option !== null && option.staff_id !== null),
    };
}

/** GET /api/queue/preview: one master or any=1, every service as a repeated service_id. */
export function previewUrl(branchId: string, staffId: string | null, serviceIds: readonly string[]): string {
    const params = new URLSearchParams({ branch_id: branchId });
    if (staffId) params.set('staff_id', staffId);
    else params.set('any', '1');
    for (const id of serviceIds) params.append('service_id', id);
    return `/api/queue/preview?${params.toString()}`;
}

export function previewAhead(option: QueueOption): number {
    return Math.max(0, (option.position ?? 1) - 1);
}

export function isFreeNow(option: QueueOption, now: number): boolean {
    if (!option.available || previewAhead(option) > 0) return false;
    if (!option.eta_start) return true;
    return Date.parse(option.eta_start) - now <= FREE_NOW_MS;
}

const REFUSAL_KEYS: Record<string, string> = {
    disabled: 'queue.client.reason.disabled',
    already_queued: 'queue.client.reason.alreadyQueued',
    blocked: 'queue.client.reason.blocked',
    daily_limit: 'queue.client.reason.dailyLimit',
    staff_unavailable: 'queue.client.reason.staffUnavailable',
    not_working_today: 'queue.client.reason.notWorkingToday',
    shift_not_open: 'queue.client.reason.shiftNotOpen',
    service_not_performed: 'queue.client.reason.serviceNotPerformed',
    full: 'queue.client.reason.full',
    no_time_today: 'queue.client.reason.noTimeToday',
    wait_too_long: 'queue.client.reason.waitTooLong',
    no_staff_available: 'queue.client.reason.noStaffAvailable',
};

/** A refusal in human words; an unknown reason of a newer server reads as «нельзя сейчас». */
export function refusalText(reason: string | null | undefined, t: Translate): string {
    return t((reason && REFUSAL_KEYS[reason]) || 'queue.client.reason.unknown');
}

/** The master is busy today: an ordinary booking is the way out. */
export function suggestsBooking(reason: string | null | undefined): boolean {
    return reason === 'full' || reason === 'no_time_today' || reason === 'wait_too_long';
}

/** Only the salon can lift these: the client asks the administrator. */
export function needsAdministrator(reasonOrCode: string | null | undefined): boolean {
    return ['blocked', 'walk_in_blocked', 'walk_in_too_far', 'location_required', 'location_imprecise'].includes(reasonOrCode ?? '');
}

export function clockTime(iso: string | null | undefined, timezone: string | null | undefined): string {
    if (!iso) return '';
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return '';
    try {
        return formatInTimeZone(at, timezone || 'Asia/Bishkek', 'HH:mm');
    } catch {
        return formatInTimeZone(at, 'Asia/Bishkek', 'HH:mm');
    }
}

/** One master in the form: «Свободен сейчас», «Примерно в 14:40 · перед вами 2 человека», or why not. */
export function optionLine(option: QueueOption, t: Translate, locale: Locale, timezone: string | null | undefined, now: number): string {
    if (!option.available) return refusalText(option.reason, t);
    if (isFreeNow(option, now)) return t('queue.client.option.freeNow');
    const time = clockTime(option.eta_start, timezone);
    const ahead = previewAhead(option);
    if (!time) return plural(t, locale, 'queue.client.ahead', ahead);
    return ahead > 0 ? plural(t, locale, 'queue.client.option.atAhead', ahead, { time }) : fill(t('queue.client.option.at'), { time });
}

/** «Вы встанете в очередь к мастеру X. Ожидаемое время — 14:40. Перед вами 1 человек.» */
export function confirmationLine(option: QueueOption, masterName: string | null, t: Translate, locale: Locale, timezone: string | null | undefined, now: number): string {
    const parts = [masterName ? fill(t('queue.client.confirm.master'), { name: masterName }) : t('queue.client.confirm.any')];
    if (isFreeNow(option, now)) parts.push(t('queue.client.confirm.now'));
    else if (option.eta_start) parts.push(fill(t('queue.client.confirm.time'), { time: clockTime(option.eta_start, timezone) }));
    const ahead = previewAhead(option);
    parts.push(ahead > 0 ? `${plural(t, locale, 'queue.client.ahead', ahead)}.` : t('queue.client.confirm.nobodyAhead'));
    return parts.join(' ');
}

// ---------------------------------------------------------------- join

export type QueueJoinForm = { branch_id: string; staff_id: string | null; service_ids: string[] };
export type QueuePosition = { lat: number; lon: number; accuracy_m: number | null };

/** The body of POST /api/queue/join: the position only when there is one (the route is strict). */
export function joinBody(form: QueueJoinForm, position: QueuePosition | null): Record<string, unknown> {
    const body: Record<string, unknown> = { branch_id: form.branch_id, staff_id: form.staff_id, service_ids: form.service_ids };
    if (position) {
        body.lat = position.lat;
        body.lon = position.lon;
        if (position.accuracy_m !== null) body.accuracy_m = Math.round(position.accuracy_m);
    }
    return body;
}

/** The same form keeps one Idempotency-Key (the position may move between attempts). */
export function joinFormKey(form: QueueJoinForm): string {
    return JSON.stringify([form.branch_id, form.staff_id, [...form.service_ids].sort()]);
}

/** distance_m and radius_m of a 403 walk_in_too_far. */
export function tooFarDetails(payload: unknown): { distance: number; radius: number } | null {
    if (!isRecord(payload)) return null;
    if (payload.error !== 'walk_in_too_far') return null;
    const details = isRecord(payload.details) ? payload.details : null;
    const distance = int(details?.distance_m);
    const radius = int(details?.radius_m);
    return distance !== null && radius !== null ? { distance, radius } : null;
}

// ---------------------------------------------------------------- tickets

export function parseClientEntry(value: unknown): ClientQueueEntry | null {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.status !== 'string') return null;
    const business = isRecord(value.business) ? value.business : null;
    const branch = isRecord(value.branch) ? value.branch : null;
    const staff = isRecord(value.staff) ? value.staff : null;
    return {
        id: value.id,
        status: value.status,
        close_reason: str(value.close_reason),
        booking_id: str(value.booking_id) ?? '',
        staff_id: str(value.staff_id) ?? '',
        start_at: str(value.start_at) ?? '',
        end_at: str(value.end_at) ?? '',
        eta_start: str(value.eta_start),
        position: int(value.position),
        people_ahead: int(value.people_ahead),
        joined_at: str(value.joined_at) ?? '',
        called_at: str(value.called_at),
        serving_at: str(value.serving_at),
        closed_at: str(value.closed_at),
        services: (Array.isArray(value.services) ? value.services : []).filter(isRecord)
            .filter((service) => typeof service.id === 'string') as unknown as ClientQueueService[],
        business: business ? { name: str(business.name) ?? '', slug: str(business.slug), tz: str(business.tz) } : null,
        branch: branch ? { name: str(branch.name) ?? '', address: str(branch.address) } : null,
        staff: staff && typeof staff.id === 'string' ? { id: staff.id, name: str(staff.name) ?? '' } : null,
    };
}

export function parseMyQueue(data: unknown): ClientQueueEntry[] {
    const items = isRecord(data) && Array.isArray(data.items) ? data.items : [];
    return items.map(parseClientEntry).filter((entry): entry is ClientQueueEntry => entry !== null);
}

export function isActiveEntry(entry: ClientQueueEntry): boolean {
    return ACTIVE.includes(entry.status);
}

/** The ticket to show: the one asked for, else the active one, else the latest closed. */
export function pickEntry(items: readonly ClientQueueEntry[], entryId?: string | null): ClientQueueEntry | null {
    if (entryId) {
        const asked = items.find((entry) => entry.id === entryId);
        if (asked) return asked;
    }
    return items.find(isActiveEntry)
        ?? [...items].sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''))[0]
        ?? null;
}

/** «Вы следующий», «Перед вами 2 человека», «Мастер готов — подходите», «У мастера». */
export function ticketHeadline(entry: ClientQueueEntry, t: Translate, locale: Locale): string {
    if (entry.status === 'called') return t('queue.client.ticket.called');
    if (entry.status === 'serving') return t('queue.client.ticket.serving');
    const ahead = entry.people_ahead ?? Math.max(0, (entry.position ?? 1) - 1);
    return ahead > 0 ? plural(t, locale, 'queue.client.ahead', ahead) : t('queue.client.ticket.next');
}

const CLOSE_KEYS: Record<string, string> = {
    client_left: 'queue.client.closed.clientLeft',
    no_show: 'queue.client.closed.noShow',
    removed: 'queue.client.closed.removed',
    shift_closed: 'queue.client.closed.shiftClosed',
    day_ended: 'queue.client.closed.dayEnded',
    stale: 'queue.client.closed.stale',
    booking_cancelled: 'queue.client.closed.bookingCancelled',
    staff_inactive: 'queue.client.closed.staffInactive',
};

/** Why a closed ticket is closed (a finished visit has no close_reason). */
export function closedText(entry: ClientQueueEntry, t: Translate): string {
    if (entry.status === 'done') return t('queue.client.closed.done');
    if (entry.status === 'left') return t('queue.client.closed.clientLeft');
    if (entry.status === 'skipped') return t('queue.client.closed.noShow');
    return t((entry.close_reason && CLOSE_KEYS[entry.close_reason]) || 'queue.client.closed.other');
}

export function ticketTime(entry: ClientQueueEntry): string {
    return clockTime(entry.eta_start ?? entry.start_at, entry.business?.tz);
}

export function serviceName(service: ClientQueueService, locale: Locale): string {
    if (locale === 'ky' && service.name_ky) return service.name_ky;
    if (locale === 'en' && service.name_en) return service.name_en;
    return service.name_ru;
}
