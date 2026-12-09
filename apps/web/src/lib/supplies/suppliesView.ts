import {
    SUPPLY_LIMITS,
    SUPPLY_URGENCIES,
    type SupplyHistoryRound,
    type SupplyItem,
    type SupplyRoundStatus,
    type SupplyUrgency,
} from '@shared-client/supplies';
import { formatCalendarDayShort, formatVisitDate } from '@shared-client/visitFormat';

/**
 * Client-side view logic of the site's «Закупки» pages (supplies CONTRACT §3, §6; the same rules as the app's
 * apps/mobile/src/lib/supplies.ts and its screens): the fetch wrapper with Retry-After, when the feature is
 * hidden, the list order, item lines and actions, refusal texts, the amount of «Завершить закупку» and the
 * history lines. Pure: no React, no server imports.
 */

export type SuppliesT = (key: string, fallback?: string) => string;
export type SuppliesLocale = 'ru' | 'ky' | 'en';

export type SuppliesApiResult<T> =
    | { ok: true; status: number; data: T }
    | { ok: false; status: number; error: string; message: string; details: Record<string, unknown>; retryAfterMs: number | null };

export type SuppliesFailure = Extract<SuppliesApiResult<unknown>, { ok: false }>;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Seconds (or an HTTP date) of a Retry-After header as milliseconds, at most 10 minutes; null without one. */
export function retryAfterMs(raw: string | null | undefined, now = Date.now()): number | null {
    if (!raw) return null;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 600) * 1000;
    const at = Date.parse(raw);
    return Number.isFinite(at) ? Math.max(0, Math.min(at - now, 600_000)) : null;
}

/** Fetches a supplies route and returns its `{ ok, data }` / `{ ok: false, error, message, details }` answer. */
export async function suppliesFetch<T>(input: string, init?: RequestInit): Promise<SuppliesApiResult<T>> {
    let response: Response;
    try {
        response = await fetch(input, { cache: 'no-store', ...init });
    } catch {
        return { ok: false, status: 0, error: 'network', message: '', details: {}, retryAfterMs: null };
    }
    let payload: unknown = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    const body = isRecord(payload) ? payload : {};
    if (response.ok && body.ok === true) return { ok: true, status: response.status, data: body.data as T };
    return {
        ok: false,
        status: response.status,
        error: typeof body.error === 'string' ? body.error : 'internal',
        message: typeof body.message === 'string' ? body.message.trim() : '',
        details: isRecord(body.details) ? body.details : {},
        retryAfterMs: retryAfterMs(response.headers?.get?.('Retry-After') ?? null),
    };
}

