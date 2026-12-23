import { parseFinanceOffPeriods, type FinanceOffPeriods } from '@shared-client/sections';
import { formatVisitDate } from '@shared-client/visitFormat';

import type { Translate } from '../../../i18n';
import type { Locale } from '../../../i18n/locale';
import { apiRequest } from '../../../lib/api';
import { bizHeaders, isBusinessMismatch } from '../assistant/assistantApi';
import { planName } from '../billing/billingData';
import { ensureCurrentBusiness, resetCurrentBusiness } from '../currentBusiness';
import { formatMoney, formatNumber } from '../opsKit/money';

/*
 * «Итоги недели», the weekly owner digest (the website's weekly digest, GET/PUT /api/dashboard/weekly-digest): last
 * week's money and bookings against the week before, up to three regular clients who have not been for a while,
 * next week's load per master (both by plan, as the Reports sections) and one or two sentences of advice written by the model. The digest is built on
 * Monday morning on the server and also sent by e-mail and push (the owner's two switches). Owner, admin and manager read it, as
 * «Отчёты»; only the owner (or a platform admin) changes the switches.
 * Every call names the business on screen (`X-Kezek-Biz-Id`); another current business answers 409 business_mismatch
 * and the cached choice is dropped, so the retry sends this business again.
 */

export type DigestMetric = { value: number; previous: number; change_pct: number | null };
export type DigestRequiredPlan = { code: string; name_ru: string; name_ky: string | null; name_en: string | null };
export type DigestLevel = 'busy' | 'normal' | 'free';
export type DigestLapsedClient = { name: string; visits: number; last_visit: string; days_since: number };
export type DigestStaffRow = { staff_id: string; name: string; bookings: number; booked_minutes: number; level: DigestLevel };

export type WeeklyDigest = {
    id: string;
    week_start: string;
    week_end: string;
    created_at: string;
    tz: string;
    /** Days of the week or of the week before on which «Финансы» were off: money is locked then, and these days are named. */
    finance_off?: FinanceOffPeriods;
    money: { locked: false; turnover: DigestMetric; visits: DigestMetric } | { locked: true; required_plan: DigestRequiredPlan | null };
    bookings: { total: DigestMetric; no_show: DigestMetric; cancelled: DigestMetric };
    lapsed:
        | { locked: false; total: number; clients: DigestLapsedClient[] }
        | { locked: true; required_plan: DigestRequiredPlan | null };
    upcoming: {
        from: string;
        to: string;
        bookings: number;
        booked_minutes: number;
        // Next week's totals are in every plan; the load per master only where the plan has staff analytics.
        staff: { locked: false; rows: DigestStaffRow[] } | { locked: true; required_plan: DigestRequiredPlan | null };
    };
    advice: string | null;
};

export type WeeklyDigestAnswer = { email_enabled: boolean; push_enabled: boolean; can_edit: boolean; digest: WeeklyDigest | null };
export type WeeklyDigestChannel = 'email_enabled' | 'push_enabled';

export const weeklyDigestKey = (bizId: string) => ['manage', bizId, 'weekly-digest'] as const;

const ENDPOINT = '/api/dashboard/weekly-digest';

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function metric(value: unknown): DigestMetric {
    const row = isRecord(value) ? value : {};
    const change = row.change_pct;
    return {
        value: num(row.value),
        previous: num(row.previous),
        change_pct: typeof change === 'number' && Number.isFinite(change) ? Math.round(change) : null,
    };
}

function requiredPlan(value: unknown): DigestRequiredPlan | null {
    if (!isRecord(value) || typeof value.code !== 'string' || typeof value.name_ru !== 'string') return null;
    const optional = (name: unknown) => (typeof name === 'string' && name ? name : null);
    return { code: value.code, name_ru: value.name_ru, name_ky: optional(value.name_ky), name_en: optional(value.name_en) };
}

const LEVELS: readonly DigestLevel[] = ['busy', 'normal', 'free'];

