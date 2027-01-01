import * as Location from 'expo-location';

const FIX_TIMEOUT_MS = 15_000;

/**
 * A new position of the phone, or null when there is none in time: the system itself may look for one without an end. The permission
 * is asked for by the caller; what the location service throws (it is switched off) goes to the caller too.
 */
export async function readPositionFix(accuracy: Location.Accuracy, timeoutMs: number = FIX_TIMEOUT_MS): Promise<Location.LocationObjectCoords | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    const fix = await Promise.race([Location.getCurrentPositionAsync({ accuracy }), timeout]).finally(() => { if (timer) clearTimeout(timer); });
    if (!fix || !Number.isFinite(fix.coords.latitude) || !Number.isFinite(fix.coords.longitude)) return null;
    return fix.coords;
}

/** Whether the phone knows its place well enough to say where an entrance is: within a hundred metres, as on the website. */
export function knowsTheEntrance({ accuracy }: { accuracy?: number | null }): boolean {
    return typeof accuracy === 'number' && accuracy <= 100;
}
