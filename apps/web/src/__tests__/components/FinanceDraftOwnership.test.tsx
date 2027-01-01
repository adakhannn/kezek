/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useFinanceDraft } from '@/app/staff/finance/hooks/useFinanceDraft';
import { useFinanceMutations } from '@/app/staff/finance/hooks/useFinanceMutations';
import { StaffSelectionProvider } from '@/app/staff/staffSelectionContext';
import type { FinanceData } from '@/app/staff/finance/hooks/useFinanceData';
import { CertificateRefusal, type FinanceTransport } from '@/app/staff/finance/services/financeDraftSession';
import type { Shift, ShiftItem } from '@/app/staff/finance/types';

const mockQueryClient = { invalidateQueries: jest.fn().mockResolvedValue(undefined), setQueryData: jest.fn() };
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('@/app/staff/finance/hooks/useFinanceData', () => ({ fetchFinanceData: jest.fn() }));
const item: ShiftItem = { id: '22222222-2222-4222-8222-222222222222', clientName: 'Original', serviceAmount: 100, consumablesAmount: 0 };
const shift = { id: '11111111-1111-4111-8111-111111111111', ledger_revision: 7, status: 'open' } as Shift;
const data = { shift, items: [item] } as FinanceData;
const prepare = (items: ShiftItem[]) => items;
function transport(): jest.Mocked<FinanceTransport> {
    return { load: jest.fn(), save: jest.fn(), close: jest.fn(), open: jest.fn(), certificate: jest.fn() };
}
afterEach(() => jest.restoreAllMocks());

test('a response from the previous staff/date session cannot mutate the newly selected draft', async () => {
    const a = transport(), b = transport(); let resolve!: (result: unknown) => void;
    a.save.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const { result, rerender } = renderHook(({ api, snapshot }) => useFinanceDraft(api, snapshot, prepare), {
        initialProps: { api: a, snapshot: data },
    });
    let pending!: Promise<void>;
    await act(async () => { result.current.session.setItems([{ ...item, clientName: 'A draft' }]); pending = result.current.session.save(); });
    rerender({ api: b, snapshot: { ...data, shift: { ...shift, id: '33333333-3333-4333-8333-333333333333' }, items: [{ ...item, clientName: 'B data' }] } });
    await act(async () => { resolve({ shiftId: shift.id, revision: 8, items: [{ ...item, clientName: 'A saved' }] }); await pending; });
    expect(result.current.state.items[0].clientName).toBe('B data');
    expect(result.current.state.shift?.id).toBe('33333333-3333-4333-8333-333333333333');
    expect(b.save).not.toHaveBeenCalled();
});

test('changing labels/preparation does not recreate or silently discard an existing draft', () => {
    const api = transport();
    const { result, rerender } = renderHook(({ prepareItems }) => useFinanceDraft(api, data, prepareItems), { initialProps: { prepareItems: prepare } });
    const session = result.current.session;
    act(() => session.setItems([{ ...item, clientName: 'Unsaved' }]));
    rerender({ prepareItems: items => items.filter(entry => entry.serviceAmount > 0) });
    expect(result.current.session).toBe(session);
    expect(result.current.state.items[0].clientName).toBe('Unsaved');
});

test('HTTP transport sends the captured snapshot unchanged and keeps its original scope after navigation', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200,
        json: async () => ({ ok: true, data: { shiftId: shift.id, revision: 8, items: [item] } }) });
    global.fetch = mockFetch;
    const { result, rerender } = renderHook(({ staffId, date }) => useFinanceMutations({ staffId, date }), {
        initialProps: { staffId: 'staff-a', date: new Date('2026-11-10T12:00:00+06:00') },
    });
    const original = result.current;
    rerender({ staffId: 'staff-b', date: new Date('2026-11-11T12:00:00+06:00') });
    const receipt = await original.save([item], { expectedShiftId: shift.id, expectedRevision: 7 });
    expect(receipt.revision).toBe(8);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({ staffId: 'staff-a', shiftDate: '2026-11-10', expectedShiftId: shift.id, expectedRevision: 7 });
    expect(mockFetch).toHaveBeenCalledTimes(1);
});

test('B-139: the payment method and the tip chosen in the form reach the save and the close', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { shiftId: shift.id, revision: 8, items: [item], shift } }) });
    global.fetch = mockFetch;
    const { result } = renderHook(() => useFinanceMutations({ date: null }));
    const lines: ShiftItem[] = [{ ...item, paymentMethod: 'card', tipAmount: 50 }, { ...item, id: undefined, paymentMethod: 'package' }];
    const version = { expectedShiftId: shift.id, expectedRevision: 7 };
    await result.current.save(lines, version);
    await result.current.close(lines, version);
    for (const [, request] of mockFetch.mock.calls) {
        const { items } = JSON.parse(request.body);
        expect(items[0]).toMatchObject({ paymentMethod: 'card', tipAmount: 50 });
        // The server's own mark of a package visit is not a choice of the form.
        expect(items[1]).not.toHaveProperty('paymentMethod');
        expect(items[1]).toMatchObject({ tipAmount: 0 });
    }
});

