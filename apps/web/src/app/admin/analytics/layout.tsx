import { getT } from '@/app/_components/i18n/server';
import { AdminAnalyticsTabs } from '@/app/admin/_components/AdminAnalyticsTabs';
import { PageHeader } from '@/components/ui/PageHeader';

export const dynamic = 'force-dynamic';

export default async function AnalyticsLayout({ children }: { children: React.ReactNode }) {
    const t = await getT();

    return (
        <main className="min-h-screen">
            <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
                <PageHeader
                    title={t('admin.analytics.title', 'Аналитика платформы')}
                    description={t('admin.analytics.subtitle', 'Как идёт запуск: заявки, клиенты, записи и работа системы.')}
                />
                <AdminAnalyticsTabs />
                <section>{children}</section>
            </div>
        </main>
    );
}
