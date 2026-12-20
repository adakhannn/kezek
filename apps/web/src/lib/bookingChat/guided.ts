import { BOOKING_HORIZON_DAYS } from '@core-domain/booking';
import { BOOKING_MIN_LEAD_MIN } from '@core-domain/schedule';

import type { ChatButton, ChatChannel, ChatReply } from './channel';
import { clip } from './text';

import { addDays, localParts } from '@/lib/assistant/assistantBookingEngine';
import { daySlots, localized, proposeClientBooking, serviceLinks, type ClientToolContext } from '@/lib/assistant/clientAssistantTools';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import type { PublicService } from '@/lib/publicBusinessPageData';

/**
 * Booking by buttons in a messenger: branch → service → master → day → time → the same draft card as after a conversation
 * (docs/assistant/TELEGRAM_ASSISTANT.md, «Запись кнопками»). No model and no quota: the public catalogue and the public slot
 * RPC. Nothing is stored between the steps, a button carries the whole choice, so an old button goes on working: ids are the
 * last 12 hex digits of the uuid (the webhook and the database take 40 characters after the action), looked up only among
 * what this business's page shows, and the time is checked again before the draft.
 *
 * Actions: a menu, n services of a branch, v service, m days of a master, d times of a day, t the chosen time.
 */

export const GUIDED_ACTIONS = 'anvmdt';

const PAGE = 8;
const WEEK = 7;
/** Days with free time shown at once, and how far one press looks for them. */
const MAX_DAYS = 8;
const MAX_WEEKS = 4;
/** More start times than this: only those half an hour apart or more. Telegram takes 100 buttons in all. */
const CROWDED = 16;
const MAX_TIMES = 92;
const MAX_MASTERS = 20;
const ANY = 'any';

const key = (id: string) => id.replace(/-/g, '').slice(-12).toLowerCase();
const byKey = <T extends { id: string }>(list: T[], value: string | undefined): T | undefined => {
    const found = list.filter((item) => key(item.id) === value);
    return found.length === 1 ? found[0] : undefined;
};
const chunk = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const compact = (value: string) => value.replace(/[-:]/g, '');

type Direct = NonNullable<ChatChannel['direct']>;
export type Guided = { ctx: ClientToolContext; direct: Direct };
export type GuidedResult = { reply: ChatReply; outcome: string } | { draft: string; outcome: string };

const tr = ({ ctx, direct }: Guided, name: Parameters<Direct['text']>[1], values?: Record<string, string | number>) => direct.text(ctx.locale, name, values);
const dayName = ({ ctx }: Guided, day: string) =>
    formatLocalizedDate(new Date(`${day}T12:00:00Z`), ctx.locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }, 'en-GB');
const buttons = (g: Guided, body: string, rows: ChatButton[][]): ChatReply => ({ type: 'buttons', body, rows, locale: g.ctx.locale });

function price(g: Guided, service: PublicService): string {
    const from = Number(service.price_from ?? 0);
    const to = Number(service.price_to ?? from);
    if (!(from > 0)) return '';
    return tr(g, 'menu.price', { price: to > from ? `${from}–${to}` : from });
}

/** The service in one button: the price stays, a long name gives way. */
function serviceTitle(g: Guided, service: PublicService): string {
    const cost = price(g, service);
    const name = localized(service, g.ctx.locale);
    return cost ? `${clip(name, 37 - cost.length)} • ${cost}` : name;
}

type Catalogue = { services: PublicService[]; mastersOf: (service: PublicService) => ClientToolContext['salon']['staff'] };

/** What can be booked: the page's services that a shown master performs. Null = it could not be read. */
async function catalogue({ ctx }: Guided): Promise<Catalogue | null> {
    const links = await serviceLinks(ctx);
    if (!links) return null;
    const mastersOf = (service: PublicService) => ctx.salon.staff.filter((person) => person.branch_id === service.branch_id
        && links.some((link) => link.service_id === service.id && link.staff_id === person.id));
    return { services: ctx.salon.services.filter((service) => mastersOf(service).length > 0), mastersOf };
}

/** The first rows of the booking: the branches when several have something to book, otherwise the services. Empty = nothing, null = not read. */
export async function menuRows(g: Guided, branchKey?: string, page = 0): Promise<ChatButton[][] | null> {
    const known = await catalogue(g);
    if (!known) return null;
    const branches = g.ctx.salon.branches.filter((branch) => known.services.some((service) => service.branch_id === branch.id));
    const branch = byKey(branches, branchKey) ?? (branches.length === 1 ? branches[0] : undefined);
    if (!branch) return branches.slice(0, 20).map((item) => [{ title: item.name ?? '', data: `n:${key(item.id)}-0` }]);
    const services = known.services.filter((service) => service.branch_id === branch.id);
    const shown = services.slice(page * PAGE, (page + 1) * PAGE);
    return [
        ...shown.map((service) => [{ title: serviceTitle(g, service), data: `v:${key(service.id)}` }]),
        ...((page + 1) * PAGE < services.length ? [[{ title: tr(g, 'button.moreServices'), data: `n:${key(branch.id)}-${page + 1}` }]] : []),
        ...(branches.length > 1 && shown.length > 0 ? [[{ title: tr(g, 'button.otherBranch'), data: 'a:menu' }]] : []),
    ];
}

