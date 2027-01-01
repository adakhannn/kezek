import type { Booking, ServiceName } from '../types';

const toPrice = (value: unknown): number | null => {
    if (value == null || value === '') return null;
    const price = Number(value);
    return Number.isFinite(price) ? price : null;
};

/**
 * The price a service fills in, by the one catalog rule (private.booking_catalog_amount; the app has the same in
 * addClientPicks.ts): the middle of price_from..price_to when both are set, else whichever is set. Null: no price to offer.
 */
export function servicePrice(service: Pick<ServiceName, 'price_from' | 'price_to'>): number | null {
    const from = toPrice(service.price_from);
    const to = toPrice(service.price_to);
    const price = from != null && to != null ? Math.round(((from + to) / 2) * 100) / 100 : from ?? to;
    return price != null && price > 0 ? price : null;
}

/** The price of a whole booking, all its services, as the server counted it. */
export function bookingPrice(booking: Booking): number | null {
    return booking.catalog_amount && booking.catalog_amount > 0 ? booking.catalog_amount : null;
}

/** The sum of the chosen services; null when none of them has a price, so that a typed amount stays. */
export function servicesPrice(services: ServiceName[]): number | null {
    const prices = services.map(servicePrice).filter((price): price is number => price != null);
    return prices.length > 0 ? Math.round(prices.reduce((sum, price) => sum + price, 0) * 100) / 100 : null;
}
