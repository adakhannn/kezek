/** The time zone of a business whose own zone is missing or unknown: Kelchi works in Kyrgyzstan. */
export const DEFAULT_SALON_TZ = 'Asia/Bishkek';

function dayIn(tz: string, at: Date): string | null {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    } catch {
        return null;
    }
}

/**
 * Today «YYYY-MM-DD» in the business's time zone. An unknown zone falls back to Asia/Bishkek, not UTC: before
 * 06:00 in Bishkek UTC is still yesterday (audit A19).
 */
export function salonToday(tz: string | null | undefined, now: number | Date = Date.now()): string {
    const at = now instanceof Date ? now : new Date(now);
    return (tz ? dayIn(tz, at) : null) ?? dayIn(DEFAULT_SALON_TZ, at) ?? at.toISOString().slice(0, 10);
}
