import { useMemo, useState } from 'react';

/**
 * The booking flow of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §4.1): services are chosen on
 * the salon page, the flow is «Время» → «Проверка». The progress counts the salon page as step 1, so
 * «Время» is 2 of 3 and «Проверка» 3 of 3. The step numbers stay those of the old five-step flow, so old
 * links (`step=4`, `step=5`) keep working; any other step opens «Время».
 */
export const BOOKING_STEP = { time: 4, review: 5 } as const;
export type FlowStep = (typeof BOOKING_STEP)[keyof typeof BOOKING_STEP];

/** Progress positions: the salon page (services) is the first of three. */
const POSITION: Record<FlowStep, number> = { 4: 2, 5: 3 };
export const BOOKING_STEPS_TOTAL = 3;

type UseBookingStepsParams = {
    /** A free time is chosen on a day inside the booking horizon (or its list is still loading). */
    slotReady: boolean;
    /** The selection has been restored (link, saved choice); until then the requested step is kept. */
    ready: boolean;
    t: (key: string, fallback?: string) => string;
    /** `step` of the link; 5 opens «Проверка» when the restored time is still free. */
    initialStep?: number;
};

export function useBookingSteps({ slotReady, ready, t, initialStep }: UseBookingStepsParams) {
    const [requested, setRequested] = useState<FlowStep>(initialStep === BOOKING_STEP.review ? BOOKING_STEP.review : BOOKING_STEP.time);
    // «Проверка» needs a chosen time; once the selection is known and there is none, the flow stays on «Время».
    if (ready && requested === BOOKING_STEP.review && !slotReady) setRequested(BOOKING_STEP.time);
    const step: FlowStep = requested === BOOKING_STEP.review && slotReady ? BOOKING_STEP.review : BOOKING_STEP.time;

    const labels = useMemo<Record<FlowStep, string>>(() => ({
        4: t('booking.step.time', 'Время'),
        5: t('booking.step.review', 'Проверка'),
    }), [t]);

    return {
        step,
        position: POSITION[step],
        total: BOOKING_STEPS_TOTAL,
        label: labels[step],
        /** «Дальше» on «Время» once a time is chosen. */
        goNext: () => {
            if (step === BOOKING_STEP.time && slotReady) setRequested(BOOKING_STEP.review);
        },
        /** «Назад» on «Проверка» returns to «Время»; false on «Время» (the caller leaves to the salon page). */
        goPrev: () => {
            if (step !== BOOKING_STEP.review) return false;
            setRequested(BOOKING_STEP.time);
            return true;
        },
        /** «Изменить» on «Проверка» (Когда, Мастер, Где) opens «Время». */
        goToTime: () => setRequested(BOOKING_STEP.time),
    };
}
