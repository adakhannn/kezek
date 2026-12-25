'use client';

import NewByName from '../NewByName';
import NewFromUser from '../NewFromUser';
import { SelfStaffButton } from '../SelfStaffButton';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AddBranchFirst } from '@/app/dashboard/components/AddBranchFirst';

type Branch = { id: string; name: string };

/** The same three ways as the app's ManageStaffNewScreen: yourself, by name, by Kezek account. */
export default function NewStaffPageClient({
    branches,
    canAddSelfAsStaff = false,
    linkStaff = null,
}: {
    branches: Branch[];
    canAddSelfAsStaff?: boolean;
    linkStaff?: { id: string; name: string } | null;
}) {
    const { t } = useLanguage();

    if (linkStaff) {
        return (
            <main className="mx-auto max-w-3xl p-6 space-y-4">
                <h1 className="text-2xl font-semibold">{t('staff.detail.linkAccount', 'Связать с аккаунтом')}</h1>
                <NewFromUser branches={branches} linkStaff={linkStaff} />
            </main>
        );
    }

    if (branches.length === 0) {
        return (
            <main className="mx-auto max-w-3xl p-6 space-y-6">
                <h1 className="text-2xl font-semibold">{t('staff.new.title', 'Добавить сотрудника')}</h1>
                <AddBranchFirst />
            </main>
        );
    }

    return (
        <main className="mx-auto max-w-3xl p-6 space-y-6">
            <h1 className="text-2xl font-semibold">{t('staff.new.title', 'Добавить сотрудника')}</h1>
            {canAddSelfAsStaff ? (
                <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-raised)] p-4">
                    <SelfStaffButton />
                </section>
            ) : null}
            <NewByName branches={branches} />
            <section className="space-y-3">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('staff.new.byAccount.title', 'Пригласить по аккаунту Kezek')}</h2>
                <NewFromUser branches={branches} />
            </section>
        </main>
    );
}
