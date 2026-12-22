'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { PackageUsesTab } from './PackageUsesTab';
import SoldPackagesListClient from './SoldPackagesListClient';
import VisitPackagesListClient from './VisitPackagesListClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type TabKey = 'plans' | 'sold' | 'uses';

export default function VisitPackagesPageClient() {
    const { t } = useLanguage();
    const [tab, setTab] = useState<TabKey>(useSearchParams()?.get('tab') === 'sold' ? 'sold' : 'plans');

    return (
        <div className="px-3 sm:px-4 lg:px-8 py-4 sm:py-6 lg:py-8 space-y-4 sm:space-y-6">
            <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-2">
                <button
                    type="button"
                    onClick={() => setTab('plans')}
                    className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${
                        tab === 'plans'
                            ? 'bg-[var(--surface-card)] border border-b-0 border-[var(--border-subtle)] -mb-0.5 text-[var(--accent-text)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                    {t('dashboard.visitPackages.tabPlans', 'Типы пакетов')}
                </button>
                <button
                    type="button"
                    onClick={() => setTab('sold')}
                    className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${
                        tab === 'sold'
                            ? 'bg-[var(--surface-card)] border border-b-0 border-[var(--border-subtle)] -mb-0.5 text-[var(--accent-text)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                    {t('dashboard.visitPackages.tabSold', 'Проданные пакеты')}
                </button>
                <button
                    type="button"
                    onClick={() => setTab('uses')}
                    className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors ${
                        tab === 'uses'
                            ? 'bg-[var(--surface-card)] border border-b-0 border-[var(--border-subtle)] -mb-0.5 text-[var(--accent-text)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                    {t('dashboard.visitPackages.tabUses')}
                </button>
            </div>

            {tab === 'plans' && <VisitPackagesListClient />}
            {tab === 'sold' && <SoldPackagesListClient />}
            {tab === 'uses' && <PackageUsesTab />}
        </div>
    );
}
