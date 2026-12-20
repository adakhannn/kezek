/**
 * Server-sent events of the two AI chats (docs/assistant/ASSISTANT.md), the same frames and parser as the website's
 * apps/web/src/lib/assistant/assistantSse.ts:
 *   delta {text} · tool {name} · tool_result {name, ok, error?} (diagnostics, nothing to show) ·
 *   draft {draft_id, expires_at, summary} · done {used, quota} (the client chat sends {}) · error {code, message}.
 * One frame = `event: <name>\ndata: <json>\n\n`; JSON never contains a raw newline, so one data line is enough.
 */

/** The booking draft card fields (apps/web/src/lib/assistant/assistantBookingEngine.ts DraftSummary). */
export type DraftSummary = {
    /** full_name: a new client only, the name the model took down; the card's editable starting value. */
    client: { name: string | null; new: boolean; full_name?: string };
    visitor_name?: string;
    services: { name: string; duration_min: number }[];
    staff_name: string | null;
    branch_name: string | null;
    /** The business has more than one active branch: the card shows branch_name. */
    multi_branch?: boolean;
    start_at: string;
    end_at: string;
    tz: string;
    price_from: number;
    price_to: number;
    currency: 'som';
};

export type DraftEvent = { draft_id: string; expires_at: string; summary: DraftSummary };

export type SlotsEvent = { tz: string; starts: string[] };
/** The client's own upcoming bookings an answer is about: buttons that open their pages (cancel and move live there). */
export type BookingsEvent = { tz: string; items: { id: string; start: string }[] };

export type AssistantSseEvent =
    | { event: 'delta'; data: { text: string } }
    | { event: 'tool'; data: { name: string } }
    | { event: 'tool_result'; data: { name: string; ok: boolean; error?: string } }
    | { event: 'draft'; data: DraftEvent }
    /** The client chat only: start times just found, shown as buttons under the answer. */
    | { event: 'slots'; data: SlotsEvent }
    | { event: 'bookings'; data: BookingsEvent }
    | { event: 'done'; data: { used?: number; quota?: number } }
    | { event: 'error'; data: { code: string; message: string } };

/** Parses complete frames out of a text buffer; returns the frames and the unfinished rest. */
export function parseSseFrames(buffer: string): { frames: AssistantSseEvent[]; rest: string } {
    const frames: AssistantSseEvent[] = [];
    const parts = buffer.replace(/\r\n/g, '\n').split('\n\n');
    const rest = parts.pop() ?? '';
    for (const part of parts) {
        let event = '';
        let data = '';
        for (const line of part.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!event || !data) continue;
        try {
            frames.push({ event, data: JSON.parse(data) } as AssistantSseEvent);
        } catch {
            // A broken frame is skipped; the stream goes on.
        }
    }
    return { frames, rest };
}

/**
 * The times of every search of one answer (morning, then afternoon) as at most `max` buttons spread over all of them:
 * the first and the last are always among them.
 */
export function spreadSlots(starts: readonly string[], max: number): string[] {
    const all = [...new Set(starts)].sort((a, b) => Date.parse(a) - Date.parse(b));
    if (all.length <= max) return all;
    return Array.from({ length: max }, (_, index) => all[Math.round((index * (all.length - 1)) / (max - 1))]);
}
