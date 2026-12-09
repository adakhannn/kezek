import type { Metadata } from 'next';

import { ReturnReminderClient } from './ReturnReminderClient';

import { getT } from '@/app/_components/i18n/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The page of a return-reminder link (return reminders CONTRACT §5B): no sign-in, the token in the path
 * is the proof. Not indexed (robots.ts also disallows /rr), and no referrer leaves it, so the token is
 * not passed on. The page itself reads through POST /api/return-reminders/view (token in the body,
 * read-only); `?stop=1` (the «Больше не напоминать» link of a message) opens on the opt-out block.
 */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return {
        title: t('returnReminders.page.metaTitle'),
        robots: { index: false, follow: false },
        referrer: 'no-referrer',
    };
}

export default async function ReturnReminderPage({
    params,
    searchParams,
}: {
    params: Promise<{ token: string }>;
    searchParams?: Promise<{ stop?: string | string[] }>;
}) {
    const { token } = await params;
    const query = (await searchParams) ?? {};
    return <ReturnReminderClient token={token} stop={query.stop === '1'} />;
}