const otherService = (g: Guided): ChatButton => ({ title: tr(g, 'button.otherService'), data: 'a:menu' });
const failed = (g: Guided): GuidedResult => ({ reply: buttons(g, tr(g, 'menu.failed'), [[otherService(g)]]), outcome: 'guided_failed' });

type FreeTimes = Map<string, { start: string; staff: string }>;

/** Free start times of a day («10:30» → the instant and a master), without the ones too soon to book. Null = not read. */
async function freeTimes({ ctx }: Guided, service: PublicService, staffId: string | null, day: string, pages?: number): Promise<FreeTimes | null> {
    const slots = await daySlots(ctx, [service], day, staffId, pages);
    if (!slots) return null;
    const earliest = (ctx.now ?? Date.now)() + BOOKING_MIN_LEAD_MIN * 60_000;
    const shown = new Set(ctx.salon.staff.map((person) => person.id));
    const times: FreeTimes = new Map();
    for (const slot of slots.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))) {
        const local = localParts(slot.start_at, ctx.tz);
        if (Date.parse(slot.start_at) < earliest || local.date !== day || !shown.has(slot.staff_id) || times.has(local.time)) continue;
        times.set(local.time, { start: slot.start_at, staff: slot.staff_id });
    }
    return times;
}

/** A day of quarter hours is too many buttons to read; a time between them can still be asked in words. */
function readable(times: FreeTimes): string[] {
    const list = [...times.entries()];
    if (list.length <= CROWDED) return list.map(([time]) => time);
    let last = -Infinity;
    return list.filter(([, { start }]) => {
        const at = Date.parse(start);
        if (at - last < 30 * 60_000) return false;
        last = at;
        return true;
    }).map(([time]) => time).slice(0, MAX_TIMES);
}

type Choice = { service: PublicService; master: string; staff: { id: string; full_name?: string | null } | null };

async function daysStep(g: Guided, { service, master, staff }: Choice, offset: number): Promise<GuidedResult> {
    const days: string[] = [];
    let next = offset;
    for (let week = 0; week < MAX_WEEKS && days.length < MAX_DAYS && next <= BOOKING_HORIZON_DAYS; week += 1) {
        const dates = Array.from({ length: Math.min(WEEK, BOOKING_HORIZON_DAYS - next + 1) }, (_, i) => addDays(g.ctx.today, next + i));
        const found = await Promise.all(dates.map((day) => freeTimes(g, service, staff?.id ?? null, day)));
        // «No free time» may be said only about days that were read.
        if (found.includes(null)) {
            if (days.length === 0) return failed(g);
            break;
        }
        let used = dates.length;
        for (const [index, day] of dates.entries()) {
            if (!found[index]?.size) continue;
            // The rest of the week opens with «Другие дни».
            if (days.length === MAX_DAYS) { used = index; break; }
            days.push(day);
        }
        next += used;
    }
    const choice = `${key(service.id)}-${master}`;
    const about = [localized(service, g.ctx.locale), tr(g, 'menu.minutes', { minutes: service.duration_min }), price(g, service)].filter(Boolean).join(' • ');
    const body = [about, staff?.full_name ? tr(g, 'menu.masterLine', { name: staff.full_name }) : null, '', tr(g, days.length > 0 ? 'menu.day' : 'menu.noTime')]
        .filter((line) => line !== null).join('\n');
    return {
        reply: buttons(g, body, [
            ...chunk(days.map((day) => ({ title: dayName(g, day), data: `d:${choice}-${compact(day)}` })), 2),
            ...(next <= BOOKING_HORIZON_DAYS ? [[{ title: tr(g, 'button.moreDays'), data: `m:${choice}-${next}` }]] : []),
            [otherService(g)],
        ]),
        outcome: days.length > 0 ? 'guided_days' : 'guided_no_time',
    };
}

async function timesStep(g: Guided, { service, master, staff }: Choice, day: string, taken = false): Promise<GuidedResult> {
    const times = await freeTimes(g, service, staff?.id ?? null, day, 10);
    if (!times) return failed(g);
    const choice = `${key(service.id)}-${master}`;
    const back = [{ title: tr(g, 'button.otherDay'), data: `m:${choice}-0` }];
    const head = taken ? `${tr(g, 'menu.taken')}\n\n` : '';
    if (times.size === 0) return { reply: buttons(g, head + tr(g, 'menu.dayFull', { day: dayName(g, day) }), [back]), outcome: 'guided_day_full' };
    const list = readable(times).map((time) => ({ title: time, data: `t:${choice}-${compact(day)}-${compact(time)}` }));
    return {
        reply: buttons(g, `${head}${localized(service, g.ctx.locale)}\n${tr(g, 'menu.time', { day: dayName(g, day) })}`, [...chunk(list, 4), back]),
        outcome: taken ? 'guided_time_taken' : 'guided_times',
    };
}