/** The digest of an answer, or null when there is none yet (or it is not a digest at all). */
export function parseWeeklyDigest(value: unknown): WeeklyDigest | null {
    if (!isRecord(value) || typeof value.week_start !== 'string' || typeof value.week_end !== 'string') return null;
    const money = isRecord(value.money) ? value.money : {};
    const bookings = isRecord(value.bookings) ? value.bookings : {};
    const lapsed = isRecord(value.lapsed) ? value.lapsed : {};
    const upcoming = isRecord(value.upcoming) ? value.upcoming : {};
    const clients = Array.isArray(lapsed.clients) ? lapsed.clients.filter(isRecord) : [];
    // Only an explicit «locked: false» with its list opens a section; anything else (an older or malformed answer)
    // is treated as locked without a plan, so a section never shows half-read data.
    const lapsedOpen = lapsed.locked === false && Array.isArray(lapsed.clients);
    const staff = isRecord(upcoming.staff) ? upcoming.staff : {};
    const staffOpen = staff.locked === false && Array.isArray(staff.rows);
    const financeOff = value.finance_off === undefined ? null : parseFinanceOffPeriods(value.finance_off);
    const staffRows = staffOpen ? (staff.rows as unknown[]).filter(isRecord) : [];
    return {
        id: str(value.id),
        week_start: value.week_start,
        week_end: value.week_end,
        created_at: str(value.created_at),
        tz: str(value.tz),
        ...(financeOff ? { finance_off: financeOff } : {}),
        money: money.locked === true
            ? { locked: true, required_plan: requiredPlan(money.required_plan) }
            : { locked: false, turnover: metric(money.turnover), visits: metric(money.visits) },
        bookings: { total: metric(bookings.total), no_show: metric(bookings.no_show), cancelled: metric(bookings.cancelled) },
        lapsed: lapsedOpen
            ? {
                locked: false,
                // The real count of overdue regulars; it may be more than the clients listed.
                total: Math.max(num(lapsed.total), Math.min(clients.length, 3)),
                // Never more than three, and only the name the server wrote («Айгуль Б.»): no phone reaches the screen.
                clients: clients.slice(0, 3).map((row) => ({
                    name: str(row.name),
                    visits: num(row.visits),
                    last_visit: str(row.last_visit),
                    days_since: num(row.days_since),
                })),
            }
            : { locked: true, required_plan: requiredPlan(lapsed.required_plan) },
        upcoming: {
            from: str(upcoming.from),
            to: str(upcoming.to),
            bookings: num(upcoming.bookings),
            booked_minutes: num(upcoming.booked_minutes),
            staff: staffOpen
                ? {
                    locked: false,
                    rows: staffRows.map((row) => ({
                        staff_id: str(row.staff_id),
                        name: str(row.name),
                        bookings: num(row.bookings),
                        booked_minutes: num(row.booked_minutes),
                        level: LEVELS.includes(row.level as DigestLevel) ? (row.level as DigestLevel) : 'normal',
                    })),
                }
                : { locked: true, required_plan: requiredPlan(staff.required_plan) },
        },
        advice: typeof value.advice === 'string' && value.advice.trim() ? value.advice.trim() : null,
    };
}

function parseAnswer(json: unknown, what: string): WeeklyDigestAnswer {
    if (!isRecord(json) || json.ok !== true) throw new Error(`Weekly digest was not ${what}`);
    return {
        email_enabled: json.email_enabled === true,
        push_enabled: json.push_enabled === true,
        can_edit: json.can_edit === true,
        digest: parseWeeklyDigest(json.digest),
    };
}

/** Another business became current: forget the cached choice, so the next call makes this one current again. */
async function onBusiness<T>(bizId: string, call: () => Promise<T>): Promise<T> {
    await ensureCurrentBusiness(bizId);
    try {
        return await call();
    } catch (error) {
        if (isBusinessMismatch(error)) resetCurrentBusiness();
        throw error;
    }
}

export async function fetchWeeklyDigest(bizId: string): Promise<WeeklyDigestAnswer> {
    const json = await onBusiness(bizId, () => apiRequest<unknown>(ENDPOINT, { headers: bizHeaders(bizId) }));
    return parseAnswer(json, 'read');
}

/**
 * One of the owner's switches (the Monday e-mail or the Monday push); only the toggled field is sent, so the other
 * channel is never overwritten with a stale value. The answer is the whole state again.
 */
export async function saveWeeklyDigestChannel(bizId: string, channel: WeeklyDigestChannel, enabled: boolean): Promise<WeeklyDigestAnswer> {
    const json = await onBusiness(bizId, () => apiRequest<unknown>(ENDPOINT, {
        method: 'PUT', body: JSON.stringify({ [channel]: enabled }), headers: bizHeaders(bizId),
    }));
    return parseAnswer(json, 'saved');
}

/**
 * The digest is not there for this person or server: 403 (a role that does not read it), 404 (an older server) or
 * 503 service_unavailable (the database change is not applied yet). The whole digest UI is hidden then, quietly.
 */
export function isDigestUnavailable(status: number | null | undefined): boolean {
    return status === 403 || status === 404 || status === 503;
}

