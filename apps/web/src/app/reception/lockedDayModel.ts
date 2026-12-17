import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import type { LockedMaster } from '@/lib/reception/screenTypes';

export type DaySpan = { kind: 'busy' | 'free'; from: string; to: string };
const MIN_FREE_MS = 15 * 60_000;
const ROUND_MS = 5 * 60_000;

/** The day of one master in the order of time: what is taken and what is free, without what is already over and without the breaks. */
export function masterDay(master: LockedMaster, day: string, timeZone: string, now: number): DaySpan[] {
    const at = (time: string) => fromZonedTime(`${day}T${time.length === 5 ? `${time}:00` : time}`, timeZone).getTime();
    const taken = [
        ...master.breaks.map(({ start, end }) => ({ from: at(start), to: at(end), shown: false })),
        ...master.busy.map(({ start_at, end_at }) => ({ from: Date.parse(start_at), to: Date.parse(end_at), shown: true })),
    ].sort((a, b) => a.from - b.from);
    const spans = taken.filter(({ shown, to }) => shown && to > now).map(({ from, to }) => ({ kind: 'busy' as DaySpan['kind'], from, to }));
    for (const { start, end } of master.hours) {
        let cursor = Math.max(at(start), Math.ceil(now / ROUND_MS) * ROUND_MS);
        const close = at(end);
        for (const { from, to } of [...taken, { from: close, to: close }]) {
            const until = Math.min(from, close);
            if (until - cursor >= MIN_FREE_MS) spans.push({ kind: 'free', from: cursor, to: until });
            cursor = Math.max(cursor, to);
        }
    }
    const clock = (value: number) => formatInTimeZone(value, timeZone, 'HH:mm');
    return spans.sort((a, b) => a.from - b.from).map(({ kind, from, to }) => ({ kind, from: clock(from), to: clock(to) }));
}
