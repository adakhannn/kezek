import { isTelegramReminderRoute, isTelegramReminderSnoozed } from '@/app/_components/TelegramReminderBanner';

test('the reminder belongs to the cabinet, a booking and the home of a master; «Моя очередь» says itself how the client will be told', () => {
    expect(['/cabinet', '/cabinet/bookings', '/booking/b-1', '/staff'].map(isTelegramReminderRoute)).toEqual([true, true, true, true]);
    expect(['/cabinet/queue', '/', '/b/salon', '/staff/bookings', '/dashboard', null].map(isTelegramReminderRoute)).toEqual([false, false, false, false, false, false]);
});

describe('TelegramReminderBanner snooze', () => {
    const now = 1_800_000_000_000;

    it('stays hidden until the saved reminder time', () => {
        expect(isTelegramReminderSnoozed(String(now + 1_000), now)).toBe(true);
    });

    it('becomes available after the reminder time', () => {
        expect(isTelegramReminderSnoozed(String(now - 1), now)).toBe(false);
        expect(isTelegramReminderSnoozed('invalid', now)).toBe(false);
        expect(isTelegramReminderSnoozed(null, now)).toBe(false);
    });
});
