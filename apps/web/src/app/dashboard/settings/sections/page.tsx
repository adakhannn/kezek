
import { SectionsSettingsClient } from './SectionsSettingsClient';

import { getT } from '@/app/_components/i18n/server';
import { AlertBanner } from '@/components/ui/AlertBanner';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { getBizContextForManagers } from '@/lib/authBiz';
import { canEditSections } from '@/lib/sections/businessSections';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md): the owner, or a platform admin for support. */
export default async function SectionsSettingsPage() {
    const t = await getT();
    const context = await getBizContextForManagers();
    if (!await canEditSections(context)) {
        return (
            <main className="mx-auto max-w-4xl p-6">
                <AlertBanner variant="danger" title={t('business.contactSettings.noAccessTitle')} message={t('business.contactSettings.noAccessDescription')} />
            </main>
        );
    }
    return (
        <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <Link href="/dashboard/settings" className="inline-block text-sm font-semibold text-[var(--accent-text)]">← {t('dashboard.nav.settings')}</Link>
            <PageHeader title={t('sections.title')} description={t('sections.description')} />
            <SectionsSettingsClient bizId={context.bizId} />
        </main>
    );
}
