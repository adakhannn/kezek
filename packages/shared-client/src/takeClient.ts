/**
 * «Принять клиента» (docs/WALK_IN_QUEUE.md §17): somebody has walked in and the master begins at once. What the server asks before it
 * starts, and which services come first, are the same on the site and in the app.
 */

/** What the master should know before the visit begins; nothing of it forbids to begin. */
export type TakeAsks = {
    minutes: number;
    /** `called`: the master has called them already, so they are begun, not called. */
    waiting: { entryId: string; name: string; called: boolean } | null;
    serving: { name: string } | null;
    booking: { startAt: string; endAt: string; now: boolean; name: string } | null;
    /** A booking in the master's other business: only its time is known here. */
    elsewhere: { startAt: string; now: boolean } | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Null: the server asks nothing, the visit has begun. */
export function parseTakeAsks(data: unknown): TakeAsks | null {
    const asks = isRecord(data) ? data.asks : null;
    if (!isRecord(asks)) return null;
    const { waiting, serving, booking, elsewhere } = asks;
    return {
        minutes: typeof asks.minutes === 'number' ? asks.minutes : 0,
        waiting: isRecord(waiting) && text(waiting.entry_id) ? { entryId: text(waiting.entry_id), name: text(waiting.client_name), called: waiting.status === 'called' } : null,
        serving: isRecord(serving) ? { name: text(serving.client_name) } : null,
        booking: isRecord(booking) && text(booking.start_at)
            ? { startAt: text(booking.start_at), endAt: text(booking.end_at), now: booking.now === true, name: text(booking.client_name) } : null,
        elsewhere: isRecord(elsewhere) && text(elsewhere.start_at) ? { startAt: text(elsewhere.start_at), now: elsewhere.now === true } : null,
    };
}

export type TakeLineKey =
    | 'queue.take.waiting' | 'queue.take.called' | 'queue.take.serving' | 'queue.take.bookingNow' | 'queue.take.bookingSoon' | 'queue.take.elsewhereNow' | 'queue.take.elsewhereSoon';

/** The lines of the question. `who` gives a nameless client their word, `time` writes an instant in the zone of the business. */
export function takeLines(asks: TakeAsks, who: (name: string) => string, time: (iso: string) => string): Array<{ key: TakeLineKey; values: Record<string, string> }> {
    const min = String(asks.minutes);
    const { waiting, serving, booking, elsewhere } = asks;
    return [
        ...(waiting ? [{ key: waiting.called ? 'queue.take.called' as const : 'queue.take.waiting' as const, values: { name: who(waiting.name) } }] : []),
        ...(serving ? [{ key: 'queue.take.serving' as const, values: { name: who(serving.name) } }] : []),
        ...(booking ? [{
            key: booking.now ? 'queue.take.bookingNow' as const : 'queue.take.bookingSoon' as const,
            values: { name: who(booking.name), time: booking.now ? `${time(booking.startAt)}–${time(booking.endAt)}` : time(booking.startAt), min },
        }] : []),
        ...(elsewhere ? [{ key: elsewhere.now ? 'queue.take.elsewhereNow' as const : 'queue.take.elsewhereSoon' as const, values: { time: time(elsewhere.startAt), min } }] : []),
    ];
}

/** The services the master does most often come first; the others keep their order. `done` is one service id for every recent visit. */
export function frequentFirst<T extends { id: string }>(services: readonly T[], done: readonly (string | null | undefined)[]): T[] {
    const times = new Map<string, number>();
    for (const id of done) if (id) times.set(id, (times.get(id) ?? 0) + 1);
    return [...services].sort((a, b) => (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0));
}

/** The page behind the QR of a visit (/v/<key>). */
export type VisitClaimState =
    | { status: 'old' | 'taken' }
    | {
        status: 'open' | 'yours';
        /** The master's own phone: the client scans it, not they. */
        own_visit: boolean;
        start_at: string; tz: string | null;
        business: { name: string; slug: string | null }; staff_name: string;
        services: Array<{ id: string; name_ru: string; name_ky?: string | null; name_en?: string | null }>;
    };

export function parseVisitClaim(data: unknown): VisitClaimState {
    if (!isRecord(data) || (data.status !== 'open' && data.status !== 'yours')) return { status: isRecord(data) && data.status === 'taken' ? 'taken' : 'old' };
    const business = isRecord(data.business) ? data.business : {};
    return {
        status: data.status, own_visit: data.own_visit === true, start_at: text(data.start_at), tz: text(data.tz) || null,
        business: { name: text(business.name), slug: text(business.slug) || null }, staff_name: text(data.staff_name),
        services: (Array.isArray(data.services) ? data.services : []).filter((row) => isRecord(row) && typeof row.id === 'string'),
    };
}

/** In «Моя очередь»: nobody is before this person, the master sits idle (`master_free` of the server) and the visit still fits today. */
export function goesInNow(
    entry: { status: string; people_ahead: number | null; booked_ahead: number; master_free: boolean; fits_today: boolean },
): boolean {
    return entry.status === 'waiting' && entry.people_ahead === 0 && entry.booked_ahead === 0 && entry.master_free && entry.fits_today;
}
