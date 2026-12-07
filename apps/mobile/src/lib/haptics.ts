/*
 * Haptic feedback (docs/design/CLIENT_DESIGN_DIRECTION.md §2.7): a selection tick when a slot, day,
 * chip or row is chosen; success / error when a booking is created or fails. Never on scroll and
 * never as the only feedback.
 *
 * `expo-haptics` is loaded lazily and guarded: a dev client built before the module was added has no
 * native side, and the import itself would throw there. Then every call is a silent no-op.
 */
type HapticsModule = typeof import('expo-haptics');

let cached: HapticsModule | null | undefined;

function load(): HapticsModule | null {
    if (cached !== undefined) return cached;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        cached = require('expo-haptics') as HapticsModule;
    } catch {
        cached = null;
    }
    return cached;
}

function run(call: (haptics: HapticsModule) => Promise<void> | void) {
    const haptics = load();
    if (!haptics) return;
    try {
        void Promise.resolve(call(haptics)).catch(() => undefined);
    } catch {
        // A missing native method must never break the tap that triggered it.
    }
}

export function selectionHaptic() {
    run((haptics) => haptics.selectionAsync());
}

export function successHaptic() {
    run((haptics) => haptics.notificationAsync(haptics.NotificationFeedbackType.Success));
}

export function errorHaptic() {
    run((haptics) => haptics.notificationAsync(haptics.NotificationFeedbackType.Error));
}

/** Test seam: forget the cached module so a test can swap the mock. */
export function __resetHapticsForTests() {
    cached = undefined;
}
