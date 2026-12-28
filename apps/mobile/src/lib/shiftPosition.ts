import * as Location from 'expo-location';

import type { Translate } from '../i18n';
import { getApiErrorCode } from './errors';
import { readPositionFix } from './positionFix';

/**
 * The phone's position for opening a shift (20261208090000): a business can let masters open the day's
 * shift only near their branch. A fresh fix is taken (a last-known position may be from home); without
 * location services, permission or a fix within the timeout the shift is opened without a position and
 * the server answers whether the business needs one. Read only after the server asked for it: a fix is slow.
 */
export type ShiftPosition = { lat: number; lon: number; accuracy: number | null };

export async function readShiftPosition(timeoutMs?: number): Promise<ShiftPosition | null> {
    try {
        if (!(await Location.hasServicesEnabledAsync())) return null;
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== 'granted') return null;
        const fix = await readPositionFix(Location.Accuracy.High, timeoutMs);
        if (!fix) return null;
        const { latitude, longitude, accuracy } = fix;
        return { lat: latitude, lon: longitude, accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : null };
    } catch {
        return null;
    }
}

/** The near-branch refusals of POST /api/staff/shift/open in the app language; null for other errors. */
export function shiftLocationMessage(error: unknown, t: Translate): string | null {
    const code = getApiErrorCode(error);
    if (code === 'shift_too_far') {
        const details = ((error as { details?: { details?: { distance_m?: unknown; radius_m?: unknown } } }).details?.details) ?? {};
        const distance = typeof details.distance_m === 'number' ? details.distance_m : null;
        const radius = typeof details.radius_m === 'number' ? details.radius_m : null;
        return distance !== null && radius !== null
            ? t('staff.shiftQuick.tooFar', { distance: formatMetres(distance, t), radius: formatMetres(radius, t) })
            : t('staff.shiftQuick.tooFarGeneric');
    }
    if (code === 'location_required') return t('staff.shiftQuick.locationRequired');
    if (code === 'location_imprecise') return t('staff.shiftQuick.locationImprecise');
    return null;
}

function formatMetres(metres: number, t: Translate): string {
    if (metres < 1000) return t('staff.shiftQuick.metres', { value: String(Math.round(metres)) });
    const km = Math.round(metres / 100) / 10;
    return t('staff.shiftQuick.kilometres', { value: t.locale === 'en' ? String(km) : String(km).replace('.', ',') });
}
