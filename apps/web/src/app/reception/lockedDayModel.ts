import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import type { LockedDay, LockedMaster } from '@/lib/reception/screenTypes';

/** What a master is doing at this moment, for whoever stands at the tablet. `until` of a free one: the next visit or break of the day, if there is one. */
export type MasterNow = { kind: 'off' | 'over' } | { kind: 'later'; at: string } | { kind: 'busy' | 'break'; until: string } | { kind: 'free'; until: string | null };

/** A pause shorter than this between two visits is no time for somebody else. */
const MIN_FREE_MS = 15 * 60_000;
const AROUND_MS = 60 * 60_000;
const byStart = (a: { from: number }, b: { from: number }) => a.from - b.from;

function times({ day }: LockedDay, timeZone: string) {
    return (spans: Array<{ start: string; end: string }>) => spans.map(({ start, end }) => {
        const at = (time: string) => fromZonedTime(`${day}T${time.length === 5 ? `${time}:00` : time}`, timeZone).getTime();
        return { from: at(start), to: at(end) };
    });
}

export function masterNow(master: LockedMaster, day: LockedDay, timeZone: string, now: number): MasterNow {
    const at = times(day, timeZone);
    const clock = (value: number) => formatInTimeZone(value, timeZone, 'HH:mm');
    const hours = at(master.hours).sort(byStart);
    const taken = [
        ...at(master.breaks).map((span) => ({ ...span, kind: 'break' as const })),
        ...master.busy.map(({ start_at, end_at }) => ({ from: Date.parse(start_at), to: Date.parse(end_at), kind: 'busy' as const })),
    ].sort(byStart);
    const inside = taken.find(({ from, to }) => from <= now && now < to);
    if (inside) {
        let until = inside.to;
        for (const { from, to } of taken) if (from - until < MIN_FREE_MS && to > until) until = to;
        return { kind: until === inside.to ? inside.kind : 'busy', until: clock(until) };
    }
    const open = hours.find(({ from, to }) => from <= now && now < to);
    if (open) {
        const next = taken.find(({ from }) => from > now && from < open.to);
        return { kind: 'free', until: next ? clock(next.from) : null };
    }
    const later = hours.find(({ from }) => from > now);
    return later ? { kind: 'later', at: clock(later.from) } : { kind: hours.length > 0 ? 'over' : 'off' };
}

/** Nobody works within an hour of this moment: the tablet may ask less often. */
export function isQuiet(day: LockedDay, timeZone: string, now: number): boolean {
    const at = times(day, timeZone);
    return !day.staff.some(({ hours }) => at(hours).some(({ from, to }) => from - AROUND_MS <= now && now < to + AROUND_MS));
}
