import type { SupplyBoard, SupplyBoardResponse, SupplyItem, SupplyRound } from '@shared-client/supplies';

/** Builders of «Закупки» HTTP shapes (packages/shared-client/src/supplies.ts) for the app's tests. */

export function supplyItem(overrides: Partial<SupplyItem> = {}): SupplyItem {
    return {
        id: 'item-1',
        roundId: 'round-1',
        name: 'Перчатки',
        qty: null,
        note: null,
        urgency: 'none',
        status: 'pending',
        createdByName: 'Айбек',
        createdByFormer: false,
        createdByKind: 'staff',
        isOwn: false,
        requestersCount: 1,
        addedWhileShopping: false,
        carried: false,
        markedByName: null,
        markedAt: null,
        createdAt: '2026-12-08T05:00:00Z',
        ...overrides,
    };
}

export function supplyRound(overrides: Partial<SupplyRound> = {}): SupplyRound {
    return {
        id: 'round-1',
        branchId: 'branch-1',
        status: 'open',
        plannedDate: '2026-12-18',
        note: null,
        startedAt: null,
        finishedAt: null,
        totalAmount: null,
        suggestedNextDate: '2026-12-25',
        ...overrides,
    };
}

export function supplyBoard(overrides: Partial<SupplyBoard> = {}): SupplyBoard {
    return {
        round: supplyRound(),
        items: [],
        settings: { staffCanAdd: true, notifyOut: true, notifyReminders: true },
        canManage: false,
        canAdd: true,
        today: '2026-12-09',
        timeZone: 'Asia/Bishkek',
        ...overrides,
    };
}

export function boardResponse(board: Partial<SupplyBoard> = {}, branches: SupplyBoardResponse['branches'] = [{ id: 'branch-1', name: 'Центр', isActive: true }], branchId = 'branch-1'): SupplyBoardResponse {
    return { branches, branchId, board: supplyBoard({ ...board, round: board.round ?? supplyRound({ branchId }) }) };
}

/** An ApiError-like rejection: `details` is the whole JSON body. */
export function httpError(status: number, error: string, details: Record<string, unknown> = {}, message = 'server text') {
    return Object.assign(new Error(message), { status, details: { ok: false, error, message, details } });
}
