/**
 * Which launch steps an owner sees, the same on the site and in the app. The server gives all seven (lib/launchChecklist.ts): shown
 * together they look like seven tasks, while a new salon has four. Who does what and the schedules are filled in together with the
 * masters, so those two rows appear only when something is left there; what is only recommended waits until clients can book.
 */
export type LaunchStepKey = 'branch' | 'services' | 'staff' | 'serviceStaff' | 'staffSchedule' | 'contacts' | 'notifications';

type LaunchStepState = { key: LaunchStepKey; done: boolean; required: boolean };

export type LaunchPlan<Step> = {
    /**
     * 'setup': nobody can be booked yet. 'fix': clients book already, but a service, a master or a branch is still out of their reach.
     * 'advice': only recommended steps are left. null: nothing is left.
     */
    stage: 'setup' | 'fix' | 'advice' | null;
    /** The rows, in order. The finished ones stay in 'setup' only, where they show how far it is. */
    steps: Step[];
    /** What to do now. */
    next: Step | null;
    done: number;
};

/** Every service and every master can be booked: what may still be left is the phone of the business, which hides nobody from clients. */
export function allOpenToClients(checklist: { steps: LaunchStepState[]; ready: boolean }): boolean {
    return checklist.ready || (checklist.steps.length > 0 && checklist.steps.every((step) => step.done || !step.required || step.key === 'contacts'));
}

const ALWAYS_SHOWN: readonly LaunchStepKey[] = ['branch', 'services', 'staff', 'contacts'];

export function launchPlan<Step extends LaunchStepState>(checklist: { steps: Step[]; ready: boolean; bookable: boolean }): LaunchPlan<Step> {
    const isDone = (key: LaunchStepKey) => checklist.steps.some((step) => step.key === key && step.done);
    /** There is nobody to choose and nothing to choose for yet. */
    const waits = (key: LaunchStepKey) => (key === 'serviceStaff' && !(isDone('services') && isDone('staff'))) || (key === 'staffSchedule' && !isDone('staff'));

    const stage = checklist.ready ? 'advice' : checklist.bookable ? 'fix' : 'setup';
    const steps = checklist.steps.filter((step) => {
        if (step.required !== (stage !== 'advice')) return false;
        return step.done ? stage === 'setup' && ALWAYS_SHOWN.includes(step.key) : !waits(step.key);
    });
    const next = steps.find((step) => !step.done) ?? null;
    return { stage: next ? stage : null, steps: next ? steps : [], next, done: steps.filter((step) => step.done).length };
}
