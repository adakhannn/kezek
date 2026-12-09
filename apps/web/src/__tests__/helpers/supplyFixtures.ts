import type { SupplyBoardResponse, SupplyItem } from '@shared-client/supplies';

/** Fixtures of the site's «Закупки» tests. */

export const supplyItem = (patch: Partial<SupplyItem> = {}): SupplyItem => ({
    id: 'i1', roundId: 'r1', name: 'Перчатки', qty: null, note: null, urgency: 'none', status: 'pending',
    createdByName: 'Айгерим', createdByFormer: false, createdByKind: 'staff', isOwn: false, requestersCount: 1,
    addedWhileShopping: false, carried: false, markedByName: null, markedAt: null, createdAt: '2026-12-09T05:00:00.000Z',
    ...patch,
});

export function supplyBoard(patch: Partial<SupplyBoardResponse['board']> = {}, response: Partial<Omit<SupplyBoardResponse, 'board'>> = {}): SupplyBoardResponse {
    return {
        branches: [{ id: 'b1', name: 'Центр', isActive: true }],
        branchId: 'b1',
        ...response,
        board: {
            round: {
                id: 'r1', branchId: 'b1', status: 'open', plannedDate: '2026-12-18', note: null, startedAt: null, finishedAt: null,
                totalAmount: null, suggestedNextDate: null,
            },
            items: [],
            settings: { staffCanAdd: true, notifyOut: true, notifyReminders: true },
            canManage: false,
            canAdd: true,
            today: '2026-12-09',
            timeZone: 'Asia/Bishkek',
            ...patch,
        },
    };
}

export type Reply = { status: number; body: unknown; headers?: Record<string, string> };

export const okReply = (data: unknown, status = 200): Reply => ({ status, body: { ok: true, data } });
export const failReply = (status: number, error: string, details?: unknown, message = ''): Reply => ({ status, body: { ok: false, error, message, details } });

/** A fetch mock answering from a queue (`fallback` when it is empty); calls are kept for assertions. */
export function queuedFetch(fallback: () => Reply) {
    const replies: Reply[] = [];
    const mock = jest.fn(async (url: string, init?: RequestInit) => {
        void url; void init;
        const reply = replies.shift() ?? fallback();
        return {
            ok: reply.status < 400, status: reply.status, json: async () => reply.body,
            headers: { get: (name: string) => reply.headers?.[name] ?? null },
        } as unknown as Response;
    });
    return { mock, replies };
}

/** The method, URL and JSON body of every call of a fetch mock. */
export function fetchCalls(mock: jest.Mock): { url: string; method: string; body: unknown }[] {
    return mock.mock.calls.map(([url, init]: [string, RequestInit | undefined]) => ({
        url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }));
}
