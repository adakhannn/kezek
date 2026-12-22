// apps/web/src/app/staff/finance/components/Tabs.tsx

import type { TabKey } from '../types';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

interface TabsProps {
    activeTab: TabKey;
    onTabChange: (tab: TabKey) => void;
    itemsCount: number;
    showStats: boolean;
}

export function Tabs({ activeTab, onTabChange, itemsCount, showStats }: TabsProps) {
    const { t } = useLanguage();

    return (
        <div className="flex flex-wrap gap-2 bg-[var(--surface-raised)] p-1.5 sm:p-1 rounded-lg">
            <button
                onClick={() => onTabChange('shift')}
                className={`px-3 py-2 sm:px-4 rounded-lg font-medium text-sm sm:text-base transition-all duration-200 whitespace-nowrap ${
                    activeTab === 'shift'
                        ? 'bg-[var(--surface-raised)] text-[var(--accent-text)] border border-[var(--border-default)]'
                        : 'bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] hover:bg-[var(--surface-raised)]'
                }`}
            >
                {t('staff.finance.tabs.shift', 'Текущая смена')}
            </button>
            <button
                onClick={() => onTabChange('clients')}
                className={`px-3 py-2 sm:px-4 rounded-lg font-medium text-sm sm:text-base transition-all duration-200 whitespace-nowrap ${
                    activeTab === 'clients'
                        ? 'bg-[var(--surface-raised)] text-[var(--accent-text)] border border-[var(--border-default)]'
                        : 'bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] hover:bg-[var(--surface-raised)]'
                }`}
            >
                {t('staff.finance.tabs.clients', 'Клиенты')} {itemsCount > 0 && `(${itemsCount})`}
            </button>
            {showStats && (
                <button
                    onClick={() => onTabChange('stats')}
                    className={`px-3 py-2 sm:px-4 rounded-lg font-medium text-sm sm:text-base transition-all duration-200 whitespace-nowrap ${
                        activeTab === 'stats'
                            ? 'bg-[var(--surface-raised)] text-[var(--accent-text)] border border-[var(--border-default)]'
                            : 'bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] hover:bg-[var(--surface-raised)]'
                    }`}
                >
                    {t('staff.finance.tabs.stats', 'Статистика')}
                </button>
            )}
        </div>
    );
}

