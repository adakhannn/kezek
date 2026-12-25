import type { LaunchChecklist, LaunchStep, LaunchStepKey } from '../screens/manage/overview/overviewData';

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
        required: index < 5,
        missing: missing[key] ?? 0,
        href: '/dashboard',
        target: TARGETS[key],
    }));
    const ready = steps.filter((s) => s.required).every((s) => s.done);
    const next = steps.find((s) => s.required && !s.done) ?? steps.find((s) => !s.done) ?? null;
    return { steps, ready, bookable: bookable ?? ready, next: next?.key ?? null };
}

export const ALL_LAUNCH_STEPS = ORDER;
