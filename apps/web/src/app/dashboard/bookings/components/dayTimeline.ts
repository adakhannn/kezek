import { formatInTimeZone } from 'date-fns-tz';

type Visit = { id: string; start_at: string; end_at: string };

/** Minutes of the business day, and the lane among the visits of the same master that overlap in time. */
export type PlacedVisit = { start: number; end: number; lane: number; lanes: number };

/** The hours drawn on a day with nothing earlier or later. */
const FIRST_HOUR = 9;
const LAST_HOUR = 22;

/** A visit that ends after midnight is drawn to midnight. */
function minutesOf(visit: Visit, timezone: string): { start: number; end: number } {
    const [hours, minutes] = formatInTimeZone(new Date(visit.start_at), timezone, 'H:m').split(':').map(Number);
    const start = hours * 60 + minutes;
    const length = Math.max(0, Date.parse(visit.end_at) - Date.parse(visit.start_at)) / 60_000;
    return { start, end: Math.min(24 * 60, start + length) };
}

/** The hours of the scale: 9–22, wider when the day has an earlier or a later visit, so none is left out. */
export function dayScale(visits: readonly Visit[], timezone: string): { from: number; to: number } {
    let from = FIRST_HOUR;
    let to = LAST_HOUR;
    for (const visit of visits) {
        const { start, end } = minutesOf(visit, timezone);
        from = Math.min(from, Math.floor(start / 60));
        to = Math.max(to, Math.ceil(end / 60));
    }
    return { from, to };
}

/** Places the visits of one master, given in the order of time. A no-show and the client who came instead stand side by side. */
export function placeVisits(visits: readonly Visit[], timezone: string): Map<string, PlacedVisit> {
    const placed = new Map<string, PlacedVisit>();
    let group: { id: string; start: number; end: number; lane: number }[] = [];
    const close = () => {
        const lanes = Math.max(0, ...group.map((visit) => visit.lane)) + 1;
        for (const { id, start, end, lane } of group) placed.set(id, { start, end, lane, lanes });
        group = [];
    };
    for (const visit of visits) {
        const { start, end } = minutesOf(visit, timezone);
        if (group.every((other) => other.end <= start)) close();
        const taken = new Set(group.filter((other) => other.end > start).map((other) => other.lane));
        let lane = 0;
        while (taken.has(lane)) lane += 1;
        group.push({ id: visit.id, start, end, lane });
    }
    close();
    return placed;
}
