import type {
    ClientBookingListItemDto,
    ClientBookingPackageDto,
    ClientBookingPromotionDto,
    ClientBookingRebookDto,
    ClientBookingReviewDto,
    ClientBookingServiceDto,
} from '@shared-client/types';

import type { Locale } from '../../i18n';
import { getServiceName } from '../../utils/i18n';

/**
 * booking.package (API_CONTRACT §6): the fields after final_amount come with the visit packages fix pack
 * and are absent from older servers; then the old «По пакету визитов» rendering stays.
 */
export type BookingPackage = ClientBookingPackageDto & {
    name_ky?: string | null;
    name_en?: string | null;
    kind?: 'prepaid' | 'discount_card' | null;
    /** true: the covered service is paid by the package, nothing is owed for it. */
    prepaid?: boolean | null;
    /** What the client pays at the salon: a card's final amount, or the services a prepaid package does not cover. */
    payable_amount?: number | null;
    discount_amount?: number | null;
    remaining_after?: number | null;
    visits_total?: number | null;
};

export type Booking = {
    id: string;
    start_at: string;
    end_at: string;
    status: string;
    service: {
        name_ru: string;
        name_ky?: string | null;
        name_en?: string | null;
    } | null;
    staff: {
        full_name: string;
    } | null;
    branch: {
        name: string;
        address: string;
    } | null;
    business: {
        name: string;
        /** The business page slug; missing from older offline caches. */
        slug?: string | null;
        /** businesses.tz; missing from older servers and old offline caches (Asia/Bishkek then). */
        tz?: string | null;
    } | null;
    /** All services of a multi-service booking (C11), with their ky/en names; empty for older servers and caches. */
    services?: ClientBookingServiceDto[];
    promotion?: ClientBookingPromotionDto | null;
    package?: BookingPackage | null;
    review?: ClientBookingReviewDto | null;
    canReview?: boolean;
    /** «Записаться снова» of a completed visit (docs/REBOOK.md); undefined from older servers and caches. */
    rebook?: ClientBookingRebookDto | null;
    /** A visit from the live queue (docs/WALK_IN_QUEUE.md): its time is an estimate. */
    walkIn?: boolean;
};

/** A place in the live queue that is still held: «Моя очередь» shows it, and its time moves with the queue. */
export function isQueuePlace(booking: { walkIn?: boolean; status: string }): boolean {
    return booking.walkIn === true && (booking.status === 'hold' || booking.status === 'confirmed');
}

export function mapClientBookingListItemToBooking(b: ClientBookingListItemDto): Booking {
    return {
        id: b.id,
        start_at: b.start_at,
        end_at: b.end_at,
        status: b.status,
        service: b.service
            ? {
                  name_ru: b.service.name_ru ?? '',
                  name_ky: b.service.name_ky ?? null,
                  name_en: b.service.name_en ?? null,
              }
            : null,
        staff: b.staff
            ? {
                  full_name: b.staff.full_name ?? '',
              }
            : null,
        branch: b.branch
            ? {
                  name: b.branch.name ?? '',
                  address: b.branch.address ?? '',
              }
            : null,
        business: b.business
            ? {
                  name: b.business.name ?? '',
                  slug: b.business.slug ?? null,
                  tz: b.business.tz ?? null,
              }
            : null,
        services: b.services ?? [],
        promotion: b.promotion ?? null,
        package: b.package ?? null,
        review: b.review ?? null,
        canReview: !!b.can_review,
        ...(b.rebook !== undefined ? { rebook: b.rebook } : {}),
        ...(b.walk_in ? { walkIn: true } : {}),
    };
}

/** The card title in the app language: all services of a multi-service booking, else the main service. */
export function bookingTitle(booking: Booking, locale: Locale): string | null {
    const names = (booking.services ?? []).map((item) => getServiceName(item, locale)).filter(Boolean);
    if (names.length > 1) return names.join(' + ');
    return getServiceName(booking.service, locale) || null;
}
