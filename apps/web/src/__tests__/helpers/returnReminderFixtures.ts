import type { ReturnReminderOpenView } from '@shared-client/returnReminders';

/** A 43-character link token (RETURN_REMINDER_TOKEN_PATTERN). */
export const RR_TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456';

/** POST /api/return-reminders/view `open` answer (return reminders CONTRACT §3B). */
export const openView = (patch: Partial<ReturnReminderOpenView> = {}): ReturnReminderOpenView => ({
    state: 'open',
    businessName: 'Barber X',
    businessSlug: 'barber-x',
    branchName: 'Центр',
    staffName: 'Азамат',
    service: { nameRu: 'Стрижка', nameKy: 'Чач кыркуу', nameEn: 'Haircut' },
    lastVisitAt: '2026-11-12T13:30:00Z',
    timeZone: 'Asia/Bishkek',
    elapsedDays: 28,
    optedOut: 'none',
    rebook: { action: 'slots', preset: { branchId: 'b1', staffId: 's1', serviceIds: ['sv1'] }, webPath: '/b/barber-x/booking?branch=b1&staff=s1&services=sv1' },
    ...patch,
});
