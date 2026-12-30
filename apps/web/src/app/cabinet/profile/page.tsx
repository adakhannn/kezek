// apps/web/src/app/cabinet/profile/page.tsx
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import ProfilePageClient from './ProfilePageClient';

import { getT } from '@/app/_components/i18n/server';
import { getShellViewer } from '@/lib/shellViewer';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('cabinet.meta.title', 'Kelchi — личный кабинет') };
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function ProfilePage() {
    // The header has asked the same: the page waits for nothing of its own.
    const viewer = await getShellViewer();
    if (viewer.status !== 'signed-in') redirect('/auth/sign-in');

    return <ProfilePageClient roles={viewer.roles} />;
}

