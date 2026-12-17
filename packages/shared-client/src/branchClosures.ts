import { formatVisitDate, type VisitLocale } from './visitFormat';

/**
 * A branch closed for dates (docs/EXPLICIT_STAFF_SCHEDULES.md, «Закрыть филиал»): what the cabinet lists, what clients are told, and
 * the one sentence the salon page, the time step, the schedules and the assistants say. Days are business-local «YYYY-MM-DD», both ends
 * included. Pure: no React, no Supabase.
 */

/** One closure of one branch, as GET /api/branches/closures lists it. */
export type BranchClosure = { id: string; branchId: string; branchName: string; from: string; to: string; note: string | null };
export type BranchClosures = { today: string; items: BranchClosure[] };

/** The closures of one branch, without anything private. */
export type ClosurePeriod = { from: string; to: string; note: string | null };

/** Why a day has no free time: the branch is closed, the last closed day and the words of the salon. */
export type ClosedDay = { until: string; note: string | null };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: unknown): value is string => typeof value === 'string' && DAY_RE.test(value);
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The words clients may see: as long as the database takes. */
export const CLOSURE_NOTE_MAX = 240;

function nextDay(day: string): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
}

/**
 * Whether the branch is closed on `day`, and until when: closures that follow each other without an open day are one for a client. The words
 * are those of the closure that covers the day.
 */
export function closureOn(periods: readonly ClosurePeriod[] | null | undefined, day: string): ClosedDay | null {
    const first = (periods ?? []).find((period) => period.from <= day && period.to >= day);
    if (!first) return null;
    let until = first.to;
    for (;;) {
        const after = nextDay(until);
        const next = periods!.find((period) => period.from <= after && period.to >= after);
        if (!next) return { until, note: first.note };
        until = next.to;
    }
}

/** `closure` of an API answer; null when the branch is open or the server does not know closures yet. */
export function readClosedDay(value: unknown): ClosedDay | null {
    const row = record(value);
    return row && isDay(row.until) ? { until: row.until, note: text(row.note) } : null;
}

/** GET /api/branches/closures: {today, items}. Rows it cannot read are left out. */
export function readBranchClosures(body: unknown): BranchClosures {
    const answer = record(body);
    const items = (Array.isArray(answer?.items) ? answer.items : []).flatMap((value): BranchClosure[] => {
        const row = record(value);
        const id = text(row?.id), branchId = text(row?.branchId);
        if (!row || !id || !branchId || !isDay(row.from) || !isDay(row.to)) return [];
        return [{ id, branchId, branchName: text(row.branchName) ?? '', from: row.from, to: row.to, note: text(row.note) }];
    });
    return { today: isDay(answer?.today) ? answer.today : '', items };
}

/** The same dates and words in several branches: one line of the list, opened together. */
export type ClosureGroup = { key: string; ids: string[]; branches: { id: string; name: string }[]; from: string; to: string; note: string | null };

/** Closures as people made them: «31 дек. – 2 янв., все филиалы» is one line, the soonest first. */
export function groupClosures(items: readonly BranchClosure[]): ClosureGroup[] {
    const groups = new Map<string, ClosureGroup>();
    for (const item of items) {
        const key = [item.from, item.to, item.note ?? ''].join('|');
        const group = groups.get(key) ?? { key, ids: [], branches: [], from: item.from, to: item.to, note: item.note };
        group.ids.push(item.id);
        group.branches.push({ id: item.branchId, name: item.branchName });
        groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.key.localeCompare(b.key));
}

/** A calendar day as every visit date: «3 янв.», «3-январь», «Jan 3» (with the year when it is another one). */
export function formatClosureDay(day: string, locale: VisitLocale, now: Date = new Date()): string {
    return isDay(day) ? formatVisitDate(new Date(`${day}T12:00:00Z`), locale, 'UTC', now) : '';
}

/** «31 дек. – 2 янв.», or the one day. */
export function formatClosureDates(from: string, to: string, locale: VisitLocale, now: Date = new Date()): string {
    const start = formatClosureDay(from, locale, now);
    return from === to ? start : `${start} – ${formatClosureDay(to, locale, now)}`;
}

/**
 * Sentences in one line. A Russian date ends with a full stop («20 дек.») and so may the words of the salon: there is never a second one.
 */
export function closureSentences(...parts: (string | null | undefined)[]): string {
    return parts.flatMap((part) => (part ? [part.replace(/([^.])\.\.$|([^.])\.\.(?=\s)/g, '$1$2.')] : []))
        .reduce((line, part) => (line ? `${line}${/[.!?…]$/.test(line) ? ' ' : '. '}${part}` : part), '');
}

/** Dictionary keys of the sentence, the same in both apps. `{date}` is in all but the first. */
export type ClosedTextKey = 'branchClosed.today' | 'branchClosed.on' | 'branchClosed.until';

/** Which sentence says it for `day`: «Филиал сегодня закрыт», «Филиал закрыт 3 янв.» or «Филиал закрыт по 10 янв.». */
export function closedDayPhrase(closed: ClosedDay, day: string, today: string, locale: VisitLocale, now: Date = new Date()): { key: ClosedTextKey; date: string } {
    if (closed.until > day) return { key: 'branchClosed.until', date: formatClosureDay(closed.until, locale, now) };
    return day === today ? { key: 'branchClosed.today', date: '' } : { key: 'branchClosed.on', date: formatClosureDay(day, locale, now) };
}

/** A dictionary lookup of either app. */
type ClosedText = (key: ClosedTextKey) => string;

/** The sentence for `day` in the reader's words: «Филиал закрыт по 10 янв. включительно». */
export function closedDayText(closed: ClosedDay, day: string, today: string, locale: VisitLocale, t: ClosedText, now: Date = new Date()): string {
    const { key, date } = closedDayPhrase(closed, day, today, locale, now);
    return t(key).replace('{date}', date);
}

/**
 * The closures among the days a client chooses from, one sentence and the salon's words each. The days themselves are struck through like
 * a day off, so this says why. `days` are in order.
 */
export function closedDaysNotices(days: readonly { day: string; closure?: ClosedDay | null }[], today: string, locale: VisitLocale, t: ClosedText, now: Date = new Date()): { text: string; note: string | null }[] {
    const runs = new Map<string, { from: string; closed: ClosedDay }>();
    for (const { day, closure } of days) if (closure && !runs.has(closure.until)) runs.set(closure.until, { from: day, closed: closure });
    return [...runs.values()].map(({ from, closed }) => ({
        text: from === today || from === closed.until
            ? closedDayText(closed, from, today, locale, t, now)
            : t('branchClosed.on').replace('{date}', formatClosureDates(from, closed.until, locale, now)),
        note: closed.note,
    }));
}
