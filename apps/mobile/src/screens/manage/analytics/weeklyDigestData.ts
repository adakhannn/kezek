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
 * next week's load per master and one or two sentences of advice written by the model. The digest is built on
 * Monday morning on the server and also sent by e-mail (the owner's switch). Owner, admin and manager read it, as
 * «Отчёты»; only the owner (or a platform admin) changes the e-mail switch.
 * Every call names the business on screen (`X-Kezek-Biz-Id`); another current business answers 409 business_mismatch
 * and the cached choice is dropped, so the retry sends this business again.
 */

export type DigestMetric = { value: number; previous: number; change_pct: number | null };
export type DigestRequiredPlan = { code: string; name_ru: string; name_ky: string | null; name_en: string | null };
export type DigestLevel = 'busy' | 'normal' | 'free';

export type WeeklyDigest = {
    id: string;
    week_start: string;
    week_end: string;
    created_at: string;
    tz: string;
    money: { locked: false; turnover: DigestMetric; visits: DigestMetric } | { locked: true; required_plan: DigestRequiredPlan | null };
    bookings: { total: DigestMetric; no_show: DigestMetric; cancelled: DigestMetric };
    lapsed: { total: number; clients: { name: string; visits: number; last_visit: string; days_since: number }[] };
    upcoming: {
        from: string;
        to: string;
        bookings: number;
        booked_minutes: number;
        staff: { staff_id: string; name: string; bookings: number; booked_minutes: number; level: DigestLevel }[];
    };
    advice: string | null;
};

export type WeeklyDigestAnswer = { email_enabled: boolean; can_edit: boolean; digest: WeeklyDigest | null };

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
    const staff = Array.isArray(upcoming.staff) ? upcoming.staff.filter(isRecord) : [];
    return {
        id: str(value.id),
        week_start: value.week_start,
        week_end: value.week_end,
        created_at: str(value.created_at),
        tz: str(value.tz),
        money: money.locked === true
            ? { locked: true, required_plan: requiredPlan(money.required_plan) }
            : { locked: false, turnover: metric(money.turnover), visits: metric(money.visits) },
        bookings: { total: metric(bookings.total), no_show: metric(bookings.no_show), cancelled: metric(bookings.cancelled) },
        lapsed: {
            total: num(lapsed.total),
            // Never more than three, and only the name the server wrote («Айгуль Б.»): no phone reaches the screen.
            clients: clients.slice(0, 3).map((row) => ({
                name: str(row.name),
                visits: num(row.visits),
                last_visit: str(row.last_visit),
                days_since: num(row.days_since),
            })),
        },
        upcoming: {
            from: str(upcoming.from),
            to: str(upcoming.to),
            bookings: num(upcoming.bookings),
            booked_minutes: num(upcoming.booked_minutes),
            staff: staff.map((row) => ({
                staff_id: str(row.staff_id),
                name: str(row.name),
                bookings: num(row.bookings),
                booked_minutes: num(row.booked_minutes),
                level: LEVELS.includes(row.level as DigestLevel) ? (row.level as DigestLevel) : 'normal',
            })),
        },
        advice: typeof value.advice === 'string' && value.advice.trim() ? value.advice.trim() : null,
    };
}

function parseAnswer(json: unknown, what: string): WeeklyDigestAnswer {
    if (!isRecord(json) || json.ok !== true) throw new Error(`Weekly digest was not ${what}`);
    return {
        email_enabled: json.email_enabled === true,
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

/** The owner's e-mail switch; the answer is the whole state again. */
export async function saveWeeklyDigestEmail(bizId: string, emailEnabled: boolean): Promise<WeeklyDigestAnswer> {
    const json = await onBusiness(bizId, () => apiRequest<unknown>(ENDPOINT, {
        method: 'PUT', body: JSON.stringify({ email_enabled: emailEnabled }), headers: bizHeaders(bizId),
    }));
    return parseAnswer(json, 'saved');
}

/**
 * «↑ 12%», «↓ 5%», «→ 0%» against the week before; «—» when that week had nothing to compare with. Neutral on purpose:
 * fewer no-shows is good, fewer visits is not, so the screen never colours it.
 */
export function changeText(change: number | null, locale: Locale): string {
    if (change === null) return '—';
    const value = `${formatNumber(Math.abs(change), locale, 0)}%`;
    if (change > 0) return `↑ ${value}`;
    if (change < 0) return `↓ ${value}`;
    return `→ ${value}`;
}

/** The hint under a number: «↑ 12% к прошлой неделе», or «— нет данных за прошлую неделю». */
export function changeHint(row: DigestMetric, t: Translate): string {
    return row.change_pct === null
        ? t('reports.digest.noPrevious')
        : t('reports.digest.vsPrevious', { change: changeText(row.change_pct, t.locale) });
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
