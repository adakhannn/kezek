import * as Location from 'expo-location';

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

const FIX_TIMEOUT_MS = 15_000;

export async function readQueueLocation(timeoutMs: number = FIX_TIMEOUT_MS): Promise<QueueLocationResult> {
    try {
        if (!(await Location.hasServicesEnabledAsync())) return { status: 'services_off' };
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== 'granted') return { status: 'denied' };
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
        const fix = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
            timeout,
        ]).finally(() => { if (timer) clearTimeout(timer); });
        if (!fix) return { status: 'unavailable' };
        const { latitude, longitude, accuracy } = fix.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { status: 'unavailable' };
        return {
            status: 'ok',
            position: { lat: latitude, lon: longitude, accuracy_m: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : null },
        };
    } catch {
        return { status: 'unavailable' };
    }
}
