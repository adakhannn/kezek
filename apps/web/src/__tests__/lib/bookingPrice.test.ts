import { agreedPrice } from '@/lib/bookingPrice';

test('a booking keeps its own price; an older one follows the price list (W-025)', () => {
    const list = { price_from: 900, price_to: 1000 };
    expect(agreedPrice({ price_from: 500, price_to: 700 }, list)).toEqual({ price_from: 500, price_to: 700 });
    expect(agreedPrice({ price_from: 0, price_to: 0 }, list)).toEqual({ price_from: 0, price_to: 0 });
    expect(agreedPrice({ price_from: null, price_to: null }, list)).toEqual(list);
    expect(agreedPrice(null, null)).toEqual({ price_from: null, price_to: null });
});
