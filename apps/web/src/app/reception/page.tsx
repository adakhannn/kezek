import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ReceptionClient } from './ReceptionClient';

import { getT } from '@/app/_components/i18n/server';
import { receptionConfigured } from '@/lib/reception/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('reception.meta'), robots: { index: false, follow: false } };
}

/** The shared tablet of the reception (docs/RECEPTION_DESK.md). The page knows nothing by itself: everything is asked by /api/reception. */
export default function ReceptionPage() {
    if (!receptionConfigured()) notFound();
    return <ReceptionClient build={process.env.VERCEL_GIT_COMMIT_SHA ?? null} />;
}
