import { fillText as fill } from './fillText';
import { formatStaffName } from './i18n';
import { formatVisitRange, formatVisitTime, type VisitLocale } from './visitFormat';

/**
 * The reception (docs/RECEPTION_DESK.md) the way the site and the app both show it: the phone of whoever stands at the salon's tablet, and the day of the owner.
 * Shapes and rules; each side has the words in its own dictionaries under the same keys.
 */
type Translate = (key: string, fallback?: string) => string;

// ---------------------------------------------------------------- the phone behind the QR

/** `client`: a place in the queue. `work`: the screen of the team. */
export type DeskScreen = 'client' | 'work';

/** Who has read the code, as their phone sees it. */
export type PhonePerson = {
    /** The first word of the name; null: there is none, the phone asks for it. */
    name: string | null;
    /** There is a number the salon can call. */
    phone: boolean;
    /** May open the work screen; `numbers`: the three to choose from, null when this code is no good for the team any more. */
    team: boolean; numbers: number[] | null;
    /** What this person has opened on this tablet, and whether the tablet shows it already. */
    opened: { as: DeskScreen; shown: boolean } | null;
    /** A place in the queue: `here` in this branch. */
    queued: { entry_id: string; status: string; business_name: string; staff_name: string | null; here: boolean } | null;
    /** Booked by time for today: nothing to do at the tablet. */
    booking: { start_at: string; staff_name: string | null } | null;
};
/** GET /api/queue/desk?code=. `old`: the code is over half an hour old. `off`: this tablet is not used any more. */
export type PhoneState = { status: 'old' | 'off' } | {
    status: 'ready'; business_name: string; business_slug: string | null; branch_name: string; device_name: string; time_zone: string;
    /** Clients may join the queue here now, and how many masters still take somebody today. */
    queue: boolean; masters: number;
    /** Somebody else is at the tablet; the tablet has not been heard for a while. */
    busy: boolean; asleep: boolean;
    person: PhonePerson | null;
};

export type PhoneScreen =
    | 'loading' | 'old' | 'off'
    /** Nobody is signed in; nobody can join the queue here today. */
    | 'signIn' | 'closed'
    /** Nothing to do at the tablet: a place in the queue already, or a booking by time for today. */
    | 'queued' | 'booked'
    /** The three numbers for the team; «Продолжить на планшете». */
    | 'work' | 'continue'
    | 'opening' | 'open' | 'workOpening' | 'workOpen';

/** `wantsQueue`: the person has asked for the queue where something else comes first: the work screen for the team, the booking for whoever has one today. */
export function phoneScreen(state: PhoneState | null, wantsQueue: boolean): PhoneScreen {
    if (!state) return 'loading';
    if (state.status !== 'ready') return state.status;
    const { person } = state;
    const takes = state.queue && state.masters > 0;
    if (!person) return takes ? 'signIn' : 'closed';
    if (person.opened?.as === 'work') return person.opened.shown ? 'workOpen' : 'workOpening';
    if (person.opened) return person.opened.shown ? 'open' : 'opening';
    if (person.team && !wantsQueue) return 'work';
    if (person.queued) return 'queued';
    if (person.booking && !(wantsQueue && takes)) return 'booked';
    return takes ? 'continue' : 'closed';
}

export const phonePerson = (state: PhoneState | null): PhonePerson | null => (state?.status === 'ready' ? state.person : null);

const SOON_MS = 3_000;
const WAIT_MS = 5_000;
const WATCH_MS = 6_000;
/** The tablet shows a screen within seconds or not at all: the server keeps it for thirty. */
const OPENING_MS = 30_000;

/** In how many milliseconds the phone asks again; null: only when somebody touches the page or comes back to it. `sincePress`: since the last «Продолжить на планшете». */
export function nextPhoneAsk(state: PhoneState | null, failed: boolean, sincePress: number | null): number | null {
    if (!state || failed) return WAIT_MS;
    const person = phonePerson(state);
    if (state.status !== 'ready' || !person) return null;
    if (person.opened) return person.opened.shown ? WATCH_MS : SOON_MS;
    if (sincePress !== null && sincePress < OPENING_MS) return SOON_MS;
    return state.busy || state.asleep ? WAIT_MS : null;
}