/**
 * «↑ 12%», «↓ 5%», «→ 0%» against the week before; empty when that week had 0 (no percentage, and a bare dash read
 * like a broken value). Neutral on purpose: fewer no-shows is good, fewer visits is not, so the screen never colours it.
 */
export function changeText(change: number | null, locale: Locale): string {
    if (change === null) return '';
    const value = `${formatNumber(Math.abs(change), locale, 0)}%`;
    if (change > 0) return `↑ ${value}`;
    if (change < 0) return `↓ ${value}`;
    return `→ ${value}`;
}

/** The hint under a number: «↑ 12% · за неделю до этого: 14 000 сом», or «за неделю до этого: 0» when that week had 0. */
export function changeHint(row: DigestMetric, t: Translate, money = false): string {
    const value = money ? formatMoney(row.previous, t) : formatNumber(row.previous, t.locale);
    return row.change_pct === null
        ? t('reports.digest.previous', { value })
        : t('reports.digest.vsPrevious', { change: changeText(row.change_pct, t.locale), value });
}

/** A business day «YYYY-MM-DD» as «13 дек.» (ky «13-декабрь», en «Dec 13»); empty for a malformed day. */
function dayText(ymd: string, locale: Locale): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
    return formatVisitDate(`${ymd}T12:00:00Z`, locale, 'UTC');
}

/**
 * «7–13 дек.» (ky «7–13-декабрь», en «Dec 7–13») for a week inside one month; across months both days in full
 * («30 нояб.–6 дек.»). The year shows only when it is not the current one, as every visit date.
 */
export function weekRangeLabel(from: string, to: string, locale: Locale): string {
    const start = dayText(from, locale);
    const end = dayText(to, locale);
    if (!start || !end) return start || end;
    if (from.slice(0, 7) === to.slice(0, 7)) {
        const startDay = String(Number(from.slice(8, 10)));
        const endDay = String(Number(to.slice(8, 10)));
        // ru «13 дек.» / «13 дек. 2025», ky «13-декабрь» / «2025-ж., 13-декабрь», en «Dec 13» / «Dec 13, 2025».
        if (locale === 'en') return end.replace(new RegExp(` ${endDay}\\b`), ` ${startDay}–${endDay}`);
        if (locale === 'ky') return end.replace(new RegExp(`(^|, )${endDay}-`), `$1${startDay}–${endDay}-`);
        return `${startDay}–${end}`;
    }
    return `${start}–${end}`;
}

/** Booked time as «45 мин», «12 ч», «12 ч 30 мин». */
export function bookedTimeText(minutes: number, t: Translate): string {
    const total = Math.max(0, Math.round(minutes));
    if (total < 60) return t('booking.duration.minutes', { minutes: total });
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    return rest === 0 ? t('booking.chips.hours', { hours }) : t('booking.chips.hoursMinutes', { hours, minutes: rest });
}

/** «Выручка и визиты — в тарифе «Студия» и выше», or the line without a plan when the catalog named none. */
export function moneyLockedText(plan: DigestRequiredPlan | null, t: Translate): string {
    const name = plan ? planName(plan, t.locale) : '';
    return name ? t('reports.digest.moneyLocked', { plan: name }) : t('reports.digest.moneyLockedGeneric');
}

/** The upsell line of locked lapsed regulars, named as the money one. */
export function lapsedLockedText(plan: DigestRequiredPlan | null, t: Translate): string {
    const name = plan ? planName(plan, t.locale) : '';
    return name ? t('reports.digest.lapsedLocked', { plan: name }) : t('reports.digest.lapsedLockedNoPlan');
}

/** The upsell line of a locked load per master, named as the money one. */
export function staffLockedText(plan: DigestRequiredPlan | null, t: Translate): string {
    const name = plan ? planName(plan, t.locale) : '';
    return name ? t('reports.digest.staffLocked', { plan: name }) : t('reports.digest.staffLockedNoPlan');
}

/** The headline of the Reports card: turnover with its arrow, or bookings when the plan has no money. */
export function digestHeadline(digest: WeeklyDigest, t: Translate): { label: string; value: string; change: string } {
    if (!digest.money.locked) {
        return {
            label: t('reports.digest.turnover'),
            value: formatMoney(digest.money.turnover.value, t),
            change: changeText(digest.money.turnover.change_pct, t.locale),
        };
    }
    return {
        label: t('reports.digest.bookings'),
        value: formatNumber(digest.bookings.total.value, t.locale),
        change: changeText(digest.bookings.total.change_pct, t.locale),
    };
}
