import { formatInTimeZone } from 'date-fns-tz';

/**
 * The reception screen of the live queue (GET /api/dashboard/queue, docs/WALK_IN_QUEUE.md §11): the shapes
 * the API answers and the pure rules the panel shows. No fetching here.
 */

export type QueueMode = 'off' | 'staff' | 'clients';
export type QueueEntryStatus = 'waiting' | 'called' | 'serving' | 'done' | 'left' | 'skipped' | 'removed' | 'expired';
export type QueueAction = 'call' | 'start' | 'done' | 'skip' | 'remove';

export type QueueServiceView = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number };

export type QueueEntry = {
    id: string;
    status: QueueEntryStatus;
    booking_id: string;
    staff_id: string;
    start_at: string;
    end_at: string;
    eta_start: string | null;
    position: number | null;
    joined_at: string;
    called_at: string | null;
    serving_at: string | null;
    services: QueueServiceView[];
    origin?: string;
    client_id?: string | null;
    client_name?: string | null;
    client_phone?: string | null;
    /** Instead of client_phone for an administrator. */
    client_phone_masked?: string | null;
};

export type QueueStaff = {
    staff_id: string;
    name: string;
    working_today: boolean;
    shift: 'open' | 'closed' | null;
    entries: QueueEntry[];
};

export type QueueSettings = {
    mode: QueueMode;
    max_waiting: number;
    max_wait_min: number;
    call_timeout_min: number;
    join_radius_m: number | null;
    requires_shift: boolean;
};

export type QueueBoard = { queue_day: string; settings: QueueSettings; staff: QueueStaff[] };

export type QueueConflict = { booking_id: string; start_at: string; end_at: string; walk_in?: boolean; client_name?: string | null };

export type QueueCommandAnswer = { entry: QueueEntry; changed: boolean; moved: boolean; conflict: QueueConflict | null; released?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** The board from an API answer, or null when the shape is not the queue board. */
export function parseQueueBoard(value: unknown): QueueBoard | null {
    if (!isRecord(value) || !isRecord(value.settings) || !Array.isArray(value.staff)) return null;
    const mode = value.settings.mode;
    return {
        queue_day: typeof value.queue_day === 'string' ? value.queue_day : '',
        settings: { ...(value.settings as QueueSettings), mode: mode === 'staff' || mode === 'clients' ? mode : 'off' },
        staff: (value.staff as QueueStaff[]).map((staff) => ({ ...staff, entries: Array.isArray(staff.entries) ? staff.entries : [] })),
    };
}

/** The master's current visit (called or serving) and the waiting tickets in queue order. */
export function splitEntries(entries: QueueEntry[]): { current: QueueEntry[]; waiting: QueueEntry[] } {
    const current = entries.filter((entry) => entry.status === 'called' || entry.status === 'serving');
    const waiting = entries
        .filter((entry) => entry.status === 'waiting')
        .sort((a, b) => a.start_at.localeCompare(b.start_at) || a.joined_at.localeCompare(b.joined_at) || a.id.localeCompare(b.id));
    return { current, waiting };
}

/** The actions of a ticket at the reception (the master has the same, without «Убрать»). */
export function entryActions(status: QueueEntryStatus, canRemove = true): QueueAction[] {
    const actions: QueueAction[] = status === 'waiting' ? ['call', 'start']
        : status === 'called' ? ['start', 'skip']
            : status === 'serving' ? ['done'] : [];
    return canRemove && (status === 'waiting' || status === 'called' || status === 'serving') ? [...actions, 'remove'] : actions;
}

/** Whole minutes since an instant (never negative). */
export function minutesSince(iso: string | null | undefined, now: number): number {
    if (!iso) return 0;
    const at = Date.parse(iso);
    return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / 60_000)) : 0;
}

/** After the call timeout the master is asked «Не подошёл?» (4.6); never skipped automatically. */
export function callTimedOut(entry: QueueEntry, timeoutMin: number, now: number): boolean {
    return entry.status === 'called' && Boolean(entry.called_at) && minutesSince(entry.called_at, now) >= timeoutMin;
}

export function clockTime(iso: string | null | undefined, timezone: string): string {
    if (!iso) return '';
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? '' : formatInTimeZone(at, timezone, 'HH:mm');
}

export function serviceName(service: QueueServiceView, locale: string): string {
    if (locale === 'ky' && service.name_ky) return service.name_ky;
    if (locale === 'en' && service.name_en) return service.name_en;
    return service.name_ru;
}

/** Whether the queue section is shown: the mode is on, or tickets of today are still being served. */
export function boardHasTickets(board: QueueBoard): boolean {
    return board.staff.some((staff) => staff.entries.length > 0);
}
