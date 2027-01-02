import { queueToldBy, shownDelay, type QueueToldBy } from '@shared-client/queueBoard';

import { translatePlural, type MobileI18nKey, type Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { acknowledgeBookingRequest, getBookingRequestKey } from '../../lib/bookingRequest';
import { getApiErrorCode } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { formatTime } from '../../utils/format';
import type { QueueService } from './queueApi';

/*
 * The client's side of the live queue («Записаться следующим», docs/WALK_IN_QUEUE.md §5, §11; contracts in
 * docs/api/CLIENT_AND_AUTH_FLOWS.md «Живая очередь»). The salon page asks availability (public), the join
 * screen preview and join, the ticket screen my and leave (Bearer). Every answer is { ok, data | error }; the
 * refusals come with a `message` in the app language (X-Kezek-Locale).
 */

export type QueueAvailabilityBranch = { branch_id: string; open_staff: number; needs_location: boolean };
export type QueueAvailability = { enabled: boolean; requires_shift: boolean; branches: QueueAvailabilityBranch[] };

/** Why the client cannot queue (preview `reason`); `no_staff_available` is «any master» with nobody to take. */
export type QueueRefusal =
    | 'disabled' | 'already_queued' | 'blocked' | 'daily_limit' | 'staff_unavailable' | 'not_working_today'
    | 'shift_not_open' | 'shift_closed' | 'service_not_performed' | 'full' | 'no_time_today' | 'wait_too_long' | 'no_staff_available';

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
};

export type QueueOwnBooking = { start_at: string; staff_name: string | null };
export type QueuePreview = QueueOption & {
    options: QueueOption[];
    /** The client's own booking here later today: a place in the queue does not replace it. */
    own_booking: QueueOwnBooking | null;
};

export type ClientQueueEntry = {
    id: string;
    status: string;
    close_reason: string | null;
    booking_id: string;
    staff_id: string;
    queue_day?: string | null;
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
    called_at?: string | null;
    serving_at?: string | null;
    closed_at?: string | null;
    /** The client has said «Я у мастера» about this closed place, and until when it can be said. */
    here_at: string | null;
    here_until: string | null;
    services: QueueService[];
    business: { name: string; slug: string | null; tz: string | null } | null;
    branch: { name: string; address: string | null } | null;
    staff: { id: string; name: string } | null;
};

export const CLIENT_ACTIVE_STATUSES = ['waiting', 'called', 'serving'] as const;
export const MAX_QUEUE_SERVICES = 5;

