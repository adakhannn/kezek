import type { Metadata } from 'next';

import { WeeklyDigestUnsubscribeClient } from './WeeklyDigestUnsubscribeClient';

import { getT } from '@/app/_components/i18n/server';
import { weeklyDigestUnsubscribe } from '@/lib/weeklyDigest/weeklyDigestHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The unsubscribe link of the weekly digest letter (docs/digest/WEEKLY_DIGEST.md): no sign-in, the token in the path is
 * the proof. Opening the page changes nothing (mail scanners open links); the button posts to
 * /api/weekly-digest/unsubscribe/[token]. Not indexed, no referrer leaves it.
 */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('reports.digest.unsubscribe.title'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function WeeklyDigestUnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const view = await weeklyDigestUnsubscribe(token, false);
    return <WeeklyDigestUnsubscribeClient token={token} view={view} />;
}
