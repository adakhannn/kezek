'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { KezekMonthStats } from '@/lib/kezekMonthStats';

/** «Kezek в этом месяце» (audit P18): three numbers of what the service brought since the 1st of the month. */
export function KezekMonthCard({ stats }: { stats: KezekMonthStats | null | undefined }) {
    const { t } = useLanguage();
    if (!stats) return null;
    const items = [
        { key: 'online', value: stats.onlineBookings, label: t('dashboard.kezekMonth.online', 'онлайн-записей') },
        { key: 'newClients', value: stats.newClients, label: t('dashboard.kezekMonth.newClients', 'новых клиентов') },
        { key: 'reviews', value: stats.reviews, label: t('dashboard.kezekMonth.reviews', 'новых отзывов') },
    ];
    return (
        <section aria-labelledby="kezek-month-title" data-testid="kezek-month" className="rounded-2xl border border-[var(--border-subtle,#e5e7eb)] bg-[var(--surface-raised,#fff)] px-4 py-4 sm:px-6">
            <h2 id="kezek-month-title" className="type-label uppercase tracking-[0.08em] [color:var(--text-secondary)]">
                {t('dashboard.kezekMonth.title', 'Kezek в этом месяце')}
            </h2>
            <dl className="mt-3 grid grid-cols-3 gap-3">
                {items.map((item) => (
                    <div key={item.key} data-testid={`kezek-month-${item.key}`}>
                        <dd className="type-title kz-tabular [color:var(--text-primary)]">{item.value}</dd>
                        <dt className="type-caption [color:var(--text-secondary)]">{item.label}</dt>
                    </div>
                ))}
            </dl>
            <p className="type-caption mt-3 [color:var(--text-muted)]">
                {t('dashboard.kezekMonth.hint', 'С 1-го числа. Новые клиенты — те, кто впервые пришёл к вам в этом месяце.')}
            </p>
        </section>
    );
}
