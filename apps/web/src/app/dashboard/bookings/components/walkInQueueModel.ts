import type { QueueBookingByTime, QueueConflictView, QueueEntryPlan, QueueStaffPlan, QueueTicketAction } from '@shared-client/queueBoard';
import { formatInTimeZone } from 'date-fns-tz';

/**
 * The live queue on the screens of the team (GET /api/dashboard/queue, docs/WALK_IN_QUEUE.md §11): the shapes the API answers and
 * how the site shows them. The rules shared with the app are in @shared-client/queueBoard. No fetching here.
 */

export type QueueMode = 'off' | 'staff' | 'clients';
export type QueueEntryStatus = 'waiting' | 'called' | 'serving' | 'done' | 'left' | 'skipped' | 'removed' | 'expired';
export type QueueAction = QueueTicketAction;

export type QueueServiceView = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number };

export type QueueEntry = QueueEntryPlan & {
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

export type QueueStaff = QueueStaffPlan & {
    staff_id: string;
    name: string;
    working_today: boolean;
    shift: 'open' | 'closed' | null;
    /** The bookings by time around the queue: the one that is going on and those after it. */
    bookings: QueueBookingByTime[];
    /** «Не подошёл» within the last hour: they can still be put back. */
    recent: QueueEntry[];
    /** With the master, called, waiting; whoever waits is in the order of joining. */
    entries: QueueEntry[];
};

export type QueueSettings = {
    mode: QueueMode;
    max_waiting: number;
    max_wait_min: number;
    call_timeout_min: number;
    join_radius_m: number | null;
    requires_shift: boolean;
    /** False while «Финансы» are off: nobody opens a shift then. */
    shifts?: boolean;
};

export type QueueBoard = { queue_day: string; settings: QueueSettings; staff: QueueStaff[] };

export type QueueCommandAnswer = { entry: QueueEntry; changed: boolean; moved: boolean; conflict: QueueConflictView | null; over_hours?: boolean; finished?: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const rows = <T>(value: T[] | undefined): T[] => Array.isArray(value) ? value : [];

/** The board from an API answer, or null when the shape is not the queue board. */
export function parseQueueBoard(value: unknown): QueueBoard | null {
    if (!isRecord(value) || !isRecord(value.settings) || !Array.isArray(value.staff)) return null;
    const mode = value.settings.mode;
    return {
        queue_day: typeof value.queue_day === 'string' ? value.queue_day : '',
        settings: { ...(value.settings as QueueSettings), mode: mode === 'staff' || mode === 'clients' ? mode : 'off' },
        staff: (value.staff as QueueStaff[]).map((staff) => ({ ...staff, entries: rows(staff.entries), recent: rows(staff.recent), bookings: rows(staff.bookings) })),
    };
}

/** The master's current visit (called or serving) and the waiting tickets, both in the order of the server. */
export function splitEntries(entries: QueueEntry[]): { current: QueueEntry[]; waiting: QueueEntry[] } {
    return {
        current: entries.filter((entry) => entry.status === 'called' || entry.status === 'serving'),
        waiting: entries.filter((entry) => entry.status === 'waiting'),
    };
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
