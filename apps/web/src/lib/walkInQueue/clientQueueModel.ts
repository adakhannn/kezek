import { queueToldBy, shownDelay, type QueueToldBy } from '@shared-client/queueBoard';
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
    /** Bookings by time that come before this place. */
    booked_ahead: number;
    /** How far the master is behind; the expected time already counts it in. */
    delay_min: number;
    /** The first time that can still be booked today for the same visit: with this master, or the earliest of all («Любой мастер»). */
    online_start: string | null;
    /** Only at the tablet of the reception: false for a master who may be chosen before the shift is open. */
    shift_open?: boolean;
};
export type QueueOwnBooking = { start_at: string; staff_name: string | null };
export type QueuePreview = QueueOption & {
    options: QueueOption[];
    /** The client's own booking here later today: a place in the queue does not replace it. */
    own_booking: QueueOwnBooking | null;
};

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
    booked_ahead: number;
    delay_min: number;
    /** False: the master will hardly get to this person today. */
    fits_today: boolean;
    /** Nobody is with the master and no booking goes on. */
    master_free: boolean;
    /** How «подходите» reaches this person; null when the server does not say. */
    told_by: QueueToldBy | null;
    joined_at: string;
    called_at: string | null;
    serving_at: string | null;
    closed_at: string | null;
    /** The client has said «Я у мастера» about this closed place, and until when it can be said. */
    here_at: string | null;
    here_until: string | null;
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
        booked_ahead: int(value.booked_ahead) ?? 0,
        delay_min: int(value.delay_min) ?? 0,
        online_start: str(value.online_start),
        ...(typeof value.shift_open === 'boolean' ? { shift_open: value.shift_open } : {}),
    };
}

