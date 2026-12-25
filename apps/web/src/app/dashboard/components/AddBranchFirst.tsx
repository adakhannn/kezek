'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { buttonStyles } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';

/** Services and masters belong to a branch: without one their forms cannot be saved, so the page offers the branch instead. */
export function AddBranchFirst() {
    const { t } = useLanguage();
    return (
        <EmptyState
            title={t('branches.first.title', 'Сначала добавьте филиал')}
            description={t('branches.first.hint', 'Услуги и мастера относятся к филиалу: у него есть адрес и часы работы.')}
            action={
                <Link href="/dashboard/branches/new" className={buttonStyles({ variant: 'primary', size: 'md' })} data-testid="add-branch-first">
                    {t('branches.addBranch', 'Добавить филиал')}
                </Link>
            }
        />
    );
}
