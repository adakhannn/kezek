/**
 * Free times from the database: one loader for the site and the app (audit M10). Which function answers:
 *  - one service of one master: get_free_slots_service_day_v2;
 *  - several services of one master, or any duration: get_free_slots_complex_day_v1 with the total duration;
 *  - «any master»: get_free_slots_page_v1, in pages;
 *  - a client's own booking on its way to another time: client_booking_move_starts, where it does not stand in its own way.
 * The callers keep the branch, lead-time and own-booking filters (filterSlotsByContext in core-domain).
 */
export type FreeSlot = { staff_id: string; branch_id: string; start_at: string; end_at: string };

export type SlotsRpcClient = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

const STEP_MIN = 15;
const PER_STAFF = 400;
export const SLOTS_PAGE_LIMIT = 100;

export type MasterDaySlotsInput = {
    bizId: string;
    /** A real master, never 'any': that one is read in pages. */
    staffId: string;
    day: string;
    /** One id: the service's own duration. Several or none: `durationMin` is required. */
    serviceIds: readonly string[];
    durationMin?: number;
    /** Several services only: limit the answer to one branch. */
    branchId?: string | null;
};

/** Free starts of one master on one day. Throws the database error as it came: callers map its text and code. */
export async function loadMasterDaySlots(client: SlotsRpcClient, input: MasterDaySlotsInput): Promise<FreeSlot[]> {
    const { bizId, staffId, day, serviceIds, durationMin = 0, branchId = null } = input;
    if (!staffId || staffId === 'any') throw new Error('USE_PAGED_SLOTS');
    const single = serviceIds.length === 1;
    if (!single && !(durationMin > 0)) throw new Error('SLOTS_DURATION_REQUIRED');
    const { data, error } = single
        ? await client.rpc('get_free_slots_service_day_v2', {
            p_biz_id: bizId, p_service_id: serviceIds[0], p_staff_id: staffId, p_day: day, p_per_staff: PER_STAFF, p_step_min: STEP_MIN,
        })
        : await client.rpc('get_free_slots_complex_day_v1', {
            p_biz_id: bizId, p_branch_id: branchId, p_staff_id: staffId, p_day: day,
            p_duration_min: durationMin, p_step_min: STEP_MIN, p_per_staff: PER_STAFF,
        });
    if (error) throw error;
    return (data ?? []) as FreeSlot[];
}

/** Moves start from 30 minutes ahead, as new bookings do. */
const MOVE_LEAD_MS = 30 * 60_000;

/** A client's own booking: its master, branch and length stay. */
export type MovedBooking = { id: string; staffId: string; branchId: string; durationMin: number };

/** Free starts of one day for moving the booking, without its present start (B-047: 10:00–11:00 may become 10:15). */
export async function loadMoveSlots(client: SlotsRpcClient, booking: MovedBooking, day: string, now: Date = new Date()): Promise<FreeSlot[]> {
    const { data, error } = await client.rpc('client_booking_move_starts', { p_booking_id: booking.id, p_day: day });
    if (error) throw error;
    if (!Array.isArray(data) || data.some((start) => typeof start !== 'string' || !Number.isFinite(Date.parse(start)))) throw new Error('INVALID_MOVE_STARTS');
    const soonest = now.getTime() + MOVE_LEAD_MS;
    return (data as string[]).filter((start) => Date.parse(start) >= soonest).map((start) => ({
        staff_id: booking.staffId, branch_id: booking.branchId, start_at: start,
        end_at: new Date(Date.parse(start) + booking.durationMin * 60_000).toISOString(),
    }));
}

/**
 * The counts of free times per day, as the window of a move may use them. They count the booking's own time as taken, so
 * «no free time» on its own day is not known: that day stays open to a look.
 */
export function countsForMove<T extends { state: string }>(counts: ReadonlyMap<string, T> | null, bookingDay: string): ReadonlyMap<string, T> | null {
    if (counts?.get(bookingDay)?.state !== 'full') return counts;
    const known = new Map(counts);
    known.delete(bookingDay);
    return known;
}

export type SlotsCursor = { v: 1; scope: string; staff_id: string; start_at: string | null };
export type SlotsPage = { slots: FreeSlot[]; nextCursor: SlotsCursor | null };

export type AnyMasterSlotsInput = {
    bizId: string;
    branchId: string;
    day: string;
    serviceIds: readonly string[];
    /** Total duration; used for several services. */
    durationMin?: number;
    cursor?: SlotsCursor | null;
};

/** A page of free starts of every master who performs the services (all of them, R25-11). */
export async function loadAnyMasterSlotsPage(client: SlotsRpcClient, input: AnyMasterSlotsInput): Promise<SlotsPage> {
    const { bizId, branchId, day, serviceIds, durationMin = 0, cursor = null } = input;
    const complex = serviceIds.length > 1;
    if (complex && !(durationMin > 0)) throw new Error('SLOTS_DURATION_REQUIRED');
    const { data, error } = await client.rpc('get_free_slots_page_v1', {
        p_biz_id: bizId, p_branch_id: branchId, p_day: day,
        p_service_id: complex ? null : serviceIds[0], p_duration_min: complex ? durationMin : null,
        p_staff_id: null, p_cursor: cursor, p_limit: SLOTS_PAGE_LIMIT,
        p_service_ids: complex ? [...serviceIds] : null,
    });
    if (error) throw error;
    const page = parseSlotsPage(data);
    if (page.nextCursor && cursor && JSON.stringify(page.nextCursor) === JSON.stringify(cursor)) throw new Error('SLOTS_CURSOR_DID_NOT_ADVANCE');
    return page;
}

/** Refuses an answer of an unexpected shape instead of showing it as «no free time». */
export function parseSlotsPage(value: unknown): SlotsPage {
    const page = value as { slots?: unknown; next_cursor?: unknown } | null;
    if (!page || !Array.isArray(page.slots) || page.slots.length > SLOTS_PAGE_LIMIT || !('next_cursor' in page)) throw new Error('INVALID_SLOTS_PAGE');
    const cursor = page.next_cursor as SlotsCursor | null;
    if (cursor !== null && (!cursor || cursor.v !== 1 || typeof cursor.scope !== 'string' || typeof cursor.staff_id !== 'string'
        || (cursor.start_at !== null && typeof cursor.start_at !== 'string'))) throw new Error('INVALID_SLOTS_CURSOR');
    const slots = page.slots as FreeSlot[];
    if (slots.some((slot) => !slot || typeof slot.staff_id !== 'string' || typeof slot.branch_id !== 'string'
        || !Number.isFinite(Date.parse(slot.start_at)) || !Number.isFinite(Date.parse(slot.end_at)))) throw new Error('INVALID_SLOTS_PAGE');
    return { slots, nextCursor: cursor };
}