type Envelope = { ok?: boolean; data?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

function int(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function unwrap(response: Envelope): unknown {
    if (response?.ok !== true || response.data === undefined) throw new Error('Unexpected queue answer');
    return response.data;
}

export const MY_QUEUE_ROOT = 'my-queue';
export const myQueueKey = (userId: string | null | undefined) => [MY_QUEUE_ROOT, userId ?? null] as const;
export const queueAvailabilityKey = (bizId: string) => ['queue-availability', bizId] as const;

// ---------------------------------------------------------------- availability

export function parseQueueAvailability(data: unknown): QueueAvailability {
    if (!isRecord(data) || data.enabled !== true) return { enabled: false, requires_shift: false, branches: [] };
    return {
        enabled: true,
        requires_shift: data.requires_shift !== false,
        branches: (Array.isArray(data.branches) ? data.branches : []).filter(isRecord)
            .filter((row) => typeof row.branch_id === 'string')
            .map((row) => ({
                branch_id: row.branch_id as string,
                open_staff: int(row.open_staff) ?? 0,
                needs_location: row.needs_location === true,
            })),
    };
}

/** False only when the salon's own row says that clients do not join by themselves; a row that could not be read leaves it to the server. */
async function clientsMayQueue(bizId: string): Promise<boolean> {
    try {
        const { data, error } = await supabase.from('businesses').select('walk_in_queue_mode').eq('id', bizId).maybeSingle();
        return Boolean(error) || !data || (data as { walk_in_queue_mode?: string | null }).walk_in_queue_mode === 'clients';
    } catch {
        return true;
    }
}

/** GET /api/queue/availability?biz_id= (public), asked only about a salon whose clients queue by themselves: most do not. */
export async function fetchQueueAvailability(bizId: string): Promise<QueueAvailability> {
    if (!await clientsMayQueue(bizId)) return { enabled: false, requires_shift: false, branches: [] };
    const response = await apiRequest<Envelope>(`/api/queue/availability?biz_id=${encodeURIComponent(bizId)}`);
    return parseQueueAvailability(unwrap(response));
}

/**
 * The branches where «Встать в очередь» is offered: the salon lets clients queue and the branch has a master
 * on shift (or the salon does not need a shift). `branchId` narrows it to the chosen branch.
 */
export function queueBranches(availability: QueueAvailability | null | undefined, branchId?: string | null): QueueAvailabilityBranch[] {
    if (!availability?.enabled) return [];
    return availability.branches.filter((branch) => (!branchId || branch.branch_id === branchId)
        && (!availability.requires_shift || branch.open_staff > 0));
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
    };
}

export function parseQueuePreview(data: unknown): QueuePreview {
    const top = parseOption(data);
    if (!top || !isRecord(data)) throw new Error('Unexpected queue answer');
    const own = isRecord(data.own_booking) ? data.own_booking : null;
    const ownStart = str(own?.start_at);
    return {
        ...top,
        own_booking: ownStart ? { start_at: ownStart, staff_name: str(own?.staff_name) } : null,
        options: (Array.isArray(data.options) ? data.options : []).map(parseOption)
            .filter((option): option is QueueOption => option !== null && option.staff_id !== null),
    };
}

/** The query of GET /api/queue/preview: one master or any=1, and every service as a repeated service_id. */
export function previewQuery(branchId: string, staffId: string | null, serviceIds: readonly string[]): string {
    const params = [`branch_id=${encodeURIComponent(branchId)}`, staffId ? `staff_id=${encodeURIComponent(staffId)}` : 'any=1'];
    for (const id of serviceIds) params.push(`service_id=${encodeURIComponent(id)}`);
    return `/api/queue/preview?${params.join('&')}`;
}

export async function fetchQueuePreview(branchId: string, staffId: string | null, serviceIds: readonly string[]): Promise<QueuePreview> {
    const response = await apiRequest<Envelope>(previewQuery(branchId, staffId, serviceIds));
    return parseQueuePreview(unwrap(response));
}

/** Within a minute of now: the master is free («Свободен сейчас»). */
const FREE_NOW_MS = 60_000;

/** People ahead of the client in a preview (its position is the client's place). */
export function previewAhead(option: QueueOption): number {
    return Math.max(0, (option.position ?? 1) - 1);
}

/** Within a minute of now, and nobody sits longer than planned: whoever does is still in the chair. */
export function isFreeNow(option: QueueOption, now: Date): boolean {
    if (!option.available || previewAhead(option) > 0 || option.delay_min > 0) return false;
    if (!option.eta_start) return true;
    return new Date(option.eta_start).getTime() - now.getTime() <= FREE_NOW_MS;
}

const REFUSAL_KEYS: Record<QueueRefusal, MobileI18nKey> = {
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

/** A refusal reason in human words; an unknown reason of a newer server reads as «нельзя сейчас». */
export function refusalText(reason: string | null | undefined, t: Translate): string {
    const key = reason && reason in REFUSAL_KEYS ? REFUSAL_KEYS[reason as QueueRefusal] : 'queue.client.reason.unknown';
    return t(key);
}

/** The refusals where an ordinary booking is the way out: nothing comes of today. */
export function suggestsBooking(reason: string | null | undefined): boolean {
    return ['full', 'no_time_today', 'wait_too_long', 'shift_closed'].includes(reason ?? '');
}

/** The refusals only the salon can lift: the client asks the administrator. */
export function needsAdministrator(reasonOrCode: string | null | undefined): boolean {
    return reasonOrCode === 'blocked' || reasonOrCode === 'walk_in_blocked' || reasonOrCode === 'walk_in_too_far'
        || reasonOrCode === 'location_required' || reasonOrCode === 'location_imprecise';
}

/** The line of one master in the join screen: «Свободен сейчас», «Примерно в 14:40 · перед вами 2 человека · по записи: 1», or why not. */
export function optionLine(option: QueueOption, t: Translate, timezone: string | null | undefined, now: Date): string {
    if (!option.available) return refusalText(option.reason, t);
    if (isFreeNow(option, now)) return t('queue.client.option.freeNow');
    const time = option.eta_start ? formatTime(option.eta_start, timezone) : null;
    const ahead = previewAhead(option);
    const people = !time ? translatePlural(t, 'queue.client.ahead', ahead)
        : ahead > 0 ? translatePlural(t, 'queue.client.option.atAhead', ahead, { time }) : t('queue.client.option.at', { time });
    return option.booked_ahead > 0 ? `${people} · ${t('queue.client.option.booked', { count: String(option.booked_ahead) })}` : people;
}

/** «До вас ещё 2 записи на время», or null: the queue goes around bookings, so the wait is longer than the people in it. */
export function bookedAheadText(entry: { booked_ahead: number }, t: Translate): string | null {
    return entry.booked_ahead > 0 ? translatePlural(t, 'queue.client.booked', entry.booked_ahead) : null;
}

/** «Мастер задерживается на 15 мин, это уже учтено», from five minutes. */
export function delayText(entry: { delay_min: number }, t: Translate): string | null {
    const min = shownDelay(entry.delay_min);
    return min ? t('queue.client.delay', { min: String(min) }) : null;
}

/** «Сегодня в 17:00 у вас запись к мастеру X. Место в очереди её не отменяет.» */
export function ownBookingText(booking: QueueOwnBooking, t: Translate, timezone: string | null | undefined): string {
    const time = formatTime(booking.start_at, timezone);
    return booking.staff_name ? t('queue.client.ownBooking', { time, staff: booking.staff_name }) : t('queue.client.ownBookingAnyone', { time });
}

/** «Вы встанете в очередь к мастеру X. Ожидаемое время — 14:40. Перед вами 1 человек. До вас ещё 1 запись на время.» */
export function confirmationLine(option: QueueOption, masterName: string | null, t: Translate, timezone: string | null | undefined, now: Date): string {
    const parts = [masterName ? t('queue.client.confirm.master', { name: masterName }) : t('queue.client.confirm.any')];
    const free = isFreeNow(option, now);
    if (free) parts.push(t('queue.client.confirm.now'));
    else if (option.eta_start) parts.push(t('queue.client.confirm.time', { time: formatTime(option.eta_start, timezone) }));
    const ahead = previewAhead(option);
    const booked = bookedAheadText(option, t);
    // A wait always has its reason: people ahead, bookings ahead, or the master who is not free yet.
    parts.push(ahead > 0 ? `${translatePlural(t, 'queue.client.ahead', ahead)}.` : t(free || booked ? 'queue.client.confirm.nobodyAhead' : 'queue.client.confirm.masterBusy'));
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

/** The Idempotency-Key identity: the same form (not the position, which moves between attempts) keeps one key. */
function joinIdentity(form: QueueJoinForm) {
    return { kind: 'walk_in_join', branch_id: form.branch_id, staff_id: form.staff_id, service_ids: [...form.service_ids].sort() };
}

/**
 * «Встать в очередь». The Idempotency-Key (UUID v4) is kept per account and form until the server answers with
 * the ticket, so a retry after a lost answer gets the same ticket (`replayed`) instead of a second one.
 */
export async function joinQueue(form: QueueJoinForm, position: QueuePosition | null, phone?: string): Promise<ClientQueueEntry> {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) throw new Error('Not signed in');
    const identity = joinIdentity(form);
    const requestId = await getBookingRequestKey(userId, identity);
    const response = await apiRequest<Envelope>('/api/queue/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify(joinBody(form, position, phone)),
    });
    const data = unwrap(response);
    const entry = isRecord(data) ? parseClientEntry(data.entry) : null;
    if (!entry) throw new Error('Unexpected queue answer');
    try { await acknowledgeBookingRequest(userId, identity, requestId); } catch { /* A kept key replays the same ticket. */ }
    return entry;
}

/** distance_m and radius_m of a 403 walk_in_too_far (rounded to 50 m by the server). */
export function tooFarDetails(error: unknown): { distance: number; radius: number } | null {
    if (getApiErrorCode(error) !== 'walk_in_too_far') return null;
    const details = (error as { details?: { details?: { distance_m?: unknown; radius_m?: unknown } } }).details?.details;
    const distance = int(details?.distance_m);
    const radius = int(details?.radius_m);
    return distance !== null && radius !== null ? { distance, radius } : null;
}

// ---------------------------------------------------------------- my tickets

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
        queue_day: str(value.queue_day),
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
            .filter((service) => typeof service.id === 'string') as unknown as QueueService[],
        business: business ? { name: str(business.name) ?? '', slug: str(business.slug), tz: str(business.tz) } : null,
        branch: branch ? { name: str(branch.name) ?? '', address: str(branch.address) } : null,
        staff: staff && typeof staff.id === 'string' ? { id: staff.id, name: str(staff.name) ?? '' } : null,
    };
}