/** JSON request init for a write. */
export function jsonInit(method: 'POST' | 'PUT' | 'PATCH', body: unknown, headers: Record<string, string> = {}): RequestInit {
    return { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

/**
 * The server does not have the feature (the app's suppliesUnavailable): 503 `service_unavailable`
 * (SUPPLIES_ENABLED off) or a 404 without the route. 503 `supply_busy` is a retry and 404 `not_found` a
 * real answer, so neither hides anything.
 */
export function suppliesHidden(result: { ok: boolean; status: number; error?: string }): boolean {
    if (result.ok) return false;
    if (result.status === 503) return result.error !== 'supply_busy';
    if (result.status === 404) return result.error !== 'not_found';
    return false;
}

export function fill(text: string, values: Record<string, string | number>): string {
    return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);
}

/** The plural form, the same rule as the app's pluralForm: ky always one, en one/many, ru one/few/many. */
export function pluralForm(count: number, locale: SuppliesLocale): 'one' | 'few' | 'many' {
    if (locale === 'ky') return 'one';
    if (locale === 'en') return count === 1 ? 'one' : 'many';
    const lastTwo = count % 100;
    const last = count % 10;
    if (lastTwo >= 11 && lastTwo <= 14) return 'many';
    if (last === 1) return 'one';
    if (last >= 2 && last <= 4) return 'few';
    return 'many';
}

/** `<key>.one|few|many` for `count`, with `{count}` filled in. */
export function plural(t: SuppliesT, locale: SuppliesLocale, key: string, count: number): string {
    return fill(t(`${key}.${pluralForm(count, locale)}`), { count });
}

const URGENCY_RANK: Record<SupplyUrgency, number> = { out: 0, low: 1, none: 2 };

export function urgencyRank(urgency: SupplyUrgency): number {
    return URGENCY_RANK[urgency] ?? SUPPLY_URGENCIES.length;
}

/**
 * The order of the list: urgency `out`, `low`, `none`, then the name (Russian collation) while shopping, or
 * the time it was added while the round is open.
 */
export function sortSupplyItems(items: readonly SupplyItem[], status: SupplyRoundStatus): SupplyItem[] {
    return [...items].sort((a, b) => {
        const byUrgency = urgencyRank(a.urgency) - urgencyRank(b.urgency);
        if (byUrgency !== 0) return byUrgency;
        if (status === 'shopping') {
            const byName = a.name.localeCompare(b.name, 'ru', { sensitivity: 'base' });
            if (byName !== 0) return byName;
        }
        return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    });
}

/** «Пт, 18 дек.» of a business day. */
export function suppliesDayLabel(date: string, locale: SuppliesLocale): string {
    return formatCalendarDayShort(date, locale) || date;
}

/** «Закупка: Пт, 18 дек.» or «Дата закупки не назначена». */
export function plannedTitle(date: string | null, t: SuppliesT, locale: SuppliesLocale): string {
    return date ? fill(t('supplies.plannedOn'), { date: suppliesDayLabel(date, locale) }) : t('supplies.noDate');
}

export function urgencyLabel(urgency: SupplyUrgency, t: SuppliesT): string {
    return t(urgency === 'out' ? 'supplies.urgency.out' : urgency === 'low' ? 'supplies.urgency.low' : 'supplies.urgency.none');
}

/** The second line of an item: quantity, who asked (and how many), then the note. */
export function supplyItemLines(item: SupplyItem, t: SuppliesT, locale: SuppliesLocale): string[] {
    const head: string[] = [];
    if (item.qty) head.push(item.qty);
    if (item.requestersCount > 1) head.push(plural(t, locale, 'supplies.requesters', item.requestersCount));
    else if (item.createdByFormer) head.push(t('supplies.formerStaff'));
    else if (item.createdByName) head.push(item.createdByName);
    const lines = head.length ? [head.join(' · ')] : [];
    if (item.note) lines.push(item.note);
    return lines;
}

export type SupplyItemAction = 'bought' | 'unmark' | 'not_found' | 'edit' | 'remove' | 'restore' | 'also';

/** What one viewer may do with one item (SPEC §2, the app's supplyItemActions). */
export function supplyItemActions(item: SupplyItem, viewer: { canManage: boolean; canAdd: boolean; readOnly?: boolean }): SupplyItemAction[] {
    if (viewer.readOnly || item.status === 'carried') return [];
    if (viewer.canManage) {
        switch (item.status) {
            case 'pending':
                return ['bought', 'not_found', 'edit', 'remove'];
            case 'bought':
            case 'not_found':
                return ['unmark', item.status === 'bought' ? 'not_found' : 'bought', 'remove'];
            case 'removed':
                return ['restore'];
            default:
                return [];
        }
    }
    // A master: own pending items (edit, remove) and their restore; «Тоже нужно» on someone else's pending one.
    if (!viewer.canAdd) return [];
    if (item.isOwn) {
        if (item.status === 'pending') return ['edit', 'remove'];
        if (item.status === 'removed') return ['restore'];
        return [];
    }
    return item.status === 'pending' ? ['also'] : [];
}

export const ACTION_KEY: Record<SupplyItemAction, string> = {
    bought: 'supplies.actions.bought',
    unmark: 'supplies.actions.unmark',
    not_found: 'supplies.actions.notFound',
    edit: 'supplies.actions.edit',
    remove: 'supplies.actions.remove',
    restore: 'supplies.actions.restore',
    also: 'supplies.actions.also',
};

/** The status an action sets (marks and remove/restore); null for edit and «Тоже нужно». */
export function actionStatus(action: SupplyItemAction): 'pending' | 'bought' | 'not_found' | 'removed' | null {
    switch (action) {
        case 'bought':
            return 'bought';
        case 'not_found':
            return 'not_found';
        case 'remove':
            return 'removed';
        case 'unmark':
        case 'restore':
            return 'pending';
        default:
            return null;
    }
}

/** The site's text for a refused supplies request (clients branch on `error`, never on `message`). */
export function suppliesErrorText(failure: Pick<SuppliesFailure, 'error' | 'message' | 'details'>, t: SuppliesT): string {
    const limit = typeof failure.details.limit === 'number' ? failure.details.limit : Number(failure.details.limit) || SUPPLY_LIMITS.pendingItemsMax;
    switch (failure.error) {
        case 'supply_duplicate':
            return t('supplies.error.duplicate');
        case 'supply_limit':
            return fill(t('supplies.error.limit'), { limit });
        case 'supply_add_disabled':
            return t('supplies.error.addDisabled');
        case 'supply_round_done':
            return t('supplies.error.roundDone');
        case 'supply_branch_inactive':
            return t('supplies.error.branchInactive');
        case 'supply_not_pending':
            return t('supplies.error.notPending');
        case 'supply_date_past':
            return t('supplies.error.datePast');
        case 'supply_empty':
            return t('supplies.error.empty');
        case 'supply_not_shopping':
            return t('supplies.error.notShopping');
        case 'supply_busy':
        case 'rate_limit':
            return t('supplies.error.busy');
        case 'forbidden':
            return t('supplies.error.forbidden');
        case 'not_found':
            return t('supplies.error.notFound');
        case 'validation':
            return failure.message || t('supplies.error.validation');
        default:
            return failure.message || t('supplies.error.failed');
    }
}

/** The pending item of a 409 `supply_duplicate` («Тоже нужно»), defensively read. */
export function duplicateItem(failure: Pick<SuppliesFailure, 'error' | 'details'>): SupplyItem | null {
    if (failure.error !== 'supply_duplicate') return null;
    const item = failure.details.item;
    return isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' ? (item as SupplyItem) : null;
}

/** A total amount in som: digits with an optional decimal part («1 250,50»); empty = not given. */
export function parseTotalAmount(text: string): number | null | 'invalid' {
    const value = text.replace(/\s/g, '').replace(',', '.');
    if (!value) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(value)) return 'invalid';
    const amount = Number(value);
    return amount <= SUPPLY_LIMITS.totalAmountMax ? amount : 'invalid';
}

