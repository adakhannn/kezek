import { NameReminderBanner } from './NameReminderBanner';
import { TelegramReminderBanner } from './TelegramReminderBanner';

import { getViewerAtHand } from '@/lib/viewerAtHand';

/**
 * Shows at most one reminder: a missing profile name first, then Telegram notifications. The
 * decision uses the viewer the header has at hand; profile saves and Telegram
 * linking refresh the router, sign-in and sign-out refresh it through AuthStatusUpdater.
 */
export async function ReminderBanners() {
    const { viewer } = await getViewerAtHand();
    if (viewer.status !== 'signed-in') return null;
    if (viewer.reminder === 'name') return <NameReminderBanner />;
    if (viewer.reminder === 'telegram') return <TelegramReminderBanner key={viewer.userId} userId={viewer.userId} />;
    return null;
}
