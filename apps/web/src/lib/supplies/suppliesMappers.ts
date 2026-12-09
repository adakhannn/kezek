import {
    SUPPLY_ITEM_STATUSES,
    SUPPLY_ROUND_STATUSES,
    SUPPLY_URGENCIES,
    type SupplyBoardResponse,
    type SupplyBranch,
    type SupplyFinishResult,
    type SupplyHistoryResponse,
    type SupplyHistoryRound,
    type SupplyItem,
    type SupplyItemStatus,
    type SupplyRound,
    type SupplyRoundDetail,
    type SupplyRoundStatus,
    type SupplySetStatusResult,
    type SupplySettings,
    type SupplySuggestResponse,
    type SupplyUrgency,
} from '@shared-client/supplies';

/**
 * snake_case jsonb of the supplies RPCs (migration 20261225090100) -> the camelCase HTTP shapes of
 * @shared-client/supplies (supplies CONTRACT §3, §4). Every field is copied explicitly, so a column added in SQL
 * never leaks into the API by accident. A result that is not the expected object throws: the caller answers 500.
 */

type Json = Record<string, unknown>;

export class SupplyShapeError extends Error {
    constructor(what: string) {
        super(`Unexpected supplies result: ${what}`);
        this.name = 'SupplyShapeError';
    }
}

function rec(value: unknown, what: string): Json {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SupplyShapeError(what);
    return value as Json;
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function id(value: unknown, what: string): string {
    if (typeof value !== 'string' || !value) throw new SupplyShapeError(what);
    return value;
}

function strOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

function num(value: unknown): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
}

function numOrNull(value: unknown): number | null {
    if (value == null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
    throw new SupplyShapeError(what);
}

/** An ISO instant from PostgreSQL's jsonb timestamptz text, or null. */
function instant(value: unknown): string | null {
    if (typeof value !== 'string' || !value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function day(value: unknown): string | null {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function mapItem(value: unknown): SupplyItem {
    const row = rec(value, 'item');
    return {
        id: id(row.id, 'item.id'),
        roundId: id(row.round_id, 'item.round_id'),
        name: typeof row.name === 'string' ? row.name : '',
        qty: strOrNull(row.qty),
        note: strOrNull(row.note),
        urgency: oneOf<SupplyUrgency>(row.urgency, SUPPLY_URGENCIES, 'item.urgency'),
        status: oneOf<SupplyItemStatus>(row.status, SUPPLY_ITEM_STATUSES, 'item.status'),
        createdByName: strOrNull(row.created_by_name),
        createdByFormer: row.created_by_former === true,
        createdByKind: row.created_by_kind === 'staff' ? 'staff' : 'manager',
        isOwn: row.is_own === true,
        requestersCount: num(row.requesters_count),
        addedWhileShopping: row.added_while_shopping === true,
        carried: row.carried === true,
        markedByName: strOrNull(row.marked_by_name),
        markedAt: instant(row.marked_at),
        createdAt: instant(row.created_at) ?? '',
    };
}

export function mapRound(value: unknown): SupplyRound {
    const row = rec(value, 'round');
    return {
        id: row.id == null ? null : id(row.id, 'round.id'),
        branchId: id(row.branch_id, 'round.branch_id'),
        status: oneOf<SupplyRoundStatus>(row.status, SUPPLY_ROUND_STATUSES, 'round.status'),
        plannedDate: day(row.planned_date),
        note: strOrNull(row.note),
        startedAt: instant(row.started_at),
        finishedAt: instant(row.finished_at),
        totalAmount: numOrNull(row.total_amount),
        suggestedNextDate: day(row.suggested_next_date),
    };
}

export function mapHistoryRound(value: unknown): SupplyHistoryRound {
    const row = rec(value, 'history round');
    const round = mapRound(row);
    return {
        ...round,
        id: id(row.id, 'history round.id'),
        finishedByName: strOrNull(row.finished_by_name),
        boughtCount: num(row.bought_count),
        carriedCount: num(row.carried_count),
        removedCount: num(row.removed_count),
    };
}

export function mapSettings(value: unknown): SupplySettings {
    const row = rec(value, 'settings');
    return {
        staffCanAdd: row.staff_can_add !== false,
        notifyOut: row.notify_out !== false,
        notifyReminders: row.notify_reminders !== false,
    };
}

function mapBranch(value: unknown): SupplyBranch {
    const row = rec(value, 'branch');
    return { id: id(row.id, 'branch.id'), name: typeof row.name === 'string' ? row.name : '', isActive: row.is_active === true };
}

/**
 * supply_board -> GET …/supplies. `masterView`: a master sees only own removed items (others' removals are the
 * author's or a manager's business; CONTRACT P3 note 6).
 */
export function mapBoardResponse(value: unknown, options: { masterView?: boolean } = {}): SupplyBoardResponse {
    const row = rec(value, 'board');
    const items = list(row.items).map(mapItem).filter((item) => !options.masterView || item.status !== 'removed' || item.isOwn);
    return {
        branches: list(row.branches).map(mapBranch),
        branchId: id(row.branch_id, 'board.branch_id'),
        board: {
            round: mapRound(row.round),
            items,
            settings: mapSettings(row.settings),
            canManage: row.can_manage === true,
            canAdd: row.can_add === true,
            today: day(row.today) ?? '',
            timeZone: typeof row.time_zone === 'string' && row.time_zone ? row.time_zone : 'Asia/Bishkek',
        },
    };
}

/** {ok, item} of add / also / edit. */
export function mapItemResult(value: unknown): SupplyItem {
    return mapItem(rec(value, 'item result').item);
}

export function mapSetStatusResult(value: unknown): SupplySetStatusResult {
    const row = rec(value, 'status result');
    return { item: mapItem(row.item), replayed: row.replayed === true };
}

/** {ok, round} of update / start / stop. */
export function mapRoundResult(value: unknown): SupplyRound {
    return mapRound(rec(value, 'round result').round);
}

export function mapFinishResult(value: unknown): SupplyFinishResult {
    const row = rec(value, 'finish result');
    return {
        finishedRound: mapHistoryRound(row.finished_round),
        round: mapRound(row.round),
        carried: num(row.carried),
        repeat: row.repeat === true,
    };
}

export function mapHistory(value: unknown): SupplyHistoryResponse {
    const row = rec(value, 'history');
    return { rounds: list(row.rounds).map(mapHistoryRound), hasMore: row.has_more === true };
}

export function mapRoundDetail(value: unknown): SupplyRoundDetail {
    const row = rec(value, 'round detail');
    return { round: mapHistoryRound(row.round), items: list(row.items).map(mapItem) };
}

export function mapSuggest(value: unknown): SupplySuggestResponse {
    const row = rec(value, 'suggest');
    return { names: list(row.names).filter((name): name is string => typeof name === 'string') };
}

export function mapSettingsResult(value: unknown): SupplySettings {
    return mapSettings(rec(value, 'settings result').settings);
}

/** `details` of a refusal: SUPPLY_DUPLICATE {item}, SUPPLY_LIMIT {limit}; others none. */
export function mapRefusalDetails(code: string, payload: Json): Record<string, unknown> | undefined {
    if (code === 'SUPPLY_DUPLICATE') return { item: mapItem(payload.item) };
    if (code === 'SUPPLY_LIMIT') return { limit: num(payload.limit) };
    return undefined;
}
