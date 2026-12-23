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

    const tabs: { key: TabKey; label: string }[] = [
        { key: 'shift', label: t('staff.finance.tabs.shift', 'Текущая смена') },
        { key: 'clients', label: [t('staff.finance.tabs.clients', 'Клиенты'), itemsCount > 0 ? `(${itemsCount})` : ''].filter(Boolean).join(' ') },
        ...(showStats ? [{ key: 'stats' as const, label: t('staff.finance.tabs.stats', 'Статистика') }] : []),
    ];

    // The look of components/ui/Tabs: the open tab is the raised one.
    return (
        <div className="flex flex-wrap gap-1 rounded-[var(--radius-lg)] bg-[var(--surface-emphasis)] p-1" data-testid="finance-tabs">
            {tabs.map(({ key, label }) => (
                <button
                    key={key}
                    type="button"
                    aria-pressed={activeTab === key}
                    onClick={() => onTabChange(key)}
                    className={`motion-interactive min-h-11 whitespace-nowrap rounded-[var(--radius-md)] px-3 text-sm font-medium sm:px-4 sm:text-base ${
                        activeTab === key
                            ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                    {label}
                </button>
            ))}
        </div>
    );
}
