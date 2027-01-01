type Price = { price_from?: number | null; price_to?: number | null };

/**
 * The price a booking was made at (20270102100000), not the one of the price list today: a raised price does not reach the people who
 * booked before. Bookings made earlier have none of their own and follow the price list. `own` is the row of `bookings` for a booking of
 * one service, the row of `booking_services` for each service of several. The same rule in SQL: private.booking_catalog_amount.
 */
export function agreedPrice(own: Price | null | undefined, service: Price | null | undefined): { price_from: number | null; price_to: number | null } {
    return {
        price_from: own?.price_from ?? service?.price_from ?? null,
        price_to: own?.price_to ?? service?.price_to ?? null,
    };
}
