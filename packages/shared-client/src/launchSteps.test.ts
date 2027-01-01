import { allOpenToClients, launchPlan, type LaunchStepKey } from './launchSteps';

const KEYS: LaunchStepKey[] = ['branch', 'services', 'staff', 'serviceStaff', 'staffSchedule', 'contacts', 'notifications'];

/** The checklist with these steps done; bookable as the server says it, or once every required step is done. */
function plan(done: LaunchStepKey[], bookable?: boolean) {
    const steps = KEYS.map((key, index) => ({ key, done: done.includes(key), required: index < 6 }));
    const ready = steps.every((step) => step.done || !step.required);
    const { stage, steps: rows, next, done: count } = launchPlan({ steps, ready, bookable: bookable ?? ready });
    return { stage, rows: rows.map((step) => step.key), next: next?.key ?? null, done: count };
}

describe('launchPlan', () => {
    test('a new salon has four steps: a branch, services, masters, a phone', () => {
        expect(plan([])).toEqual({ stage: 'setup', rows: ['branch', 'services', 'staff', 'contacts'], next: 'branch', done: 0 });
        expect(plan(['branch'])).toEqual({ stage: 'setup', rows: ['branch', 'services', 'staff', 'contacts'], next: 'services', done: 1 });
        expect(plan(['branch', 'services'])).toEqual({ stage: 'setup', rows: ['branch', 'services', 'staff', 'contacts'], next: 'staff', done: 2 });
    });

    test('who does what and the schedules show up only when something is left there', () => {
        // Masters came first: there is no service to give them yet, but a schedule can be set.
        expect(plan(['branch', 'staff']).rows).toEqual(['branch', 'services', 'staff', 'staffSchedule', 'contacts']);
        expect(plan(['branch', 'staff', 'staffSchedule']).rows).toEqual(['branch', 'services', 'staff', 'contacts']);
        expect(plan(['branch', 'services', 'staff', 'staffSchedule'])).toEqual({
            stage: 'setup', rows: ['branch', 'services', 'staff', 'serviceStaff', 'contacts'], next: 'serviceStaff', done: 3,
        });
    });

    test('clients can book: only what is left, first the required, then the recommended', () => {
        expect(plan(['branch', 'services', 'staff', 'serviceStaff', 'contacts'], true)).toEqual({ stage: 'fix', rows: ['staffSchedule'], next: 'staffSchedule', done: 0 });
        // The server says «bookable» without a phone too: clients do book, the phone is left.
        expect(plan(KEYS.slice(0, 5), true)).toEqual({ stage: 'fix', rows: ['contacts'], next: 'contacts', done: 0 });
        expect(plan([...KEYS.slice(0, 5), 'contacts'])).toEqual({ stage: 'advice', rows: ['notifications'], next: 'notifications', done: 0 });
        expect(plan(KEYS)).toEqual({ stage: null, rows: [], next: null, done: 0 });
    });

    test('the link to send clients warns about what is hidden from them, not about the phone', () => {
        const open = (done: LaunchStepKey[]) => allOpenToClients({ ready: false, steps: KEYS.map((key, index) => ({ key, done: done.includes(key), required: index < 6 })) });
        expect(open(KEYS.slice(0, 5))).toBe(true);
        expect(open(KEYS.slice(0, 4))).toBe(false);
        expect(allOpenToClients({ steps: [], ready: false })).toBe(false);
    });

    test('a server without steps: nothing to show', () => {
        expect(launchPlan({ steps: [], ready: false, bookable: false })).toEqual({ stage: null, steps: [], next: null, done: 0 });
    });
});
