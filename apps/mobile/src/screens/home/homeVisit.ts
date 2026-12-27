import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { localDayAndMinutes } from '@shared-client/availability';
import { addCalendarDays } from '@shared-client/homePlates';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { ClientBookingListItemDto } from '@shared-client/types';
import { formatVisitTime } from '@shared-client/visitFormat';

import { useAuth } from '../../hooks/useAuth';
import type { Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { bookingKeys } from '../../lib/bookingQueryKeys';
import type { BranchLocation } from '../../lib/branchMap';
import { shortAddress } from '../../utils/address';
import { formatStaffName, getStatusText } from '../../utils/i18n';
import { loadBookingDetails } from '../bookingDetails/bookingDetailsLoad';
import { isActiveEntry, type ClientQueueEntry } from '../queue/clientQueueApi';
import { useMyQueue } from '../queue/MyQueueScreen';

import { comingDay } from './nearestTime';

export type BookingVisit = {
    kind: 'booking';
    id: string;
    /** `dayClosed`: the salon closed that day and has not decided about its bookings yet. */
    status: 'hold' | 'confirmed' | 'dayClosed';
    startAt: string;
    tz: string | null;
    place: string | null;
    master: string | null;
    branch: BranchLocation;
};

/** What the client has ahead and sees first: their place in a live queue, else their nearest booking. */
export type HomeVisit = BookingVisit | { kind: 'queue'; entry: ClientQueueEntry };

/** The nearest booking that has not ended. A place in the live queue has a booking too, but its time is only an estimate. */
export function nearestVisit(bookings: readonly ClientBookingListItemDto[], now: Date): BookingVisit | null {
    const [next] = bookings
        .filter(({ walk_in, status, end_at }) => !walk_in && (status === 'hold' || status === 'confirmed') && Date.parse(end_at) > now.getTime())
        .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    return next ? {
        kind: 'booking',
        id: next.id,
        status: next.status === 'confirmed' ? 'confirmed' : 'hold',
        startAt: next.start_at,
        tz: next.business?.tz ?? null,
        place: next.business?.name ?? null,
        master: next.staff?.full_name ?? null,
        branch: { address: next.branch?.address ?? null },
    } : null;
}

/** The nearest booking in words, the same as on the website's home page. */
export function visitText(visit: BookingVisit, now: Date, t: Translate) {
    const tz = resolveBusinessTimeZone(visit.tz);
    const today = localDayAndMinutes(now, tz)?.day ?? '';
    const day = localDayAndMinutes(visit.startAt, tz)?.day ?? '';
    const time = formatVisitTime(visit.startAt, tz);
    const master = formatStaffName(visit.master, t.locale);
    const when = day === today
        ? t('home.visit.today', { time })
        : today && day === addCalendarDays(today, 1)
            ? t('home.visit.tomorrow', { time })
            : t('home.visit.on', { date: comingDay(day, t.locale), time });
    // «Вы записаны» only when it is so; until the salon confirms, or while it decides about a closed day, the state of the booking.
    const kind = visit.status === 'confirmed'
        ? t('home.visit.booked')
        : visit.status === 'dayClosed' ? t('cabinet.details.dayClosed.status') : getStatusText(visit.status, t.locale);
    return {
        kind,
        when,
        where: [visit.place, master ? t('home.visit.master', { name: master }) : null].filter(Boolean).join(', '),
        address: shortAddress(visit.branch.address),
    };
}

type BookingsAnswer = ClientBookingListItemDto[] | { data?: ClientBookingListItemDto[] } | null;

async function fetchOwnBookings(): Promise<ClientBookingListItemDto[]> {
    const answer = await apiRequest<BookingsAnswer>('/mobile/bookings');
    return (Array.isArray(answer) ? answer : answer?.data) ?? [];
}

/** The client's own visit; an extra of the screen, so a failed reading shows nothing. */
export function useHomeVisit(now: Date): HomeVisit | null {
    const { user } = useAuth();
    const queue = useMyQueue({ onlyWhileActive: true });
    const entry = queue.data?.find(isActiveEntry) ?? null;
    const bookings = useQuery({ queryKey: bookingKeys.home(user?.id), enabled: Boolean(user?.id), queryFn: fetchOwnBookings });
    const booking = useMemo(() => nearestVisit((user && bookings.data) || [], now), [bookings.data, now, user]);
    // The booking itself knows whether its day is closed and where the branch stands on the map.
    const details = useQuery({
        queryKey: [...bookingKeys.home(user?.id), booking?.id],
        enabled: Boolean(booking && !entry),
        queryFn: () => loadBookingDetails({ bookingId: booking?.id ?? '', userId: user?.id ?? null }),
    }).data?.booking;

    return useMemo(() => {
        if (entry) return { kind: 'queue', entry };
        if (!booking || details?.id !== booking.id) return booking;
        const { branch } = details;
        return {
            ...booking,
            status: booking.status === 'confirmed' && details.day_closed ? 'dayClosed' : booking.status,
            branch: { address: booking.branch.address, lat: branch?.lat, lon: branch?.lon },
        };
    }, [booking, details, entry]);
}
