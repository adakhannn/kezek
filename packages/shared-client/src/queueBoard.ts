/**
 * The live queue and the bookings by time of one master (docs/WALK_IN_QUEUE.md «Очередь и запись вместе»): the rules both the site and
 * the app show. A server of before the change does not send the optional fields; without them there is nothing to add to the screen.
 */

/** A booking by time of the master today: the one that is going on, and those after it. */
export type QueueBookingByTime = { id: string; start_at: string; end_at: string; status: string; client_name?: string | null };

/** The same client by time later today; an administrator is not given its id (it may be of another branch). */
export type QueueLaterBooking = { id?: string; start_at: string; staff_name?: string | null };

/** How «подходите» reaches the client: a notification of the app, a message in Telegram, or nothing does (private.walk_in_told_by). */
export type QueueToldBy = 'app' | 'telegram' | 'none';

/** Null: the server does not say (it is older than the field, or the ticket waits for nothing). */
export function queueToldBy(value: unknown): QueueToldBy | null {
    return value === 'app' || value === 'telegram' || value === 'none' ? value : null;
}

/** What the plan of the day adds to a ticket. */
export type QueueEntryPlan = {
    /** False: no message reaches this client, somebody has to call them aloud or by phone. */
    gets_messages?: boolean | null;
    /** False: the visit no longer fits before the end of the working day. */
    fits_today?: boolean;
    /** Bookings by time that come before this ticket. */
    booked_ahead?: number | null;
    /** By how many minutes the master runs late. */
    delay_min?: number | null;
    /** Until when «Вернуть в очередь» works after «Не подошёл». */
    return_until?: string | null;
    /** The client has answered «Не подошёл» with «Я у мастера». */
    here_at?: string | null;
    later_booking?: QueueLaterBooking | null;
};

/** What the plan of the day adds to a master. */
export type QueueStaffPlan = {
    /** «Принимает живую очередь» in the master's card. */
    accepts?: boolean;
    delay_min?: number | null;
    day_end?: string | null;
    bookings?: QueueBookingByTime[];
};

/** The booking by time a visit from the queue goes on over. */
export type QueueConflictView = {
    booking_id: string; start_at: string; end_at: string; client_name?: string | null;
    /** «paid»: its client has come already and waits for the master, there is nothing to ask. */
    status?: string;
    /** The other visit is from the queue too: «Не пришёл» would be wrong for it. */
    walk_in?: boolean;
    kind?: string;
};

/**
 * Who is still ahead of a master today (public.staff_day_ahead): people in the queue, and bookings by time with the nearest one.
 * `unknown`: it could not be read, and the screen says so. Nobody ahead is an answer, no answer is not.
 */
export type StaffDayAhead = {
    waiting: number; booked: number; nextAt: string | null; unknown?: true;
    /** Somebody is in the chair: without «Готово» the visit stays out of the shift that closes. */
    serving?: true;
};

export const NOTHING_AHEAD: StaffDayAhead = { waiting: 0, booked: 0, nextAt: null };
export const AHEAD_UNKNOWN: StaffDayAhead = { ...NOTHING_AHEAD, unknown: true };

/** Asked when «Закрыть смену» is pressed: the person waits for the answer, so not for long. */
export const DAY_AHEAD_TIMEOUT_MS = 6_000;

export function parseStaffDayAhead(value: unknown): StaffDayAhead {
    if (typeof value !== 'object' || value === null) return AHEAD_UNKNOWN;
    const { waiting, booked_ahead: booked, next_booking_at: nextAt, serving: chair } = value as Record<string, unknown>;
    if (typeof waiting !== 'number' || typeof booked !== 'number') return AHEAD_UNKNOWN;
    const serving = typeof chair === 'number' && chair > 0 ? { serving: true as const } : {};
    if (booked <= 0) return { waiting, booked: 0, nextAt: null, ...serving };
    return typeof nextAt === 'string' && !Number.isNaN(Date.parse(nextAt)) ? { waiting, booked, nextAt, ...serving } : AHEAD_UNKNOWN;
}

export type QueueTicketAction = 'call' | 'start' | 'done' | 'skip' | 'remove' | 'return';

/** A shorter delay is not worth a word. */
export const QUEUE_DELAY_FROM_MIN = 5;

export function shownDelay(minutes: number | null | undefined): number | null {
    return typeof minutes === 'number' && minutes >= QUEUE_DELAY_FROM_MIN ? Math.floor(minutes) : null;
}

/** Who «Позвать следующего» calls: whoever no longer fits today comes after those who do (as walk_in_call_next). */
export function nextInQueue<T extends { status: string; fits_today?: boolean }>(entries: readonly T[]): T | null {
    const waiting = entries.filter(({ status }) => status === 'waiting');
    return waiting.find((entry) => entry.fits_today !== false) ?? waiting[0] ?? null;
}

/**
 * The one big button of a master. Somebody is with the master: «Готово, следующий» ends that visit (`finishId`) and calls. Nobody is:
 * «Позвать следующего». Somebody was called and is on the way, or nobody waits: no button, the ticket has its own.
 */
export function mainQueueAction<T extends { id: string; status: string; fits_today?: boolean }>(entries: readonly T[]): { finishId: string | null; next: T } | null {
    if (entries.some(({ status }) => status === 'called')) return null;
    const next = nextInQueue(entries);
    return next ? { finishId: entries.find(({ status }) => status === 'serving')?.id ?? null, next } : null;
}

/**
 * What that button really did. A screen that is behind calls nobody: somebody else was faster, or it is a second tap. And when the one
 * who was next has left in the meantime, «Готово, следующий» only ends the visit.
 */
export function callNextOutcome(answer: { changed: boolean; entry: { status: string } | null }, finishing: boolean): 'called' | 'finishedAndCalled' | 'finished' | 'behind' {
    if (!answer.changed || !answer.entry) return 'behind';
    if (answer.entry.status !== 'called') return 'finished';
    return finishing ? 'finishedAndCalled' : 'called';
}

/** The buttons of a ticket (walk_in_command). A master has no «Убрать»: whoever left before being called is «Не подошёл» there. */
export function queueTicketActions(status: string, canRemove: boolean): QueueTicketAction[] {
    if (status === 'waiting') return ['call', 'start', canRemove ? 'remove' : 'skip'];
    if (status === 'called') return canRemove ? ['start', 'done', 'skip', 'remove'] : ['start', 'done', 'skip'];
    if (status === 'serving') return canRemove ? ['done', 'remove'] : ['done'];
    return [];
}

export function canReturnToQueue(entry: Pick<QueueEntryPlan, 'return_until'>, now: number): boolean {
    return Boolean(entry.return_until) && Date.parse(String(entry.return_until)) > now;
}

/** The booking by time that is going on, and the first one after it. */
export function bookingsAround<T extends { start_at: string; end_at: string }>(bookings: readonly T[] | undefined, now: number): { current: T | null; next: T | null } {
    const all = bookings ?? [];
    return {
        current: all.find(({ start_at, end_at }) => Date.parse(start_at) <= now && Date.parse(end_at) > now) ?? null,
        next: all.find(({ start_at }) => Date.parse(start_at) > now) ?? null,
    };
}

/** `queue`: another visit of the queue; `current`: somebody booked for this very time, did they come?; `upcoming`: a booking the visit runs into. */
export function queueConflictKind(conflict: QueueConflictView, now: number): 'queue' | 'current' | 'upcoming' {
    if (conflict.walk_in) return 'queue';
    if (conflict.kind === 'current' || conflict.kind === 'upcoming') return conflict.kind;
    return Date.parse(conflict.start_at) <= now ? 'current' : 'upcoming';
}
