'use client';

import NewByName from '../NewByName';
import NewFromUser from '../NewFromUser';
import { SelfStaffButton } from '../SelfStaffButton';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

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

    return (
        <main className="mx-auto max-w-3xl p-6 space-y-6">
            <h1 className="text-2xl font-semibold">{t('staff.new.title', 'Добавить сотрудника')}</h1>
            {canAddSelfAsStaff ? (
                <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/30">
                    <SelfStaffButton />
                </section>
            ) : null}
            <NewByName branches={branches} />
            <section className="space-y-3">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('staff.new.byAccount.title', 'Пригласить по аккаунту Kezek')}</h2>
                <NewFromUser branches={branches} />
            </section>
        </main>
    );
}
