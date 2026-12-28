import * as Location from 'expo-location';

import { readPositionFix } from '../../lib/positionFix';
import type { QueuePosition } from './clientQueueApi';

/**
 * The phone's position for «Встать в очередь» (docs/WALK_IN_QUEUE.md §5): a branch with coordinates and a salon
 * radius needs the client nearby. Asked only at the moment of joining; a fresh fix (a last-known position may be
 * from home). The position is sent once and never stored.
 */
export type QueueLocationResult =
    | { status: 'ok'; position: QueuePosition }
    | { status: 'denied' }
    | { status: 'services_off' }
    | { status: 'unavailable' };

export async function readQueueLocation(timeoutMs?: number): Promise<QueueLocationResult> {
    try {
        if (!(await Location.hasServicesEnabledAsync())) return { status: 'services_off' };
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== 'granted') return { status: 'denied' };
        const fix = await readPositionFix(Location.Accuracy.High, timeoutMs);
        if (!fix) return { status: 'unavailable' };
        const { latitude, longitude, accuracy } = fix;
        return {
            status: 'ok',
            position: { lat: latitude, lon: longitude, accuracy_m: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : null },
        };
    } catch {
        return { status: 'unavailable' };
    }
}