/** GET /api/queue/my: the active tickets and those closed in the last hour. */
export async function fetchMyQueue(): Promise<ClientQueueEntry[]> {
    const response = await apiRequest<Envelope>('/api/queue/my');
    const data = unwrap(response);
    const items = isRecord(data) && Array.isArray(data.items) ? data.items : [];
    return items.map(parseClientEntry).filter((entry): entry is ClientQueueEntry => entry !== null);
}

export function isActiveEntry(entry: ClientQueueEntry): boolean {
    return (CLIENT_ACTIVE_STATUSES as readonly string[]).includes(entry.status);
}

/** The ticket the screen shows: the one asked for (a push), else the active one, else the latest closed. */
export function pickEntry(items: readonly ClientQueueEntry[] | undefined, entryId?: string | null): ClientQueueEntry | null {
    if (!items || items.length === 0) return null;
    if (entryId) {
        const asked = items.find((entry) => entry.id === entryId);
        if (asked) return asked;
    }
    return items.find(isActiveEntry)
        ?? [...items].sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''))[0]
        ?? null;
}

/** POST /api/queue/[id]/leave. */
export async function leaveQueue(entryId: string): Promise<void> {
    const response = await apiRequest<Envelope>(`/api/queue/${encodeURIComponent(entryId)}/leave`, { method: 'POST' });
    unwrap(response);
}

