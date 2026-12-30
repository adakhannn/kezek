jest.mock('server-only', () => ({}), { virtual: true });

const mockViewer = jest.fn();
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: async () => ({ viewer: mockViewer() }) }));

import { NameReminderBanner } from '@/app/_components/NameReminderBanner';
import { ReminderBanners } from '@/app/_components/ReminderBanners';
import { TelegramReminderBanner } from '@/app/_components/TelegramReminderBanner';

const signedIn = (reminder: 'name' | 'telegram' | null) => ({
    status: 'signed-in',
    userId: 'user-1',
    accountLabel: 'Name',
    roles: { hasDashboard: false, hasStaff: false, hasCabinet: true, hasAdmin: false },
    reminder,
});

test('renders the reminder the viewer at hand asks for, and nothing otherwise', async () => {
    mockViewer.mockReturnValueOnce(signedIn('name'));
    expect((await ReminderBanners())?.type).toBe(NameReminderBanner);

    mockViewer.mockReturnValueOnce(signedIn('telegram'));
    const telegram = await ReminderBanners();
    expect(telegram?.type).toBe(TelegramReminderBanner);
    expect(telegram?.props).toEqual({ userId: 'user-1' });

    mockViewer.mockReturnValueOnce(signedIn(null));
    expect(await ReminderBanners()).toBeNull();
    mockViewer.mockReturnValueOnce({ status: 'anonymous' });
    expect(await ReminderBanners()).toBeNull();
    mockViewer.mockReturnValueOnce({ status: 'unavailable' });
    expect(await ReminderBanners()).toBeNull();
});
