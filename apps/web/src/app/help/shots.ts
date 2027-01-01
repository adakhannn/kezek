import type { HelpRole } from '@shared-client/help';

/** The size of a picture in its file: e2e/help-shots.spec.ts takes 390 × 560 CSS pixels at 2x. */
export const HELP_SHOT = { width: 780, height: 1120 };

/**
 * Topics with a picture, public/help/<language>/<role>-<topic>.webp: the screen the topic speaks about, with the number
 * of the step on the place that step names (docs/HELP.md). The pictures are taken by e2e/help-shots.spec.ts;
 * helpShots.test.ts compares this list with the files.
 */
export const HELP_SHOTS: Partial<Record<HelpRole, readonly string[]>> = {
    master: ['bookings', 'link', 'shift', 'queue', 'schedule', 'cannot', 'review', 'supplies'],
    administrator: ['day', 'new', 'change', 'phone', 'queue', 'clients', 'link'],
    owner: [
        'link', 'services', 'branches', 'team', 'administrator', 'schedule', 'bookings', 'clients', 'packages', 'promotions', 'money', 'reports', 'reviews', 'supplies',
        'sections',
    ],
};

export const helpShot = (role: HelpRole, topic: string, locale: string): string | null =>
    HELP_SHOTS[role]?.includes(topic) ? `/help/${locale}/${role}-${topic}.webp` : null;
