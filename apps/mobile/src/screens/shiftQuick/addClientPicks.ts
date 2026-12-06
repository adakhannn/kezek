import type { Locale } from '../../i18n/locale';
import type { StaffService } from '../staff/useStaffServices';
import { formatTime } from '../../utils/format';
import type { BookingService, FinanceBooking, ServiceNames, ShiftItem } from './types';

/**
 * Quick picks of the master's «add client» form on the shift screen, like the website's staff
 * finance form: the master's own services as chips (the name and the price fill in, both stay
 * editable) and today's bookings not yet in the shift (the row is linked to the booking).
 */

/** Several services are saved in one row as «A + B», as the website does. */
const SERVICE_SEPARATOR = ' + ';

export function localizedServiceName(names: ServiceNames | null | undefined, locale: Locale): string {
    if (!names) return '';
    const value = locale === 'ky' ? names.name_ky : locale === 'en' ? names.name_en : null;
    return value?.trim() || names.name_ru?.trim() || '';
}

const toPrice = (value: unknown): number | null => {
    if (value == null || value === '') return null;
    const price = Number(value);
    return Number.isFinite(price) ? price : null;
};

/**
 * The price a service fills in, by the server's one catalog price rule (private.booking_catalog_amount,
 * the same price a booking of this service gets): the midpoint of price_from..price_to when both are set,
 * rounded to tyiyn, else whichever is set. A range «от 0 до 300» is a real range (150), not «no price»:
 * the old «lower bound» rule gave 0 for it and left the field empty. Null when the price is 0 or unknown.
 */
export function servicePrice(service: Pick<StaffService, 'price_from' | 'price_to'>): number | null {
    const from = toPrice(service.price_from);
    const to = toPrice(service.price_to);
    const price = from != null && to != null ? Math.round(((from + to) / 2) * 100) / 100 : from ?? to;
    return price != null && price > 0 ? price : null;
}

export function splitServiceNames(value: string): string[] {
    return value.split('+').map(name => name.trim()).filter(Boolean);
}

/** The ids of the master's services named in the row's service text (any language). */
export function selectedServiceIds(serviceName: string, services: readonly StaffService[]): string[] {
    const names = new Set(splitServiceNames(serviceName).map(name => name.toLocaleLowerCase()));
    if (names.size === 0) return [];
    return services
        .filter(service => [service.name_ru, service.name_ky, service.name_en]
            .some(name => !!name && names.has(name.trim().toLocaleLowerCase())))
        .map(service => service.id);
}

const sum = (prices: number[]) => (prices.length > 0 ? prices.reduce((total, price) => total + price, 0) : null);

/**
 * The service chips changed: the row's service text lists the chosen services in the order of
 * the chips, and the amount becomes the sum of their prices (null when none of them has one, so
 * the typed amount stays).
 */
export function applyServiceSelection(ids: readonly string[], services: readonly StaffService[], locale: Locale): { serviceName: string; amount: number | null } {
    const chosen = services.filter(service => ids.includes(service.id));
    return {
        serviceName: chosen.map(service => localizedServiceName(service, locale)).join(SERVICE_SEPARATOR),
        amount: sum(chosen.map(servicePrice).filter((price): price is number => price != null)),
    };
}

/**
 * The price a booking fills in: the server's catalog price of the whole booking (all its services,
 * the same rule as the shift save). An older payload without it falls back to the booking's service
 * found by id among the master's services, then to that service's own prices. Never by name: names
 * differ by language and repeat across services.
 */
export function bookingAmount(booking: Pick<FinanceBooking, 'catalog_amount'>, bookingServices: readonly BookingService[], services: readonly StaffService[]): number | null {
    if (typeof booking.catalog_amount === 'number' && Number.isFinite(booking.catalog_amount) && booking.catalog_amount > 0) {
        return booking.catalog_amount;
    }
    return sum(bookingServices.map((line) => {
        const own = line.service_id ? services.find((service) => service.id === line.service_id) : undefined;
        return own ? servicePrice(own) : servicePrice({ price_from: line.price_from ?? null, price_to: line.price_to ?? null });
    }).filter((price): price is number => price != null));
}

export type BookingPick = {
    id: string;
    clientName: string;
    serviceName: string;
    time: string;
    amount: number | null;
    label: string;
};

/** Today's bookings that are not in the shift yet, soonest first, ready for the form. */
export function bookingPicks(
    bookings: readonly FinanceBooking[] | null | undefined,
    items: readonly ShiftItem[],
    services: readonly StaffService[],
    locale: Locale,
    timeZone: string | null | undefined,
    fallbackClientName: string,
): BookingPick[] {
    const linked = new Set(items.map(item => item.bookingId).filter(Boolean));
    return [...(bookings ?? [])]
        .filter(booking => !!booking?.id && !linked.has(booking.id))
        .sort((a, b) => a.start_at.localeCompare(b.start_at))
        .map(booking => {
            const bookingServices = Array.isArray(booking.services) ? booking.services : booking.services ? [booking.services] : [];
            const serviceName = bookingServices.map(names => localizedServiceName(names, locale)).filter(Boolean).join(SERVICE_SEPARATOR);
            const amount = bookingAmount(booking, bookingServices, services);
            const clientName = booking.client_name?.trim() || booking.client_phone?.trim() || fallbackClientName;
            const time = formatTime(booking.start_at, timeZone);
            return {
                id: booking.id,
                clientName,
                serviceName,
                time,
                amount,
                label: [time, clientName, serviceName].filter(Boolean).join(' · '),
            };
        });
}
