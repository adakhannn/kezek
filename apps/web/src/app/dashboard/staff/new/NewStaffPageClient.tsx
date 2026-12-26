'use client';

import { useState } from 'react';

import NewByName from '../NewByName';
import { NewCardResult, type NewCard } from '../NewCardSetup';
import NewFromUser from '../NewFromUser';
import { SelfStaffButton } from '../SelfStaffButton';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AddBranchFirst } from '@/app/dashboard/components/AddBranchFirst';
import type { CardBranch } from '@/lib/newCardSetup';

/** The same three ways as the app's ManageStaffNewScreen: yourself, by name, by Kelchi account. */
export default function NewStaffPageClient({
    branches,
    bizName = null,
    canAddSelfAsStaff = false,
    linkStaff = null,
}: {
    branches: CardBranch[];
    /** For the text that goes with an invitation. */
    bizName?: string | null;
    canAddSelfAsStaff?: boolean;
    linkStaff?: { id: string; name: string } | null;
}) {
    const { t } = useLanguage();
    const [card, setCard] = useState<NewCard | null>(null);

    function content() {
        if (card) return <NewCardResult card={card} bizName={bizName} more={linkStaff ? null : () => setCard(null)} />;
        if (linkStaff) return <NewFromUser branches={branches} linkStaff={linkStaff} onCreated={setCard} />;
        if (branches.length === 0) return <AddBranchFirst />;
        return (
            <>
                {canAddSelfAsStaff ? (
                    <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-raised)] p-4">
                        <SelfStaffButton onCreated={setCard} />
                    </section>
                ) : null}
                <NewByName branches={branches} onCreated={setCard} />
                <details className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                    <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                        <h2 className="font-semibold text-[var(--text-primary)]">{t('staff.new.byAccount.title', 'Пригласить по аккаунту Kelchi')}</h2>
                        <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <div className="border-t border-[var(--border-subtle)] p-4">
                        <NewFromUser branches={branches} onCreated={setCard} />
                    </div>
                </details>
            </>
        );
    }

    return (
        <main className="mx-auto max-w-3xl p-4 sm:p-6 space-y-6">
            <h1 className="text-2xl font-semibold">
                {linkStaff ? t('staff.detail.linkAccount', 'Связать с аккаунтом') : t('staff.new.title', 'Добавить сотрудника')}
            </h1>
            {content()}
        </main>
    );
}
