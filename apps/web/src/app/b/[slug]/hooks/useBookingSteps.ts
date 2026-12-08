import { useMemo, useState } from 'react';

import type { BookingStep } from '../types';

/**
 * The booking flow in one order on the site and in the app (client design §4.4, D1):
 * 1 Филиал → 2 Услуга → 3 Мастер → 4 Время → 5 Проверка. The branch step is skipped when the salon
 * has one branch. The shown step is never past the first step whose choice is missing, so a link,
 * a restored selection or a choice that became invalid lands on the step that still needs it.
 */
export const BOOKING_STEP = { branch: 1, service: 2, master: 3, time: 4, review: 5 } as const;

type UseBookingStepsParams = {
    /** Whether the branch step is shown (more than one branch). */
    showBranchStep: boolean;
    branchId: string;
    /** At least one service is chosen and every chosen service is offered at the branch. */
    servicesReady: boolean;
    /** A master (or «Любой мастер») who performs every chosen service is chosen. */
    staffReady: boolean;
    /** A free time is chosen on a day inside the booking horizon. */
    slotReady: boolean;
    /** The data the checks above depend on has loaded; until then the requested step is kept. */
    ready: boolean;
    t: (key: string, fallback?: string) => string;
    initialStep?: number;
    onStepChange?: (step: BookingStep) => void;
};

export function useBookingSteps(params: UseBookingStepsParams) {
    const { showBranchStep, branchId, servicesReady, staffReady, slotReady, ready, t, initialStep, onStepChange } = params;
    const firstStep: BookingStep = showBranchStep ? 1 : 2;
    const [requested, setRequested] = useState<BookingStep>(
        Math.min(5, Math.max(firstStep, initialStep ?? firstStep)) as BookingStep,
    );

    const done: Record<BookingStep, boolean> = {
        1: !!branchId,
        2: !!branchId && servicesReady,
        3: !!branchId && servicesReady && staffReady,
        4: !!branchId && servicesReady && staffReady && slotReady,
        5: false,
    };
    // The furthest step whose earlier choices are all made.
    let reachable: BookingStep = 1;
    while (reachable < 5 && done[reachable]) reachable = (reachable + 1) as BookingStep;
    const requestedVisible = Math.max(firstStep, requested) as BookingStep;
    const step: BookingStep = ready ? (Math.min(requestedVisible, Math.max(firstStep, reachable)) as BookingStep) : requestedVisible;

    const steps = useMemo(() => {
        const all = [
            { id: 1 as BookingStep, label: t('booking.step.branch', 'Филиал') },
            { id: 2 as BookingStep, label: t('booking.step.service', 'Услуга') },
            { id: 3 as BookingStep, label: t('booking.step.master', 'Мастер') },
            { id: 4 as BookingStep, label: t('booking.step.time', 'Время') },
            { id: 5 as BookingStep, label: t('booking.step.review', 'Проверка') },
        ];
        return showBranchStep ? all : all.slice(1);
    }, [t, showBranchStep]);

    const position = steps.findIndex((item) => item.id === step) + 1;
    const total = steps.length;
    const label = steps.find((item) => item.id === step)?.label ?? '';

    const move = (next: BookingStep) => {
        setRequested(next);
        onStepChange?.(next);
    };

    return {
        step,
        steps,
        position,
        total,
        label,
        firstStep,
        isFirstStep: step === firstStep,
        canGoNext: step < 5 && done[step],
        /** The next step, when the current one is done. */
        goNext: () => {
            if (step < 5 && done[step]) move((step + 1) as BookingStep);
        },
        /** The previous shown step; false on the first step (the caller leaves the flow). */
        goPrev: () => {
            if (step <= firstStep) return false;
            move((step - 1) as BookingStep);
            return true;
        },
        /** Back to an earlier step («Изменить»), the other choices kept. */
        goToStep: (target: BookingStep) => {
            if (target >= firstStep && target < step) move(target);
        },
        /**
         * Forward from `from` to `to` (branch and master steps advance by themselves after a choice; a
         * master preset on the salon page skips «Мастер»). The choice may not be in the props yet, so
         * the shown step is still clamped to the first missing choice on the next render.
         */
        goForward: (from: BookingStep, to: BookingStep) => {
            if (step === from && to > from) move(to);
        },
    };
}
