import type { Metadata } from 'next';

import { WorkTexts } from '@/app/_components/i18n/WorkTexts';
import { getT } from '@/app/_components/i18n/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('administrator.meta'), robots: { index: false, follow: false } };
}

/** The administrator of a salon (docs/ADMINISTRATOR.md). Every page checks the role itself: the invitation is opened without it. */
export default function AdministratorLayout({ children }: { children: React.ReactNode }) {
    return (
        <WorkTexts>
            <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6" data-testid="administrator-cabinet">{children}</main>
        </WorkTexts>
    );
}
