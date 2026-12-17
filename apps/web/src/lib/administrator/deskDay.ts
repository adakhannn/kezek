/** The day of the address («2026-12-17»), else today. A date that does not exist is today too. */
export function deskDay(wanted: string | undefined, today: string): string {
    if (!wanted || !/^\d{4}-\d{2}-\d{2}$/.test(wanted)) return today;
    const at = new Date(`${wanted}T12:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === wanted ? wanted : today;
}

/** The neighbour of a calendar day. */
export function shiftDay(day: string, by: number): string {
    return new Date(Date.parse(`${day}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
}
