import ClientsPageClient from './ClientsPageClient';

import { getT } from '@/app/_components/i18n/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Клиенты» of the business dashboard (client card step 1). The layout has already checked the owner / admin /
 * manager; the API checks the role again for the business in the request.
 */
export default async function ClientsPage() {
    const t = await getT();
    return (
        <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <div>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('clients.title', 'Клиенты')}</h1>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">
                    {t('clients.subtitle', 'Все, кто записывался в ваш бизнес, и те, кого вы добавили сами: визиты, неявки и сколько потрачено.')}
                </p>
            </div>
            <ClientsPageClient />
        </main>
    );
}
