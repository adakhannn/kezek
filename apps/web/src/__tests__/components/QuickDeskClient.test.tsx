/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useQuickDeskClient } from '@/app/dashboard/bookings/components/useQuickDeskClient';

const BIZ = '44444444-4444-4444-8444-444444444444';
const client = {id: 'known-client', full_name: 'Known Client', email: 'known@example.test', phone: null};
const lookupItem = (c: typeof client) => ({key: `a:${c.id}`, kind: 'account', name: c.full_name, email: c.email, phone: c.phone, visits: 1, lastVisitAt: null, accountId: c.id, isClient: true});
const guest = {key: 'p:+996555000111', kind: 'guest', name: 'Гуля', email: null, phone: '+996555000111', visits: 2, lastVisitAt: null, accountId: null, isClient: true};
const useHook = () => useQuickDeskClient(BIZ);
const translate = (_key: string, fallback: string) => fallback;
const originalFetch = global.fetch;
const response = (items: typeof client[], extra: unknown[] = []) => ({ok: true, json: async () => ({ok: true, items: [...items.map(lookupItem), ...extra]})}) as Response;
beforeEach(() => {jest.useFakeTimers(); global.fetch = jest.fn();});
afterEach(() => {jest.useRealTimers(); global.fetch = originalFetch;});
async function finishDebounce() {
    await act(async () => {jest.advanceTimersByTime(500);});
}

it('immediately invalidates a selected client when its query changes', async () => {
    jest.mocked(fetch).mockResolvedValue(response([client]));
    const {result} = renderHook(useHook);
    act(() => result.current.setClientMode('existing'));
    act(() => result.current.setSearchQ('known'));
    await finishDebounce();
    act(() => result.current.setSelectedClientId(client.id));
    expect(result.current.canSubmitClient).toBe(true);
    expect(result.current.getClientPayload(translate)).toEqual({ok: true, payload: {clientId: client.id, clientName: null, clientPhone: null}});
    act(() => result.current.setSearchQ('another'));
    expect(result.current.selectedClientId).toBe('');
    expect(result.current.foundUsers).toEqual([]);
    expect(result.current.canSubmitClient).toBe(false);
    expect(result.current.getClientPayload(translate).ok).toBe(false);
});

it('does not accept a fabricated or absent selection', async () => {
    jest.mocked(fetch).mockResolvedValue(response([]));
    const {result} = renderHook(useHook);
    act(() => result.current.setClientMode('existing'));
    act(() => result.current.setSearchQ('none'));
    await finishDebounce();
    act(() => result.current.setSelectedClientId(client.id));
    expect(result.current.canSubmitClient).toBe(false);
    expect(result.current.getClientPayload(translate).ok).toBe(false);
});

it('ignores a slow response from the previous query even if the transport ignores abort', async () => {
    let finishOld!: (value: Response) => void;
    jest.mocked(fetch).mockReturnValueOnce(new Promise(resolve => {finishOld = resolve;})).mockResolvedValueOnce(response([]));
    const {result} = renderHook(useHook);
    act(() => result.current.setClientMode('existing'));
    act(() => result.current.setSearchQ('old'));
    await finishDebounce();
    act(() => result.current.setSearchQ('new'));
    await finishDebounce();
    await act(async () => {finishOld(response([client]));});
    expect(result.current.foundUsers).toEqual([]);
    expect(result.current.searchLoading).toBe(false);
    expect((jest.mocked(fetch).mock.calls[0][1]?.signal as AbortSignal).aborted).toBe(true);
});

it('clears client state and ignores a late response when leaving search mode', async () => {
    let finishOld!: (value: Response) => void;
    jest.mocked(fetch).mockReturnValue(new Promise(resolve => {finishOld = resolve;}));
    const {result} = renderHook(useHook);
    act(() => result.current.setClientMode('existing'));
    act(() => result.current.setSearchQ('known'));
    await finishDebounce();
    act(() => result.current.setClientMode('none'));
    await act(async () => {finishOld(response([client]));});
    expect(result.current.foundUsers).toEqual([]);
    expect(result.current.searchQ).toBe('');
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.getClientPayload(translate)).toEqual({ok: true, payload: {clientId: null, clientName: null, clientPhone: null}});
});

it('searches the business\'s clients with the business id; a guest fills the name and phone of the booking', async () => {
    jest.mocked(fetch).mockResolvedValue(response([], [guest]));
    const {result} = renderHook(useHook);
    act(() => result.current.setClientMode('existing'));
    act(() => result.current.setSearchQ('Гуля'));
    await finishDebounce();
    expect(jest.mocked(fetch).mock.calls[0][0]).toBe('/api/dashboard/clients/lookup');
    expect(JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body))).toEqual({bizId: BIZ, q: 'Гуля'});
    act(() => result.current.setSelectedClientId(guest.key));
    expect(result.current.getClientPayload(translate)).toEqual({ok: true, payload: {clientId: null, clientName: 'Гуля', clientPhone: '+996555000111'}});
});