/** The calendar day after `day` (YYYY-MM-DD): the earliest next purchase date at finish. */
export function nextDay(day: string): string {
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
}

/** «1 250 сом». */
export function formatAmount(amount: number, t: SuppliesT, locale: SuppliesLocale): string {
    const number = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 2 }).format(amount);
    return `${number} ${t('booking.currency')}`;
}

/** «Закупка 18 дек.» of a finished round with its counts and amount (the app's historyRoundLines). */
export function historyRoundLines(round: SupplyHistoryRound, t: SuppliesT, locale: SuppliesLocale, timeZone: string | null | undefined): { title: string; subtitle: string } {
    const finished = round.finishedAt ? formatVisitDate(round.finishedAt, locale, timeZone) : round.plannedDate ? suppliesDayLabel(round.plannedDate, locale) : t('supplies.noDate');
    const parts = [
        fill(t('manageSupplies.historyBought'), { count: round.boughtCount }),
        round.carriedCount ? fill(t('manageSupplies.historyCarried'), { count: round.carriedCount }) : null,
        round.removedCount ? fill(t('manageSupplies.historyRemoved'), { count: round.removedCount }) : null,
        round.totalAmount !== null ? formatAmount(round.totalAmount, t, locale) : null,
    ].filter((part): part is string => !!part);
    return { title: fill(t('manageSupplies.historyRound'), { date: finished }), subtitle: parts.join(' · ') };
}
