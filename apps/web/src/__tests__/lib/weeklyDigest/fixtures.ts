import type { WeeklyDigest, WeeklyDigestData } from '@/lib/weeklyDigest/weeklyDigestTypes';

/** A digest as the builder stores it (week 7–13 Dec 2026, Asia/Bishkek). */
export const digestData: WeeklyDigestData = {
    version: 1,
    tz: 'Asia/Bishkek',
    money: {
        locked: false,
        turnover: { value: 15400, previous: 14000, change_pct: 10 },
        visits: { value: 22, previous: 25, change_pct: -12 },
    },
    bookings: {
        total: { value: 30, previous: 30, change_pct: 0 },
        no_show: { value: 2, previous: 0, change_pct: null },
        cancelled: { value: 1, previous: 3, change_pct: -67 },
    },
    lapsed: { locked: false, total: 5, clients: [{ name: 'Айгуль Б.', visits: 6, last_visit: '2026-10-20', days_since: 55 }] },
    upcoming: {
        from: '2026-12-14', to: '2026-12-20', bookings: 18, booked_minutes: 1290,
        staff: {
            locked: false,
            rows: [
                { staff_id: 's1', name: 'Азамат', bookings: 12, booked_minutes: 900, level: 'busy' },
                { staff_id: 's2', name: 'Нурбек', bookings: 6, booked_minutes: 390, level: 'normal' },
                { staff_id: 's3', name: 'Мира', bookings: 0, booked_minutes: 0, level: 'free' },
            ],
        },
    },
};

export const digest: WeeklyDigest = {
    ...digestData, id: 'd1', week_start: '2026-12-07', week_end: '2026-12-13', created_at: '2026-12-14T02:05:00Z',
    advice: 'Мира свободна на неделе — предложите её время постоянным клиентам.',
};