/** One press. Null = the button fits nothing here any more (another business, a service taken off the page). */
export async function guidedStep(g: Guided, action: string, arg: string): Promise<GuidedResult | null> {
    if (action === 'a' || action === 'n') {
        const [branch, page] = action === 'n' ? arg.split('-') : [];
        const rows = await menuRows(g, branch, Math.min(Number(page) || 0, 100));
        if (!rows) return failed(g);
        if (rows.length === 0) return null;
        const branches = rows[0][0].data.startsWith('n:');
        return {
            reply: buttons(g, tr(g, branches ? 'menu.branch' : 'menu.service'), [...rows, [{ title: tr(g, 'button.other'), data: 'l:list' }]]),
            outcome: 'guided_menu',
        };
    }
    const [serviceKey, master, third, clock] = arg.split('-');
    const known = await catalogue(g);
    if (!known) return failed(g);
    const service = byKey(known.services, serviceKey);
    if (!service) return null;
    const masters = known.mastersOf(service);
    if (action === 'v') {
        if (masters.length === 1) return daysStep(g, { service, master: key(masters[0].id), staff: masters[0] }, 0);
        return {
            reply: buttons(g, `${localized(service, g.ctx.locale)}\n\n${tr(g, 'menu.master')}`, [
                [{ title: tr(g, 'button.anyMaster'), data: `m:${serviceKey}-${ANY}-0` }],
                ...masters.slice(0, MAX_MASTERS).map((person) => [{ title: person.full_name ?? '', data: `m:${serviceKey}-${key(person.id)}-0` }]),
                [otherService(g)],
            ]),
            outcome: 'guided_masters',
        };
    }
    const staff = master === ANY ? null : byKey(masters, master);
    if (staff === undefined) return null;
    const choice: Choice = { service, master, staff };
    if (action === 'm') {
        const offset = Number(third);
        return Number.isInteger(offset) && offset >= 0 && offset <= BOOKING_HORIZON_DAYS ? daysStep(g, choice, offset) : null;
    }
    const date = /^(\d{4})(\d{2})(\d{2})$/.exec(third ?? '');
    const day = date ? `${date[1]}-${date[2]}-${date[3]}` : '';
    if (!day || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return null;
    if (day < g.ctx.today || day > addDays(g.ctx.today, BOOKING_HORIZON_DAYS)) return daysStep(g, choice, 0);
    if (action === 'd') return timesStep(g, choice, day);
    if (action !== 't' || !/^\d{4}$/.test(clock ?? '')) return null;

    const time = `${clock.slice(0, 2)}:${clock.slice(2)}`;
    const times = await freeTimes(g, service, staff?.id ?? null, day, 10);
    if (!times) return failed(g);
    const slot = times.get(time);
    if (!slot) return timesStep(g, choice, day, true);
    const proposed = await proposeClientBooking(g.ctx, { service_ids: [service.id], staff_id: slot.staff, branch_id: service.branch_id, start_at: slot.start });
    if (!proposed.isError) return { draft: `${localized(service, g.ctx.locale)}, ${day} ${time}`, outcome: 'guided_draft' };
    return proposed.content.includes('"slot_unavailable"') ? timesStep(g, choice, day, true) : failed(g);
}

/** The times the model has just read (find_free_slots) as buttons under its answer; one service only. */
export function slotRows(g: Guided, input: unknown, content: string): ChatButton[][] {
    const asked = input as { service_ids?: unknown; staff_id?: unknown } | null;
    const ids = Array.isArray(asked?.service_ids) ? asked.service_ids : [];
    const service = ids.length === 1 ? g.ctx.salon.services.find((item) => item.id === ids[0]) : undefined;
    if (!service) return [];
    const master = g.ctx.salon.staff.find((person) => person.id === asked?.staff_id);
    let slots: Array<{ start_at?: unknown }>;
    try {
        slots = (JSON.parse(content) as { slots?: Array<{ start_at?: unknown }> }).slots ?? [];
    } catch {
        return [];
    }
    const list = slots.flatMap(({ start_at: start }) => {
        if (typeof start !== 'string' || Number.isNaN(Date.parse(start))) return [];
        const { date, time } = localParts(start, g.ctx.tz);
        return [{ title: `${dayName(g, date)}, ${time}`, data: `t:${key(service.id)}-${master ? key(master.id) : ANY}-${compact(date)}-${compact(time)}` }];
    });
    return list.length > 0 ? [...chunk(list, 2), [{ title: tr(g, 'button.steps'), data: 'a:menu' }]] : [];
}