// ---------------------------------------------------------------- the owner

/** The tablets of the business, who opens the work screen on them, and what has been changed (public.desk_overview). */
export type DeskOverview = {
    enabled: true;
    devices: Array<{ id: string; name: string; branch_id: string; connected_at: string; last_seen_at: string; expires_at: string; blocked: boolean; copied_at: string | null }>;
    branches: Array<{ id: string; name: string; people: Array<{ user_id: string; name: string | null; automatic: boolean; last_open_at: string | null }> }>;
    team: Array<{ user_id: string; name: string | null; branch_id: string | null; owner: boolean }>;
    /** Masters without an account cannot be marked: the history would not name them. */
    without_account: number;
    /** Who opened the work screen from their phone, on which tablet, until when. */
    openings: Array<{ name: string | null; device_name: string | null; opened_at: string; until: string }>;
    log: Array<{ action: string; at: string; actor_name: string | null; target_name: string | null; device_name: string | null }>;
};

/** The day of one branch as its owner sees it (public.desk_day). The times are moments, not hours of the salon. */
export type DaySpan = { start_at: string; end_at: string };
export type DeskNow = { state: 'queue' | 'called' | 'booking' | 'over' | 'off' | 'before' | 'break' | 'elsewhere' | 'free'; since?: string | null; until?: string | null; client_name?: string | null };
/** How those who were received, are booked or wait have come. */
export type DeskWays = { online: number; phone: number; tablet: number; master: number; team: number };
export type DeskDayCounts = { served: number; unmarked: number; ahead: number; waiting: number; no_show: number; left: number; removed: number; expired: number; ways: DeskWays };
export type DeskDayMaster = {
    id: string; name: string | null; shift: 'open' | 'closed' | null; shift_opened_at: string | null; shift_closed_at: string | null;
    work: DaySpan[]; visits: Array<DaySpan & { queue: boolean }>; gaps: DaySpan[]; work_min: number; free_min: number;
    /** Only for today. */
    now: DeskNow | null; counts: DeskDayCounts;
};
/** «Я у мастера» against a place that is still closed. */
export type DeskClaim = {
    entry_id: string; status: 'skipped' | 'removed'; closed_at: string | null; said_at: string; staff_name: string | null; tablet: boolean; called: boolean; client_name: string | null;
};
export type DeskDay = { day: string; today: string; time_zone: string; at: string; shifts: boolean; queue: boolean; staff: DeskDayMaster[]; claims: DeskClaim[] };

/** How far back the owner may look, in days. */
export const RECEPTION_DAYS_BACK = 92;

/** «45 мин», «2 ч», «2 ч 10 мин». */
export function receptionDuration(minutes: number, t: Translate): string {
    const total = Math.max(0, Math.round(minutes));
    const [hours, rest] = [Math.floor(total / 60), total % 60];
    return [hours > 0 ? fill(t('receptionDay.hours'), { count: hours }) : null, rest > 0 || hours === 0 ? fill(t('receptionDay.minutes'), { count: rest }) : null].filter(Boolean).join(' ');
}

