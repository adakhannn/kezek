import type { DraftEvent } from '@/lib/assistant/assistantBookingEngine';

/**
 * Server-sent events of POST /api/dashboard/assistant/chat (docs/api/BUSINESS_WORKFLOWS.md): `delta` {text},
 * `tool` {name}, `tool_result` {name, ok, error?} (diagnostics: the error code only, the page ignores it),
 * `draft` {draft_id, expires_at, summary} (v2: a booking draft card), `done` {used, quota}, `error` {code, message}. One frame = `event: <name>\ndata: <json>\n\n`; JSON never contains a raw newline, so one data
 * line is enough.
 */
export type SlotsEvent = { tz: string; starts: string[] };
/** The client's own upcoming bookings an answer is about: buttons that open their pages (cancel and move live there). */
export type BookingsEvent = { tz: string; items: Array<{ id: string; start: string }> };

export type AssistantSseEvent =
    | { event: 'delta'; data: { text: string } }
    | { event: 'tool'; data: { name: string } }
    | { event: 'tool_result'; data: { name: string; ok: boolean; error?: string } }
    | { event: 'draft'; data: DraftEvent }
    /** The client chat only: start times just found, shown as buttons under the answer. */
    | { event: 'slots'; data: SlotsEvent }
    | { event: 'bookings'; data: BookingsEvent }
    | { event: 'done'; data: { used: number; quota: number } }
    | { event: 'error'; data: { code: string; message: string } };

export function sseFrame(frame: AssistantSseEvent): string {
    return `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`;
}

/** Parses complete frames out of a text buffer; returns the frames and the unfinished rest. Used by the page and tests. */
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
