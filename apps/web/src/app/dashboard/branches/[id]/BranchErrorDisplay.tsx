'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

export default function BranchErrorDisplay() {
    const { t } = useLanguage();

    return (
        <main className="mx-auto flex min-h-[50vh] max-w-2xl items-center justify-center p-6">
            <section className="w-full rounded-2xl border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] p-6 text-center">
                <h1 className="text-xl font-semibold text-[var(--status-danger-text)]">
                    {t('branches.error.loadTitle', 'Не удалось открыть филиал')}
                </h1>
                <p className="mt-2 text-sm text-[var(--text-secondary)]">
                    {t('branches.error.loadDescription', 'Попробуйте обновить страницу. Если ошибка повторится, вернитесь к списку филиалов.')}
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-3">
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="rounded-xl bg-[var(--ink-fill)] px-4 py-2 text-sm font-medium text-[var(--on-ink)] transition hover:brightness-110"
                    >
                        {t('branches.error.reload', 'Обновить страницу')}
                    </button>
                    <Link
                        href="/dashboard/branches"
                        className="rounded-xl border border-[var(--border-default)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--surface-raised)]"
                    >
                        {t('branches.error.backToList', 'К списку филиалов')}
                    </Link>
                </div>
            </section>
        </main>
    );
}