export type MasterNow = {
    /** `busy`: with a client or waiting for one who was called. `free`: at work without anybody. `away`: not at work. */
    tone: 'busy' | 'free' | 'away';
    text: string;
    /** The next booking, for a master without a client. */
    more: string | null;
    /** By the schedule the master is at work, and has not opened the shift. */
    noShift: boolean;
};
/** «Сейчас» of one master; null for another day. The server's clock counts, not the phone's. */
export function masterNow(master: DeskDayMaster, day: Pick<DeskDay, 'at' | 'time_zone' | 'shifts'>, t: Translate): MasterNow | null {
    const { now } = master;
    if (!now) return null;
    const time = (at: string) => formatVisitTime(at, day.time_zone);
    // Never «0 мин»: somebody who has just sat down has been there for a minute.
    const long = now.since ? receptionDuration(Math.max(1, Math.floor((Date.parse(day.at) - Date.parse(now.since)) / 60_000)), t) : null;
    const name = now.client_name?.trim() || null;
    const say = (key: string, values: Record<string, string> = {}) => fill(t(`receptionDay.state.${key}`), values);
    const atWork = (tone: 'busy' | 'free', text: string, more: string | null = null): MasterNow => ({ tone, text, more, noShift: day.shifts && master.shift === null });
    const away = (text: string): MasterNow => ({ tone: 'away', text, more: null, noShift: false });
    switch (now.state) {
        case 'queue':
        case 'called':
            return atWork('busy', say(name ? now.state : `${now.state}NoName`, { name: name ?? '', time: long ?? receptionDuration(1, t) }));
        case 'booking':
            return atWork('busy', say(name ? 'booking' : 'bookingNoName', { name: name ?? '', time: now.until ? time(now.until) : '' }));
        case 'free':
            return atWork('free', long ? say('free', { time: long }) : say('freeNow'), now.until ? say('next', { time: time(now.until) }) : null);
        case 'elsewhere':
            return away(say('elsewhere', { time: now.until ? time(now.until) : '' }));
        case 'break':
            return away(now.until ? say('break', { time: time(now.until) }) : say('breakNow'));
        case 'before':
            return away(now.until ? say('before', { time: time(now.until) }) : say('off'));
        case 'over':
            return away(now.since ? say(master.shift === 'closed' ? 'closed' : 'over', { time: time(now.since) }) : say('off'));
        default:
            return away(say('off'));
    }
}

const COUNTS = ['served', 'waiting', 'ahead', 'unmarked', 'no_show', 'left', 'removed', 'expired'] as const;
/** «Приняты: 5», «ещё по записи: 2»…: what there is; «приняты» is always said. */
export function masterCounts(counts: DeskDayCounts, t: Translate): Array<{ key: (typeof COUNTS)[number]; text: string }> {
    return COUNTS.filter((key) => key === 'served' || counts[key] > 0).map((key) => ({ key, text: fill(t(`receptionDay.count.${key}`), { count: counts[key] }) }));
}

const WAYS = ['tablet', 'online', 'phone', 'master', 'team'] as const;
/** «Как пришли: через планшет 3, запись онлайн 2»; null: nobody has. */
export function masterWays(counts: DeskDayCounts, t: Translate): string | null {
    const list = WAYS.filter((key) => counts.ways[key] > 0).map((key) => fill(t(`receptionDay.way.${key}`), { count: counts.ways[key] }));
    return list.length ? fill(t('receptionDay.ways'), { list: list.join(', ') }) : null;
}

/** «Без клиентов 2 ч 10 мин из 8 ч: 11:20–12:10, 15:00–16:00»; null for a master who has not worked yet. */
export function masterFree(master: DeskDayMaster, timeZone: string, t: Translate): string | null {
    if (master.work_min <= 0) return null;
    const said = fill(t('receptionDay.free'), { free: receptionDuration(master.free_min, t), work: receptionDuration(master.work_min, t) });
    return master.gaps.length ? `${said}: ${master.gaps.map((gap) => formatVisitRange(gap.start_at, gap.end_at, timeZone)).join(', ')}` : said;
}

/** «Смена 09:05–18:10», «Смена с 09:05», «Смена не открыта»; null where shifts are not opened, or the master was not due. */
export function masterShift(master: DeskDayMaster, day: Pick<DeskDay, 'time_zone' | 'shifts'>, t: Translate): string | null {
    if (!day.shifts) return null;
    if (!master.shift_opened_at) return master.work.length ? t('receptionDay.noShift') : null;
    return master.shift_closed_at
        ? fill(t('receptionDay.shift'), { time: formatVisitRange(master.shift_opened_at, master.shift_closed_at, day.time_zone) })
        : fill(t('receptionDay.shiftSince'), { time: formatVisitTime(master.shift_opened_at, day.time_zone) });
}

