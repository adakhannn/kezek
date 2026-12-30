import 'server-only';

import { cache } from 'react';

import { hasBusinessDashboardAccess } from '@/lib/cabinetAccess';
import type { ShellRoles } from '@/lib/shellAccount';
import { getViewer } from '@/lib/viewer';

/** Which reminder banner the shell shows: a missing name first, then Telegram notifications. */
export type ShellReminder = 'name' | 'telegram' | null;

export type ShellViewer =
    | { status: 'unavailable' }
    | { status: 'anonymous' }
    | {
          status: 'signed-in';
          userId: string;
          /** Profile name, else the sign-in e-mail or phone; null when there is none. */
          accountLabel: string | null;
          roles: ShellRoles;
          reminder: ShellReminder;
      };

async function loadShellViewer(): Promise<ShellViewer> {
    const viewer = await getViewer();
    if (viewer.status !== 'signed-in') return viewer;
    const { user, account } = viewer;

    let reminder: ShellReminder = null;
    // Reminders need a profile that was actually read; the platform admin never gets them.
    if (account && !account.superAdmin) {
        if (!account.fullName) reminder = 'name';
        else if (!account.telegram) reminder = 'telegram';
    }

    return {
        status: 'signed-in',
        userId: user.id,
        accountLabel: account?.fullName || user.email || user.phone || null,
        roles: {
            hasDashboard: !!account && hasBusinessDashboardAccess(account.superAdmin, account.owner),
            hasStaff: !!account && (account.staffCard || account.staffRole),
            hasAdministrator: !!account?.administrator,
            hasCabinet: true,
            hasAdmin: !!account?.superAdmin,
        },
        reminder,
    };
}

/**
 * Identity of the viewer for the app shell (header, account menu, reminder banners), loaded once
 * per request on the server. The shell used to ask the browser to repeat the same user, role and
 * profile queries in four components on every page.
 */
export const getShellViewer = cache(loadShellViewer);
