'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PageHeader } from '@/components/ui/PageHeader';
import { Select } from '@/components/ui/Select';
import type { AdministratorBranch } from '@/lib/administrator/access';

type Tab = 'day' | 'queue' | 'new';
const PATHS: Record<Tab, string> = { day: '/administrator', queue: '/administrator/queue', new: '/administrator/new' };

/** The address of a tab keeps the branch and the day. */
export function deskPath(tab: Tab, branchId: string, day?: string): string {
    return `${PATHS[tab]}?${new URLSearchParams({ branch: branchId, ...(day ? { day } : {}) })}`;
}

/** The title, the branch and the three sections of the cabinet. Two businesses are told apart by their names. */
export function DeskHeader({ tab, branches, branchId, day }: { tab: Tab; branches: AdministratorBranch[]; branchId: string; day?: string }) {
    const { t } = useLanguage();
    const router = useRouter();
    const severalBusinesses = new Set(branches.map(({ bizId }) => bizId)).size > 1;
    const chosen = branches.find(({ id }) => id === branchId);
    const labels: Record<Tab, string> = { day: t('administrator.tab.day'), queue: t('administrator.tab.queue'), new: t('administrator.tab.new') };
    return (
        <div className="space-y-4">
            <PageHeader title={t('administrator.title')} description={chosen ? `${chosen.bizName} · ${chosen.name}` : undefined} />
            {branches.length > 1 ? (
                <Select containerClassName="max-w-sm" label={t('administrator.branch')} value={branchId} onChange={(event) => router.push(deskPath(tab, event.target.value, tab === 'queue' ? undefined : day))}>
                    {branches.map((branch) => <option key={branch.id} value={branch.id}>{severalBusinesses ? `${branch.bizName} · ${branch.name}` : branch.name}</option>)}
                </Select>
            ) : null}
            <nav className="flex flex-wrap gap-2" aria-label={t('administrator.title')}>
                {(Object.keys(PATHS) as Tab[]).map((key) => (
                    <Link
                        key={key}
                        href={deskPath(key, branchId, key === 'queue' ? undefined : day)}
                        aria-current={key === tab ? 'page' : undefined}
                        className={`inline-flex min-h-11 items-center rounded-[var(--radius-control)] px-4 text-[15px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${key === tab ? 'bg-[var(--selected-fill)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-raised)]'}`}
                    >
                        {labels[key]}
                    </Link>
                ))}
            </nav>
        </div>
    );
}