/** The numbers over the whole branch. `missed`: marked «не подошёл». */
export function dayTotals(day: DeskDay): { served: number; tablet: number; missed: number; free_min: number; work_min: number } {
    const sum = (of: (master: DeskDayMaster) => number) => day.staff.reduce((total, master) => total + of(master), 0);
    return {
        served: sum(({ counts }) => counts.served), tablet: sum(({ counts }) => counts.ways.tablet), missed: sum(({ counts }) => counts.no_show),
        free_min: sum(({ free_min }) => free_min), work_min: sum(({ work_min }) => work_min),
    };
}

const HOUR_MS = 3_600_000;
/** Today only what has already been: an hour that has not come is not «без клиентов». */
function passed(spans: readonly DaySpan[], day: DeskDay): DaySpan[] {
    if (day.day !== day.today) return [...spans];
    const now = Date.parse(day.at);
    return spans.filter(({ start_at }) => Date.parse(start_at) < now).map((span) => (Date.parse(span.end_at) > now ? { ...span, end_at: day.at } : span));
}
export type DayScale = { start: number; end: number };
/** From the first hour anybody worked to the last one: the ribbons of all masters stand under each other. */
export function dayScale(day: DeskDay): DayScale | null {
    const spans = passed(day.staff.flatMap(({ work, visits }) => [...work, ...visits]), day);
    if (spans.length === 0) return null;
    const start = Math.floor(Math.min(...spans.map(({ start_at }) => Date.parse(start_at))) / HOUR_MS) * HOUR_MS;
    const end = Math.ceil(Math.max(...spans.map(({ end_at }) => Date.parse(end_at))) / HOUR_MS) * HOUR_MS;
    return end > start ? { start, end } : null;
}
export type RibbonPart = { left: number; width: number; text: string };
export type Ribbon = { work: RibbonPart[]; visits: RibbonPart[] };
/** The working time and the time with clients of one master, in per cent of the scale. Null: nothing of it has passed yet, and an empty line would say nothing. */
export function masterRibbon(master: DeskDayMaster, day: DeskDay, scale: DayScale | null): Ribbon | null {
    if (!scale) return null;
    const share = (at: string) => Math.round(Math.min(1, Math.max(0, (Date.parse(at) - scale.start) / (scale.end - scale.start))) * 10_000) / 100;
    const parts = (spans: readonly DaySpan[]) => passed(spans, day).map((span) => {
        const left = share(span.start_at);
        return { left, width: Math.round(Math.max(0, share(span.end_at) - left) * 100) / 100, text: formatVisitRange(span.start_at, span.end_at, day.time_zone) };
    });
    const ribbon = { work: parts(master.work), visits: parts(master.visits) };
    return ribbon.work.length + ribbon.visits.length > 0 ? ribbon : null;
}

/** Whether there is anything to tell of the master's day: hours, a shift, or a client. */
export function hadDay(master: DeskDayMaster): boolean {
    const { counts } = master;
    return master.work.length > 0 || master.shift_opened_at !== null || COUNTS.some((key) => counts[key] > 0);
}

/** «Айгуль · мастер Азиз», and what does not agree. */
export function claimLines(claim: DeskClaim, timeZone: string, t: Translate, locale: VisitLocale): { who: string; what: string } {
    const time = (at: string) => formatVisitTime(at, timeZone);
    const master = claim.staff_name ? fill(t('receptionDay.claim.master'), { name: formatStaffName(claim.staff_name, locale) }) : null;
    const said = fill(t(`receptionDay.claim.${claim.status}`), { closed: claim.closed_at ? time(claim.closed_at) : '', said: time(claim.said_at) });
    return {
        who: [claim.client_name?.trim() || t('receptionDay.claim.noName'), master].filter(Boolean).join(' · '),
        what: claim.called ? said : `${said} ${t('receptionDay.claim.notCalled')}`,
    };
}
