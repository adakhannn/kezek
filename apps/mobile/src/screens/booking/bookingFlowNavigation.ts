import { CommonActions, type NavigationState, type PartialState } from '@react-navigation/native';

import type { RootStackParamList } from '../../navigation/types';

/** The screens of the booking wizard (and the sign-in it may open): none of them outlives a booking. */
export const BOOKING_FLOW_ROUTES: ReadonlySet<keyof RootStackParamList> = new Set<keyof RootStackParamList>([
    'Booking',
    'BookingStep1Branch',
    'BookingStep2Service',
    'BookingStep3Staff',
    'BookingStep4Date',
    'BookingStep5Time',
    'BookingStep6Confirm',
    'Auth',
]);

type StackRoute = { name: string; key?: string; params?: object };

/**
 * The root stack once a booking exists: the wizard is gone and its details stand where the user
 * started (the business page, the home tab …), so Back from the details returns there instead of
 * to an emptied step 6.
 */
export function routesAfterBooking<R extends StackRoute>(routes: readonly R[], bookingId: string): { routes: StackRoute[]; index: number } {
    const kept: StackRoute[] = routes.filter((route) => !BOOKING_FLOW_ROUTES.has(route.name as keyof RootStackParamList));
    const base = kept.length > 0 ? kept : [{ name: 'Main' }];
    const next = [...base, { name: 'BookingDetails', params: { id: bookingId } }];
    return { routes: next, index: next.length - 1 };
}

/** The steps a «Записаться снова» preset opens over the first one: the time step, or the master step without a master. */
export type RebookTarget = 'time' | 'staff';
const REBOOK_STEPS: Record<RebookTarget, (keyof RootStackParamList)[]> = {
    staff: ['BookingStep2Service', 'BookingStep3Staff'],
    time: ['BookingStep2Service', 'BookingStep3Staff', 'BookingStep4Date', 'BookingStep5Time'],
};

/**
 * The root stack after a «Записаться снова» preset (docs/REBOOK.md): the steps in between are stacked
 * under the target, so Back walks through date, master and services as in a flow the client went through.
 * Steps already open after the first one are replaced.
 */
export function routesForRebook<R extends StackRoute>(routes: readonly R[], target: RebookTarget): { routes: StackRoute[]; index: number } {
    const steps = new Set<string>(REBOOK_STEPS.time);
    const base: StackRoute[] = routes.filter((route) => !steps.has(route.name) && route.name !== 'BookingStep6Confirm');
    const next = [...base, ...REBOOK_STEPS[target].map((name) => ({ name }))];
    return { routes: next, index: next.length - 1 };
}

/** The navigation action that opens the steps of a «Записаться снова» preset. */
export function openRebookSteps(target: RebookTarget) {
    return (state: NavigationState | PartialState<NavigationState>) => {
        const { routes, index } = routesForRebook(state.routes as StackRoute[], target);
        return CommonActions.reset({ ...state, routes, index } as Parameters<typeof CommonActions.reset>[0]);
    };
}

/** The navigation action that replaces the wizard with the new booking's details. */
export function showBookingDetailsAfterBooking(bookingId: string) {
    return (state: NavigationState | PartialState<NavigationState>) => {
        const { routes, index } = routesAfterBooking(state.routes as StackRoute[], bookingId);
        return CommonActions.reset({ ...state, routes, index } as Parameters<typeof CommonActions.reset>[0]);
    };
}
