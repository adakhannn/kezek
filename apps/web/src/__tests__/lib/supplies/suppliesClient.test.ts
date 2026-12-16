import {
    addSupplyItem,
    alsoNeedSupplyItem,
    editSupplyItem,
    fetchSuppliesBoard,
    fetchSupplyHistory,
    fetchSupplyRound,
    finishSupplyRound,
    setSupplyItemStatus,
    startSupplyRound,
    stopSupplyRound,
    suggestSupplyNames,
    updateSupplyRound,
    updateSupplySettings,
} from '@/lib/supplies/suppliesClient';

const fetchMock = jest.fn(async (...args: [string, RequestInit?]) => {
    void args;
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { names: ['Перчатки'] } }), headers: { get: () => null } } as unknown as Response;
});

beforeEach(() => {
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
});

const call = (index = 0) => {
    const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit | undefined];
    return { url, method: init?.method ?? 'GET', headers: init?.headers, body: init?.body ? JSON.parse(String(init.body)) : undefined };
};

const staff = { kind: 'staff' as const, staffId: 'staff-1' };
const manager = { kind: 'manager' as const };

test('the master reads and writes as the chosen card (X-Kezek-Staff-Id)', async () => {
    await fetchSuppliesBoard(staff, 'b 1');
    expect(call()).toEqual({ url: '/api/staff/me/supplies?branchId=b%201', method: 'GET', headers: { 'x-kezek-staff-id': 'staff-1' }, body: undefined });
    await addSupplyItem(staff, { branchId: 'b1', name: 'Лак', urgency: 'out' });
    expect(call(1)).toEqual({ url: '/api/staff/me/supplies/items', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-kezek-staff-id': 'staff-1' }, body: { branchId: 'b1', name: 'Лак', urgency: 'out' } });
    await editSupplyItem(staff, 'i1', { qty: null });
    expect(call(2)).toMatchObject({ url: '/api/staff/me/supplies/items/i1', method: 'PATCH', body: { qty: null } });
    await setSupplyItemStatus(staff, 'i1', 'removed', 'op-1');
    expect(call(3)).toMatchObject({ url: '/api/staff/me/supplies/items/i1/status', method: 'POST', body: { status: 'removed', clientOpId: 'op-1' } });
    await alsoNeedSupplyItem(staff, 'i1', 'none');
    expect(call(4)).toMatchObject({ url: '/api/staff/me/supplies/items/i1/also', method: 'POST', body: {} });
    expect(await suggestSupplyNames(staff, 'b1', 'пер')).toEqual(['Перчатки']);
    expect(call(5).url).toBe('/api/staff/me/supplies/suggest?branchId=b1&q=%D0%BF%D0%B5%D1%80');
});

test('a status mark gets a fresh client op id by default', async () => {
    await setSupplyItemStatus(manager, 'i1', 'bought');
    await setSupplyItemStatus(manager, 'i1', 'bought');
    expect(call(0).body.clientOpId).toEqual(expect.any(String));
    expect(call(0).body.clientOpId).not.toBe(call(1).body.clientOpId);
});

test('the manager routes of the current business', async () => {
    await fetchSuppliesBoard(manager, null);
    expect(call()).toMatchObject({ url: '/api/dashboard/supplies', method: 'GET', headers: undefined });
    await alsoNeedSupplyItem(manager, 'i1', 'out');
    expect(call(1)).toMatchObject({ url: '/api/dashboard/supplies/items/i1/also', body: { urgency: 'out' } });
    await updateSupplyRound({ branchId: 'b1', roundId: 'r1', plannedDate: null });
    expect(call(2)).toMatchObject({ url: '/api/dashboard/supplies/round', method: 'PATCH', body: { branchId: 'b1', roundId: 'r1', plannedDate: null } });
    await startSupplyRound({ branchId: 'b1', roundId: 'r1' });
    expect(call(3)).toMatchObject({ url: '/api/dashboard/supplies/round/start', method: 'POST' });
    await stopSupplyRound({ branchId: 'b1', roundId: 'r1' });
    expect(call(4)).toMatchObject({ url: '/api/dashboard/supplies/round/stop', method: 'POST' });
    await finishSupplyRound({ branchId: 'b1', roundId: 'r1', totalAmount: 100, nextDate: '2026-12-16' });
    expect(call(5)).toMatchObject({ url: '/api/dashboard/supplies/round/finish', body: { branchId: 'b1', roundId: 'r1', totalAmount: 100, nextDate: '2026-12-16' } });
    await updateSupplySettings({ staffCanAdd: false }, 'biz-1');
    expect(call(6)).toMatchObject({ url: '/api/dashboard/supplies/settings', method: 'PUT', headers: { 'x-kezek-biz-id': 'biz-1' }, body: { staffCanAdd: false } });
    await fetchSupplyHistory('b1', '2026-12-08T10:00:00.000Z');
    expect(call(7).url).toBe('/api/dashboard/supplies/history?branchId=b1&before=2026-12-08T10%3A00%3A00.000Z');
    await fetchSupplyRound('r1');
    expect(call(8).url).toBe('/api/dashboard/supplies/history/r1');
});
