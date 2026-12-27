/*
 * Free time on the salon page (direction C §5.2): package S `GET /api/public/availability` for one
 * branch of one salon (`slug` + `branch`), on the panel day, for every master or — once services are
 * ticked — for exactly those services (and the preset master). Called without the Authorization
 * header, like home, so the CDN answer is shared (docs/api/BOOKING_AND_CATALOG.md). The page never
 * computes free time another way; when S fails the panel says so and the services still work.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { localDayAndMinutes, parseClockMinutes } from '@shared-client/availability';
import type { ClientAudience } from '@shared-client/audience';
import { HOME_CALENDAR_TZ } from '@shared-client/homePlates';

import { apiRequest } from '../../../lib/api';
import {
    maskToCells,
    type AvailabilityAnswer,
    type AvailabilityBranch,
    type StripData,
} from '../../home/homeAvailability';

type Envelope<T> = { ok?: boolean; data?: T };

/** The package S contract: the app keeps an answer 60 s and refreshes on focus and pull-to-refresh. */
export const SALON_AVAILABILITY_STALE_MS = 60_000;

export type SalonAvailabilityInput = {
    slug: string;
    branchId: string;
    day: string;
    /** Exact services (ticked); empty = every master's free time. */
    serviceIds: readonly string[];
    staffId: string | null;
    /** Only without services: the client's side (S `audience`). */
    audience: ClientAudience | null;
};

export type SalonBranchAvailability = { tz: string; branch: AvailabilityBranch };

export function salonAvailabilityPath({ slug, branchId, day, serviceIds, staffId, audience }: SalonAvailabilityInput): string {
    const params = new URLSearchParams();
    params.set('day', day);
    params.set('slug', slug);
    params.set('branch', branchId);
    // Sorted, so the same choice in another order is one CDN key.
    for (const id of [...serviceIds].sort()) params.append('service', id);
    if (staffId) params.set('staff', staffId);
    if (audience && serviceIds.length === 0) params.set('audience', audience);
    return `/public/availability?${params.toString()}`;
}

/** The branch's answer; throws when S failed or left this branch out, so the panel shows its error. */
export async function fetchSalonAvailability(input: SalonAvailabilityInput): Promise<SalonBranchAvailability> {
    const payload = await apiRequest<AvailabilityAnswer | Envelope<AvailabilityAnswer>>(salonAvailabilityPath(input), { skipAuth: true });
    const answer = payload && typeof payload === 'object' && 'data' in payload ? (payload as Envelope<AvailabilityAnswer>).data : (payload as AvailabilityAnswer);
    const business = answer?.businesses?.[0];
    const branch = business?.branches?.find((item) => item.branchId === input.branchId);
    if (!business || !branch || branch.status !== 'ok') throw new Error('Availability unavailable');
    return { tz: business.tz || HOME_CALENDAR_TZ, branch };
}

export function salonAvailabilityKey(input: SalonAvailabilityInput) {
    const audience = input.serviceIds.length === 0 ? input.audience : null;
    return ['salon-availability', input.slug, input.branchId, input.day, [...input.serviceIds].sort().join(','), input.staffId ?? '', audience ?? ''] as const;
}

export function useSalonAvailability(input: SalonAvailabilityInput | null) {
    return useQuery({
        queryKey: input ? salonAvailabilityKey(input) : ['salon-availability', 'off'],
        queryFn: () => fetchSalonAvailability(input!),
        enabled: !!input,
        staleTime: SALON_AVAILABILITY_STALE_MS,
        // A new choice keeps the strip on screen until its answer arrives (colours cross-fade, no skeleton flash).
        placeholderData: keepPreviousData,
        // A failure is shown with «Повторить» at once; no silent retries behind it.
        retry: false,
    });
}

/** The big strip of the panel: the branch mask on `day`, the now tick only today. */
export function panelStrip(answer: SalonBranchAvailability, day: string, today: string, now: Date = new Date()): StripData | null {
    const { branch, tz } = answer;
    if (!branch.mask || !branch.window) return null;
    const windowStart = parseClockMinutes(branch.window.start);
    if (windowStart === null) return null;
    const local = day === today ? localDayAndMinutes(now, tz) : null;
    return { windowStart, cells: maskToCells(branch.mask), nowMinutes: local && local.day === day ? local.minutes : null };
}

/** The branch's nearest start in business time: the day and «HH:MM»; null when nothing within 14 days. */
export function nearestStart(answer: SalonBranchAvailability): { day: string; time: string } | null {
    const nearest = answer.branch.nearest;
    if (!nearest) return null;
    const local = localDayAndMinutes(nearest.startAt, answer.tz);
    if (!local) return null;
    const time = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
    return { day: local.day, time };
}
