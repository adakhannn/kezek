/**
 * Supplies («Закупки»): a per-branch shopping list of salon supplies with a planned purchase date
 * (supplies CONTRACT §4). The HTTP shapes shared by the website, the app and tests. Pure types,
 * constants and guards; no runtime dependencies. The server maps the snake_case RPC results to these
 * camelCase shapes (apps/web/src/lib/supplies/suppliesMappers.ts).
 */

export const SUPPLY_URGENCIES = ['out', 'low', 'none'] as const;
/** `out` «Закончилось», `low` «Заканчивается», `none` no mark. Sort order is this order. */
export type SupplyUrgency = (typeof SUPPLY_URGENCIES)[number];

export const SUPPLY_ITEM_STATUSES = ['pending', 'bought', 'not_found', 'removed', 'carried'] as const;
/** `carried`: moved on to the next round when the round was finished (history only). */
export type SupplyItemStatus = (typeof SUPPLY_ITEM_STATUSES)[number];

/** The statuses a client may set (POST …/items/[id]/status). Masters: `removed` / `pending` on own items only. */
export const SUPPLY_SETTABLE_STATUSES = ['pending', 'bought', 'not_found', 'removed'] as const;
export type SupplySettableStatus = (typeof SUPPLY_SETTABLE_STATUSES)[number];

export const SUPPLY_ROUND_STATUSES = ['open', 'shopping', 'done'] as const;
export type SupplyRoundStatus = (typeof SUPPLY_ROUND_STATUSES)[number];

export const SUPPLY_ERROR_CODES = [
    'supply_duplicate', 'supply_limit', 'supply_add_disabled', 'supply_round_done', 'supply_branch_inactive',
    'supply_not_pending', 'supply_date_past', 'supply_empty', 'supply_not_shopping', 'supply_busy',
] as const;
export type SupplyErrorCode = (typeof SUPPLY_ERROR_CODES)[number];

export function isSupplyErrorCode(value: unknown): value is SupplyErrorCode {
    return typeof value === 'string' && (SUPPLY_ERROR_CODES as readonly string[]).includes(value);
}

export const SUPPLY_PUSH_EVENTS = ['items_out', 'reminder_staff', 'reminder_managers', 'overdue'] as const;
export type SupplyPushEvent = (typeof SUPPLY_PUSH_EVENTS)[number];

/** Field limits (SPEC §1, §5); the server is the source of truth, clients use them for inputs. */
export const SUPPLY_LIMITS = {
    nameMax: 80,
    qtyMax: 30,
    noteMax: 200,
    pendingItemsMax: 200,
    totalAmountMax: 10_000_000,
    suggestionsMax: 8,
} as const;

export type SupplyItem = {
    id: string;
    roundId: string;
    name: string;
    qty: string | null;
    note: string | null;
    urgency: SupplyUrgency;
    status: SupplyItemStatus;
    /** Author's display name; null when unknown. */
    createdByName: string | null;
    /** The author's staff card was deleted or deactivated: show «бывший сотрудник». */
    createdByFormer: boolean;
    createdByKind: 'staff' | 'manager';
    /** The current user (or the master's card) added it. */
    isOwn: boolean;
    /** Includes the author («просили 2 человека» when 2). */
    requestersCount: number;
    /** Added while the round was `shopping`: «добавлено сейчас». */
    addedWhileShopping: boolean;
    /** Carried over from the previous round: «перенесено». */
    carried: boolean;
    markedByName: string | null;
    /** ISO instant of the last status mark. */
    markedAt: string | null;
    /** ISO instant. */
    createdAt: string;
};

export type SupplyRound = {
    /** null until the first write creates the branch's current round (the board read never writes). */
    id: string | null;
    branchId: string;
    status: SupplyRoundStatus;
    /** YYYY-MM-DD, business-local; null = «дата не назначена». */
    plannedDate: string | null;
    note: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    /** KGS; history only, optional. */
    totalAmount: number | null;
    /** YYYY-MM-DD proposed for the next round at finish. */
    suggestedNextDate: string | null;
};

export type SupplySettings = {
    staffCanAdd: boolean;
    notifyOut: boolean;
    notifyReminders: boolean;
};

export type SupplyBoard = {
    round: SupplyRound;
    /** Sorted by urgency (`out`, `low`, `none`), then name. Current round only. */
    items: SupplyItem[];
    settings: SupplySettings;
    canManage: boolean;
    canAdd: boolean;
    /** YYYY-MM-DD, business-local. */
    today: string;
    timeZone: string;
};

export type SupplyBranch = { id: string; name: string; isActive: boolean };

/** GET /api/dashboard/supplies and GET /api/staff/me/supplies. */
export type SupplyBoardResponse = {
    branches: SupplyBranch[];
    branchId: string;
    board: SupplyBoard;
};

export type SupplyHistoryRound = SupplyRound & {
    id: string;
    finishedByName: string | null;
    boughtCount: number;
    carriedCount: number;
    removedCount: number;
};

/** GET …/history */
export type SupplyHistoryResponse = { rounds: SupplyHistoryRound[]; hasMore: boolean };

/** GET …/history/[roundId] */
export type SupplyRoundDetail = { round: SupplyHistoryRound; items: SupplyItem[] };

export type SupplyAddItemBody = {
    branchId: string;
    name: string;
    qty?: string | null;
    note?: string | null;
    urgency?: SupplyUrgency;
};

export type SupplyEditItemBody = {
    name?: string;
    qty?: string | null;
    note?: string | null;
    urgency?: SupplyUrgency;
};

export type SupplySetStatusBody = {
    status: SupplySettableStatus;
    /** Required; a UUID generated on the client once per mark, reused on retries and offline replays. */
    clientOpId: string;
};

export type SupplySetStatusResult = { item: SupplyItem; replayed: boolean };

export type SupplyAlsoNeedBody = { urgency?: SupplyUrgency };

export type SupplyUpdateRoundBody = {
    branchId: string;
    /** The round the user saw (optional): a finished one answers 409 supply_round_done instead of changing the next. */
    roundId?: string;
    /** Omit to keep; null clears. */
    plannedDate?: string | null;
    note?: string | null;
};

export type SupplyRoundActionBody = { branchId: string; roundId: string };

export type SupplyFinishBody = SupplyRoundActionBody & {
    totalAmount?: number | null;
    /** Omit or null = «дата не назначена». */
    nextDate?: string | null;
};

export type SupplyFinishResult = {
    finishedRound: SupplyHistoryRound;
    /** The new current round. */
    round: SupplyRound;
    carried: number;
    /** A retried finish of an already finished round. */
    repeat: boolean;
};

export type SupplySettingsBody = Partial<SupplySettings>;

/** GET …/suggest?q= */
export type SupplySuggestResponse = { names: string[] };

/** Push `content.data` (CONTRACT §5). `staffId` is the recipient's own card, master events only. */
export type SupplyPushData = {
    type: 'supplies';
    event: SupplyPushEvent;
    bizId: string;
    branchId: string;
    staffId?: string;
};

/** `details` of a 409 `supply_duplicate`: the pending item to offer «Тоже нужно» for. */
export type SupplyDuplicateDetails = { item: SupplyItem };
