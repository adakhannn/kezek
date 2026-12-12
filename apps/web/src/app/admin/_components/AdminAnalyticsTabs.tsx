import { Suspense } from 'react';

import { getT } from '@/app/_components/i18n/server';
import { Tabs } from '@/components/ui/Tabs';

/** Platform analytics tabs: «Запуск» (/admin/analytics, the default) and «Воронка» (/admin/funnel-analytics). */
export async function AdminAnalyticsTabs() {
    const t = await getT();
    return (
        <Suspense fallback={null}>
            <Tabs
                value=""
                items={[
                    { href: '/admin/analytics', key: 'launch', label: t('admin.analytics.tabs.launch', 'Запуск') },
                    { href: '/admin/funnel-analytics', key: 'funnel', label: t('admin.analytics.tabs.funnel', 'Воронка') },
                ]}
                className="w-full max-w-md"
                stretch
            />
        </Suspense>
    );
}
