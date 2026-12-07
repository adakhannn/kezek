import { CommonActions, type NavigationState, type PartialState } from '@react-navigation/native';

import type { MobileI18nKey } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';

/**
 * The booking flow (client design D1, docs/design/CLIENT_DESIGN_DIRECTION.md §4.4): Филиал → Услуга →
 * Мастер → Время → Проверка. The branch step is skipped when the salon has one branch. Route names are
 * kept from the six-step flow: `BookingStep5Time` is the «Время» step (day strip and slots on one
 * screen) and `BookingStep6Confirm` the «Проверка» step.
 */
export type BookingStepKey = 'branch' | 'service' | 'staff' | 'time' | 'review';

export const BOOKING_STEPS: readonly BookingStepKey[] = ['branch', 'service', 'staff', 'time', 'review'];

export const BOOKING_STEP_TITLES: Record<BookingStepKey, MobileI18nKey> = {
    branch: 'booking.step.branch',
    service: 'booking.step.service',
    staff: 'booking.step.staff',
    time: 'booking.step.time',
    review: 'booking.step.review',
};

/** The 1-based position of a step and the number of steps; without a branch choice the flow has four. */
export function bookingStepPosition(step: BookingStepKey, singleBranch: boolean): { current: number; total: number } {
    const steps = singleBranch ? BOOKING_STEPS.filter((key) => key !== 'branch') : BOOKING_STEPS;
    const index = steps.indexOf(step);
    return { current: index < 0 ? 1 : index + 1, total: steps.length };
}

/** The screens of the booking wizard (and the sign-in it may open): none of them outlives a booking. */
export const BOOKING_FLOW_ROUTES: ReadonlySet<keyof RootStackParamList> = new Set<keyof RootStackParamList>([
    'Booking',
    'BookingStep1Branch',
    'BookingStep2Service',
    'BookingStep3Staff',
    'BookingStep5Time',
    'BookingStep6Confirm',
    'Auth',
]);

type StackRoute = { name: string; key?: string; params?: object };

/** The routes under the flow: where the client started it (the salon page, Home …), or Main. */
function routesBeforeFlow<R extends StackRoute>(routes: readonly R[]): StackRoute[] {
    const kept: StackRoute[] = routes.filter((route) => !BOOKING_FLOW_ROUTES.has(route.name as keyof RootStackParamList));
    return kept.length > 0 ? kept : [{ name: 'Main' }];
}

/**
 * The root stack once a booking exists: the wizard is gone and its details stand where the user
 * started (the business page, the home tab …), so Back from the details returns there instead of
 * to an emptied review step.
 */
export function routesAfterBooking<R extends StackRoute>(routes: readonly R[], bookingId: string): { routes: StackRoute[]; index: number } {
    const next = [...routesBeforeFlow(routes), { name: 'BookingDetails', params: { id: bookingId } }];
    return { routes: next, index: next.length - 1 };
}

export type BookingDoneParams = RootStackParamList['BookingDone'];

/** The same stack with the «Вы записаны» state on top instead of the details. */
export function routesAfterBookingDone<R extends StackRoute>(routes: readonly R[], params: BookingDoneParams): { routes: StackRoute[]; index: number } {
    const next = [...routesBeforeFlow(routes), { name: 'BookingDone', params }];
    return { routes: next, index: next.length - 1 };
}

/** The steps a «Записаться снова» preset opens over the first one: the time step, or the master step without a master. */
export type RebookTarget = 'time' | 'staff';
const REBOOK_STEPS: Record<RebookTarget, (keyof RootStackParamList)[]> = {
    staff: ['BookingStep2Service', 'BookingStep3Staff'],
    time: ['BookingStep2Service', 'BookingStep3Staff', 'BookingStep5Time'],
};

/**
 * The root stack after a «Записаться снова» preset (docs/REBOOK.md): the steps in between are stacked
 * under the target, so Back walks through master and services as in a flow the client went through.
 * Steps already open after the first one are replaced.
 */
export function routesForRebook<R extends StackRoute>(routes: readonly R[], target: RebookTarget): { routes: StackRoute[]; index: number } {
    const steps = new Set<string>(REBOOK_STEPS.time);
    const base: StackRoute[] = routes.filter((route) => !steps.has(route.name) && route.name !== 'BookingStep6Confirm');
    const next = [...base, ...REBOOK_STEPS[target].map((name) => ({ name }))];
    return { routes: next, index: next.length - 1 };
}

type StackState = NavigationState | PartialState<NavigationState>;

function resetTo(state: StackState, next: { routes: StackRoute[]; index: number }) {
    return CommonActions.reset({ ...state, ...next } as Parameters<typeof CommonActions.reset>[0]);
}

/** The navigation action that opens the steps of a «Записаться снова» preset. */
export function openRebookSteps(target: RebookTarget) {
    return (state: StackState) => resetTo(state, routesForRebook(state.routes as StackRoute[], target));
}

/** The navigation action that replaces the wizard with the new booking's details. */
export function showBookingDetailsAfterBooking(bookingId: string) {
    return (state: StackState) => resetTo(state, routesAfterBooking(state.routes as StackRoute[], bookingId));
}

/** The navigation action that replaces the wizard with «Вы записаны». */
export function showBookingDone(params: BookingDoneParams) {
    return (state: StackState) => resetTo(state, routesAfterBookingDone(state.routes as StackRoute[], params));
}

/** «×» → «Выйти»: back to where the flow started (the salon page, Home …), not always Home. */
export function leaveBookingFlow() {
    return (state: StackState) => {
        const routes = routesBeforeFlow(state.routes as StackRoute[]);
        return resetTo(state, { routes, index: routes.length - 1 });
    };
}
