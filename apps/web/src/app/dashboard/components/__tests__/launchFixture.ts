import { buildLaunchChecklist, type LaunchChecklist } from '@/lib/launchChecklist';

/** A launch checklist for the home tests: an empty business by default, `noStaff` before its first master, `ready` for one clients can book, `newMaster` for one more master without a schedule. */
export function launchChecklist(state: 'empty' | 'noStaff' | 'ready' | 'newMaster' | 'complete' = 'empty'): LaunchChecklist {
    if (state === 'empty') {
        return buildLaunchChecklist({
            branches: [], services: [], staff: [], serviceStaff: new Map(), scheduledStaff: new Set(),
            businessPhone: null, ownerReachable: false,
        });
    }
    return buildLaunchChecklist({
        branches: [{ id: 'b1', name: 'Центр', hasHours: true, contactPhone: null }],
        services: [{ id: 's1', name: 'Стрижка' }],
        staff: state === 'noStaff' ? [] : [{ id: 'st1', name: 'Айгуль' }, ...(state === 'newMaster' ? [{ id: 'st2', name: 'Бекзат' }] : [])],
        serviceStaff: state === 'noStaff' ? new Map() : new Map([['s1', new Set(['st1'])]]),
        scheduledStaff: new Set(state === 'noStaff' ? [] : ['st1']),
        businessPhone: state === 'complete' ? '+996555123456' : null,
        ownerReachable: state === 'complete',
    });
}