test('a refused certificate is told from a conflict of the shift', async () => {
    const answer = (status: number, details?: unknown) => ({ ok: false, status, json: async () => ({ ok: false, error: 'conflict', message: 'Слова сервера', details }) });
    global.fetch = jest.fn().mockResolvedValueOnce(answer(409, { code: 'CERTIFICATE_EXPIRED' })).mockResolvedValueOnce(answer(404)).mockResolvedValueOnce(answer(409, { code: 'SHIFT_STALE' }));
    const { result } = renderHook(() => useFinanceMutations({ staffId: 'staff-a', date: null }));
    const version = { expectedShiftId: shift.id, expectedRevision: 7 };
    await expect(result.current.certificate(item.id!, '7KQM2X9DVT4B', version)).rejects.toBeInstanceOf(CertificateRefusal);
    await expect(result.current.certificate(item.id!, '7KQM2X9DVT4B', version)).rejects.toBeInstanceOf(CertificateRefusal);
    await expect(result.current.certificate(item.id!, '7KQM2X9DVT4B', version)).rejects.toMatchObject({ status: 409 });
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({ itemId: item.id, code: '7KQM2X9DVT4B', expectedRevision: 7, staffId: 'staff-a' });
});

test('HTTP 409 is surfaced with its status and never retried or rebased by the transport', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: false, status: 409,
        json: async () => ({ ok: false, error: 'validation', message: 'Snapshot changed' }) });
    global.fetch = mockFetch;
    const { result } = renderHook(() => useFinanceMutations({ date: new Date('2026-11-10T12:00:00+06:00') }));
    await expect(result.current.save([item], { expectedShiftId: shift.id, expectedRevision: 7 })).rejects.toMatchObject({ status: 409, message: 'Snapshot changed' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
});


test('default today transport sends snapshot calendar date, not the current browser day, and Close excludes internal metadata', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { shiftId: shift.id, revision: 8, items: [item], shift } }) });
    global.fetch = mockFetch;
    const { result } = renderHook(() => useFinanceMutations({ staffId: 'staff-a', date: null }));
    const version = { expectedShiftId: shift.id, expectedRevision: 7, calendarDate: '2026-11-09' };
    await result.current.save([item], version); await result.current.close([item], version);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({ shiftDate: '2026-11-09', expectedRevision: 7 });
    expect(mockFetch.mock.calls[1][0]).toBe('/api/dashboard/staff/staff-a/shift/close?date=2026-11-09');
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).not.toHaveProperty('calendarDate');
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).not.toHaveProperty('shiftDate');
});

// ARCH-02: a master of several businesses. Own-shift requests name the card shown in this tab, and
// the transport identity (and with it the draft session) survives re-renders inside the provider.
test('own-shift requests carry the card on screen; manager mode does not; the transport stays the same', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { shiftId: shift.id, revision: 8, items: [item], shift } }) });
    global.fetch = mockFetch;
    const wrapper = ({ children }: { children: React.ReactNode }) => <StaffSelectionProvider staffId="card-b">{children}</StaffSelectionProvider>;
    const own = renderHook(() => useFinanceMutations({ date: null }), { wrapper });
    const first = own.result.current;
    own.rerender();
    expect(own.result.current).toBe(first);

    const version = { expectedShiftId: shift.id, expectedRevision: 7, calendarDate: '2026-11-09' };
    await first.open(); await first.save([item], version); await first.close([item], version);
    for (const [, init] of mockFetch.mock.calls) expect(init.headers).toMatchObject({ 'x-kezek-staff-id': 'card-b' });

    mockFetch.mockClear();
    const manager = renderHook(() => useFinanceMutations({ staffId: 'staff-a', date: null }), { wrapper });
    await manager.result.current.save([item], version);
    expect(mockFetch.mock.calls[0][1].headers).not.toHaveProperty('x-kezek-staff-id');
});

test('a master opens the shift without a position; it is read and sent only when the business asks for it', async () => {
    const getCurrentPosition = jest.fn((done: PositionCallback) => done({ coords: { latitude: 40.5, longitude: 72.8, accuracy: 20 } } as GeolocationPosition));
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const opened = { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) };
    const mockFetch = jest.fn().mockResolvedValue(opened);
    global.fetch = mockFetch;
    const { result } = renderHook(() => useFinanceMutations({ date: null }));
    await result.current.open('2026-11-10');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][1].body).toBeUndefined();
    expect(getCurrentPosition).not.toHaveBeenCalled();

    mockFetch.mockClear();
    mockFetch.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ ok: false, error: 'location_required', message: 'Where are you?' }) });
    await result.current.open('2026-11-10');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ lat: 40.5, lon: 72.8, accuracy: 20 });
});