export function parseQueuePreview(data: unknown): QueuePreview | null {
    const top = parseOption(data);
    if (!top || !isRecord(data)) return null;
    const own = isRecord(data.own_booking) ? str(data.own_booking.start_at) : null;
    return {
        ...top,
        own_booking: own && isRecord(data.own_booking) ? { start_at: own, staff_name: str(data.own_booking.staff_name) } : null,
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

/** Within a minute of now, and nobody sits longer than planned: whoever does is still in the chair. */
export function isFreeNow(option: QueueOption, now: number): boolean {
    if (!option.available || previewAhead(option) > 0 || option.delay_min > 0) return false;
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
    shift_closed: 'queue.client.reason.shiftClosed',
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

/** Nothing comes of today: an ordinary booking is the way out. */
export function suggestsBooking(reason: string | null | undefined): boolean {
    return ['full', 'no_time_today', 'wait_too_long', 'shift_closed'].includes(reason ?? '');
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

/** One master in the form: «Свободен сейчас», «Примерно в 14:40 · перед вами 2 человека · по записи: 1», or why not. */
export function optionLine(option: QueueOption, t: Translate, locale: Locale, timezone: string | null | undefined, now: number): string {
    if (option.available && option.shift_open === false) {
        const closed = t('queue.client.option.shiftNotOpen');
        return isFreeNow(option, now) ? closed.charAt(0).toUpperCase() + closed.slice(1) : `${optionLine({ ...option, shift_open: undefined }, t, locale, timezone, now)} · ${closed}`;
    }
    if (!option.available) return refusalText(option.reason, t);
    if (isFreeNow(option, now)) return t('queue.client.option.freeNow');
    const time = clockTime(option.eta_start, timezone);
    const ahead = previewAhead(option);
    const people = !time ? plural(t, locale, 'queue.client.ahead', ahead)
        : ahead > 0 ? plural(t, locale, 'queue.client.option.atAhead', ahead, { time }) : fill(t('queue.client.option.at'), { time });
    return option.booked_ahead > 0 ? `${people} · ${fill(t('queue.client.option.booked'), { count: option.booked_ahead })}` : people;
}

/** «До вас ещё 2 записи на время», or null: the queue goes around bookings, so the wait is longer than the people in it. */
export function bookedAheadText(entry: { booked_ahead: number }, t: Translate, locale: Locale): string | null {
    return entry.booked_ahead > 0 ? plural(t, locale, 'queue.client.booked', entry.booked_ahead) : null;
}

/** «Мастер задерживается на 15 мин, это уже учтено», from five minutes. */
export function delayText(entry: { delay_min: number }, t: Translate): string | null {
    const min = shownDelay(entry.delay_min);
    return min ? fill(t('queue.client.delay'), { min }) : null;
}

/** «Сегодня в 17:00 у вас запись к мастеру X. Место в очереди её не отменяет.» */
export function ownBookingText(booking: QueueOwnBooking, t: Translate, timezone: string | null | undefined): string {
    const time = clockTime(booking.start_at, timezone);
    return booking.staff_name ? fill(t('queue.client.ownBooking'), { time, staff: booking.staff_name }) : fill(t('queue.client.ownBookingAnyone'), { time });
}

/**
 * «Вы встанете в очередь к мастеру X. Ожидаемое время — 14:40. Перед вами 1 человек. До вас ещё 1 запись на время.»
 * A wait always has its reason: people ahead, bookings ahead, or the master who is not free yet.
 */
export function confirmationLine(option: QueueOption, masterName: string | null, t: Translate, locale: Locale, timezone: string | null | undefined, now: number): string {
    const parts = [masterName ? fill(t('queue.client.confirm.master'), { name: masterName }) : t('queue.client.confirm.any')];
    const free = isFreeNow(option, now);
    if (free) parts.push(t('queue.client.confirm.now'));
    else if (option.eta_start) parts.push(fill(t('queue.client.confirm.time'), { time: clockTime(option.eta_start, timezone) }));
    const ahead = previewAhead(option);
    const booked = bookedAheadText(option, t, locale);
    parts.push(ahead > 0 ? `${plural(t, locale, 'queue.client.ahead', ahead)}.` : t(free || booked ? 'queue.client.confirm.nobodyAhead' : 'queue.client.confirm.masterBusy'));
    if (booked) parts.push(`${booked}.`);
    return parts.join(' ');
}

// ---------------------------------------------------------------- join

export type QueueJoinForm = { branch_id: string; staff_id: string | null; service_ids: string[] };
export type QueuePosition = { lat: number; lon: number; accuracy_m: number | null };

/** The body of POST /api/queue/join: the position and the number of a client without one only when they are there (the route is strict). */
export function joinBody(form: QueueJoinForm, position: QueuePosition | null, phone?: string): Record<string, unknown> {
    const body: Record<string, unknown> = { branch_id: form.branch_id, staff_id: form.staff_id, service_ids: form.service_ids };
    if (phone) body.client_phone = phone;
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
        booked_ahead: int(value.booked_ahead) ?? 0,
        delay_min: int(value.delay_min) ?? 0,
        fits_today: value.fits_today !== false,
        master_free: value.master_free === true,
        told_by: queueToldBy(value.told_by),
        joined_at: str(value.joined_at) ?? '',
        called_at: str(value.called_at),
        serving_at: str(value.serving_at),
        closed_at: str(value.closed_at),
        here_at: str(value.here_at),
        here_until: str(value.here_until),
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

/** «Вы следующий», «Вы первый в очереди» (a booking by time comes before), «Перед вами 2 человека», «Мастер готов — подходите», «У мастера». */
export function ticketHeadline(entry: Pick<ClientQueueEntry, 'status' | 'people_ahead' | 'booked_ahead'> & { position?: number | null }, t: Translate, locale: Locale): string {
    if (entry.status === 'called') return t('queue.client.ticket.called');
    if (entry.status === 'serving') return t('queue.client.ticket.serving');
    const ahead = entry.people_ahead ?? Math.max(0, (entry.position ?? 1) - 1);
    if (ahead > 0) return plural(t, locale, 'queue.client.ahead', ahead);
    return t(entry.booked_ahead > 0 ? 'queue.client.ticket.first' : 'queue.client.ticket.next');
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

