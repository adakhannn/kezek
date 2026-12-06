import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { isShiftPricingChanged, refreshPricesAfterRefusedClose, resaveShiftLedger } from '@/lib/staffShift/refreshShiftPrices';

jest.mock('@/lib/log', () => ({ logError: jest.fn() }));
const { logError } = jest.requireMock('@/lib/log');

const shift = { id: 'shift-1', staff_id: 'staff-1', biz_id: 'biz-1', shift_date: '2026-12-07', status: 'open', ledger_revision: 4 };
const items = [
    { id: 'item-1', client_name: 'A', service_name: 'Cut', service_amount: '900', consumables_amount: '100', tip_amount: '50', payment_method: 'card', booking_id: 'booking-1' },
    { id: 'item-2', client_name: null, service_name: null, service_amount: null, consumables_amount: null, tip_amount: null, payment_method: null, booking_id: null },
];
const snapshot = { shift, items } as never;

describe('refreshShiftPrices (P2-9)', () => {
    beforeEach(() => jest.clearAllMocks());

    test('recognises the pricing refusal only', () => {
        expect(isShiftPricingChanged({ message: 'SHIFT_PRICING_CHANGED' })).toBe(true);
        expect(isShiftPricingChanged({ message: 'SHIFT_CHANGED' })).toBe(false);
        expect(isShiftPricingChanged(null)).toBe(false);
    });

    test('re-saves the saved ledger unchanged, with the saved revision and shift', async () => {
        const client = { rpc: jest.fn().mockResolvedValue({ data: { ok: true }, error: null }) };
        await resaveShiftLedger(client as never, snapshot, 'actor-1');
        expect(client.rpc).toHaveBeenCalledWith('save_staff_shift_command', {
            p_staff_id: 'staff-1', p_biz_id: 'biz-1', p_shift_date: '2026-12-07',
            p_items: [
                { id: 'item-1', clientName: 'A', serviceName: 'Cut', serviceAmount: 900, consumablesAmount: 100, tipAmount: 50, paymentMethod: 'card', bookingId: 'booking-1' },
                { id: 'item-2', clientName: null, serviceName: null, serviceAmount: 0, consumablesAmount: 0, tipAmount: 0, paymentMethod: 'cash', bookingId: null },
            ],
            p_actor_id: 'actor-1', p_allow_create: false, p_expected_revision: 4, p_expected_shift_id: 'shift-1',
        });
    });

    test('answers 409 with the price-change message; a failed re-save is logged, not returned', async () => {
        const client = { rpc: jest.fn().mockResolvedValue({ data: null, error: { code: '40001', message: 'SHIFT_CHANGED' } }) };
        const result = await refreshPricesAfterRefusedClose(client as never, snapshot, 'actor-1', 'Scope');
        expect(result).toEqual({ ok: false, statusCode: 409, errorType: 'validation', message: serverStaffRu['server.staff.shiftPricingChanged'] });
        expect(logError).toHaveBeenCalledWith('Scope', expect.any(String), expect.objectContaining({ message: 'SHIFT_CHANGED' }));
    });
});
