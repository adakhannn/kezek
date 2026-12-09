import { SUPPLY_URGENCIES, type SupplyItem, type SupplyRoundStatus, type SupplyUrgency } from '@shared-client/supplies';
import { formatCalendarDayShort } from '@shared-client/visitFormat';

import { translatePlural, type Translate } from '../i18n';

/**
 * Shared helpers of the «Закупки» screens (supplies CONTRACT §3, ARCH_REVIEW I7/I11): the `{ ok, data }`
 * envelope, the refusal of a failed request, when the feature is hidden, the checklist order and the
 * texts both the master's and the manager's screens draw.
 */

export type SuppliesEnvelope<T> = { ok?: boolean; data?: T; error?: string; message?: string };

/** A failed supplies request: HTTP status, the lower_snake `error` code, `details` and the server's text. */
export type SuppliesFailure = {
    status: number | null;
    code: string | null;
    details: Record<string, unknown>;
    message: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The refusal of a rejected request (ApiError carries the whole JSON body as `details`). */
export function suppliesFailure(error: unknown): SuppliesFailure {
    const status = isRecord(error) && typeof error.status === 'number' ? error.status : null;
    const body = isRecord(error) && isRecord(error.details) ? error.details : {};
    return {
        status,
        code: typeof body.error === 'string' ? body.error : null,
        details: isRecord(body.details) ? body.details : {},
        message: typeof body.message === 'string' && body.message.trim() ? body.message : null,
    };
}

/**
 * The server does not have the feature (ARCH_REVIEW I7): 503 `service_unavailable` (SUPPLIES_ENABLED off)
 * or 404 of an older server without the route. 503 `supply_busy` is a retry and 404 `not_found` a real
 * answer, so neither hides anything.
 */
export function suppliesUnavailable(error: unknown): boolean {
    const failure = suppliesFailure(error);
    if (failure.status === 503) return failure.code !== 'supply_busy';
    if (failure.status === 404) return failure.code !== 'not_found';
    return false;
}

/** Retry a read only when it may succeed: never for a hidden feature or a refusal. */
export function retrySuppliesRead(failureCount: number, error: unknown): boolean {
    if (suppliesUnavailable(error)) return false;
    const { status } = suppliesFailure(error);
    if (status !== null && status >= 400 && status < 500) return false;
    return failureCount < 2;
}

/** Seconds of a Retry-After header (ApiError keeps the Response), as milliseconds; null without one. */
export function retryAfterMs(error: unknown): number | null {
    const response = isRecord(error) ? (error.response as { headers?: { get?: (name: string) => string | null } } | undefined) : undefined;
    const raw = response?.headers?.get?.('Retry-After') ?? null;
    if (!raw) return null;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 600) * 1000;
    const at = Date.parse(raw);
    return Number.isFinite(at) ? Math.max(0, Math.min(at - Date.now(), 600_000)) : null;
}

const URGENCY_RANK: Record<SupplyUrgency, number> = { out: 0, low: 1, none: 2 };

export function urgencyRank(urgency: SupplyUrgency): number {
    return URGENCY_RANK[urgency] ?? SUPPLY_URGENCIES.length;
}

/**
 * The order of the list (ARCH_REVIEW I11): urgency `out`, `low`, `none`, then the name (Russian collation)
 * while shopping, or the time it was added while the round is open.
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

/** «Пт, 18 дек.» of a planned date, or «Дата не назначена». */
export function plannedDateText(date: string | null, t: Translate): string {
    if (!date) return t('supplies.noDate');
    return formatCalendarDayShort(date, t.locale) || date;
}

/** «Пт, 18 дек.» of any business day. */
export function suppliesDayLabel(date: string, t: Translate): string {
    return formatCalendarDayShort(date, t.locale) || date;
}

export function urgencyLabel(urgency: SupplyUrgency, t: Translate): string {
    return t(urgency === 'out' ? 'supplies.urgency.out' : urgency === 'low' ? 'supplies.urgency.low' : 'supplies.urgency.none');
}

/** The second line of an item: quantity, who asked (and how many), its marks. */
export function supplyItemLines(item: SupplyItem, t: Translate): string[] {
    const head: string[] = [];
    if (item.qty) head.push(item.qty);
    if (item.requestersCount > 1) head.push(translatePlural(t, 'supplies.requesters', item.requestersCount));
    else if (item.createdByFormer) head.push(t('supplies.formerStaff'));
    else if (item.createdByName) head.push(item.createdByName);
    const lines = head.length ? [head.join(' · ')] : [];
    if (item.note) lines.push(item.note);
    return lines;
}

/** The app's text for a refused supplies write (clients branch on `error`, never on `message`). */
export function suppliesErrorText(failure: SuppliesFailure, t: Translate): string {
    const num = (value: unknown, fallback: number) => (typeof value === 'number' ? value : Number(value) || fallback);
    switch (failure.code) {
        case 'supply_duplicate':
            return t('supplies.error.duplicate');
        case 'supply_limit':
            return t('supplies.error.limit', { limit: num(failure.details.limit, 200) });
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
            return t('supplies.error.busy');
        case 'forbidden':
            return t('supplies.error.forbidden');
        case 'not_found':
            return t('supplies.error.notFound');
        case 'validation':
            return failure.message ?? t('supplies.error.validation');
        default:
            return failure.message ?? t('supplies.error.failed');
    }
}

/** The pending item of a 409 `supply_duplicate` («Тоже нужно»), defensively read. */
export function duplicateItem(failure: SuppliesFailure): SupplyItem | null {
    if (failure.code !== 'supply_duplicate') return null;
    const item = failure.details.item;
    return isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' ? (item as SupplyItem) : null;
}
