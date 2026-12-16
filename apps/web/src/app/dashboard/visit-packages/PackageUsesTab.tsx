'use client';

import { formatInTimeZone } from 'date-fns-tz';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { FinancePackagesSection } from '@/app/dashboard/finance/components/FinancePackagesSection';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';

/** The visits taken from packages in a month, with the undo of a wrong one: reachable here also while «Финансы» are off. */
export function PackageUsesTab() {
    const { t, locale } = useLanguage();
    const timeZone = useBusinessTimeZone();
    const [month, setMonth] = useState(() => formatInTimeZone(new Date(), timeZone, 'yyyy-MM'));
    return (
        <div className="space-y-4">
            <label className="block space-y-1">
                <span className="type-label text-[var(--text-primary)]">{t('dashboard.visitPackages.usesMonth')}</span>
                <input type="month" value={month} onChange={(event) => { if (event.target.value) setMonth(event.target.value); }}
                    className="block min-h-11 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-base text-[var(--text-primary)]" />
            </label>
            <FinancePackagesSection period="month" date={`${month}-01`} branchId="all" locale={locale} t={t} usesOnly />
        </div>
    );
}
