import { buildLaunchChecklist, type LaunchChecklist } from '@/lib/launchChecklist';

/** A launch checklist for the home tests: an empty business by default, `ready` for a bookable one. */
export function launchChecklist(state: 'empty' | 'ready' | 'complete' = 'empty'): LaunchChecklist {
    if (state === 'empty') {
        return buildLaunchChecklist({
            branches: [], services: [], staff: [], serviceStaff: new Map(), scheduledStaff: new Set(),
            businessPhone: null, ownerReachable: false, scheduleModel: 'explicit',
        });
    }
    return buildLaunchChecklist({
        branches: [{ id: 'b1', name: 'Центр', hasHours: true, contactPhone: null }],
        services: [{ id: 's1', name: 'Стрижка' }],
        staff: [{ id: 'st1', name: 'Айгуль' }],
        serviceStaff: new Map([['s1', new Set(['st1'])]]),
        scheduledStaff: new Set(['st1']),
        businessPhone: state === 'complete' ? '+996555123456' : null,
        ownerReachable: state === 'complete',
        scheduleModel: 'explicit',
    });
}
