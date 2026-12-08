'use client';

import { useMemo } from 'react';

import type { Service, Staff } from '../types';

import { formatBookingDayLabel, type BookingDayLocale } from '@/lib/bookingCalendarDate';

type UseBookingFlowDerivedParams = {
    businessTz: string;
    day: Date;
    dateLocale: BookingDayLocale;
    serviceIds: string[];
    /** Every service of the business (a chosen one is found even when the list is filtered). */
    services: Service[];
    staff: Staff[];
    staffId: string;
};

/**
 * What the steps show about the current choice: the chosen services in the order they were picked,
 * their total length and price, the chosen master and the day label. Choosing is the steps' job;
 * nothing here clears a choice.
 */
export function useBookingFlowDerived({ businessTz, day, dateLocale, serviceIds, services, staff, staffId }: UseBookingFlowDerivedParams) {
    const selectedServices = useMemo(
        () => serviceIds
            .map((id) => services.find((service) => service.id === id))
            .filter((service): service is Service => !!service),
        [serviceIds, services],
    );

    const totals = useMemo(() => {
        let duration = 0;
        let from = 0;
        let to = 0;
        for (const service of selectedServices) {
            duration += service.duration_min;
            if (typeof service.price_from === 'number') from += service.price_from;
            if (typeof service.price_to === 'number') to += service.price_to;
        }
        return { duration, from, to };
    }, [selectedServices]);

    const staffCurrent = useMemo(() => staff.find((member) => member.id === staffId) ?? null, [staff, staffId]);
    const dayLabel = useMemo(() => formatBookingDayLabel(day, businessTz, dateLocale), [businessTz, dateLocale, day]);

    return {
        dayLabel,
        selectedServices,
        staffCurrent,
        totalDuration: totals.duration,
        totalPriceFrom: totals.from,
        totalPriceTo: totals.to,
    };
}
