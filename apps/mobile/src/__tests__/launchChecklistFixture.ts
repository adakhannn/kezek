import type { LaunchStepKey } from '@shared-client/launchSteps';

import type { LaunchChecklist, LaunchStep } from '../screens/manage/overview/overviewData';

const TARGETS: Record<LaunchStepKey, LaunchStep['target']> = {
    branch: { screen: 'branchNew' },
    services: { screen: 'serviceNew' },
    staff: { screen: 'staffNew' },
    serviceStaff: { screen: 'service', id: 's1', name: 'Стрижка' },
    staffSchedule: { screen: 'staffSchedule', id: 'st1', name: 'Айгуль' },
    contacts: { screen: 'settings' },
    notifications: { screen: 'profile' },
};
const ORDER: LaunchStepKey[] = ['branch', 'services', 'staff', 'serviceStaff', 'staffSchedule', 'contacts', 'notifications'];

/** The checklist GET /api/dashboard/overview returns; `done` lists the finished steps, `bookable` a business that works with a step left. */
export function launchChecklistFixture(done: LaunchStepKey[] = [], missing: Partial<Record<LaunchStepKey, number>> = {}, bookable?: boolean): LaunchChecklist {
    const steps: LaunchStep[] = ORDER.map((key, index) => ({
        key,
        done: done.includes(key),
        required: index < 6,
        missing: missing[key] ?? 0,
        href: '/dashboard',
        target: TARGETS[key],
    }));
    const ready = steps.filter((s) => s.required).every((s) => s.done);
    // Without the phone of the business clients can book already, as the server says.
    const open = steps.filter((s) => s.required && s.key !== 'contacts').every((s) => s.done);
    return { steps, ready, bookable: bookable ?? open };
}

export const ALL_LAUNCH_STEPS = ORDER;