/** «Я у мастера» against «не подошёл» or a removal: the master and the owner are told, the queue itself does not change. */
export async function sayHere(entryId: string): Promise<void> {
    const response = await apiRequest<Envelope>(`/api/queue/${encodeURIComponent(entryId)}/here`, { method: 'POST' });
    unwrap(response);
}

/** «Вы следующий», «Вы первый в очереди» (a booking by time comes before), «Перед вами 2 человека», «Мастер готов — подходите», «У мастера». */
export function ticketHeadline(entry: ClientQueueEntry, t: Translate): string {
    if (entry.status === 'called') return t('queue.client.ticket.called');
    if (entry.status === 'serving') return t('queue.client.ticket.serving');
    const ahead = entry.people_ahead ?? Math.max(0, (entry.position ?? 1) - 1);
    if (ahead > 0) return translatePlural(t, 'queue.client.ahead', ahead);
    return t(entry.booked_ahead > 0 ? 'queue.client.ticket.first' : 'queue.client.ticket.next');
}

const CLOSE_KEYS: Record<string, MobileI18nKey> = {
    client_left: 'queue.client.closed.clientLeft',
    no_show: 'queue.client.closed.noShow',
    removed: 'queue.client.closed.removed',
    shift_closed: 'queue.client.closed.shiftClosed',
    day_ended: 'queue.client.closed.dayEnded',
    stale: 'queue.client.closed.stale',
    booking_cancelled: 'queue.client.closed.bookingCancelled',
    staff_inactive: 'queue.client.closed.staffInactive',
};

/** Why a closed ticket is closed, from close_reason (a finished visit has none). */
export function closedText(entry: ClientQueueEntry, t: Translate): string {
    if (entry.status === 'done') return t('queue.client.closed.done');
    if (entry.status === 'left') return t('queue.client.closed.clientLeft');
    if (entry.status === 'skipped') return t('queue.client.closed.noShow');
    const key = entry.close_reason ? CLOSE_KEYS[entry.close_reason] : undefined;
    return t(key ?? 'queue.client.closed.other');
}

/** The expected time of a ticket in the salon's time zone. */
export function ticketTime(entry: ClientQueueEntry): string | null {
    const at = entry.eta_start ?? entry.start_at;
    return at ? formatTime(at, entry.business?.tz ?? null) : null;
}

/** «Ожидаемое время — 14:40» for whoever still waits and will be taken today; the called and the served need no time. */
export function ticketEta(entry: ClientQueueEntry, t: Translate): string | null {
    const time = entry.status === 'waiting' && entry.fits_today ? ticketTime(entry) : null;
    return time ? t('queue.client.ticket.eta', { time }) : null;
}
