import { AuthShell } from './AuthShell';

import { getServerLocale, getT } from '@/app/_components/i18n/server';

/** Auth route loading: the same column as the page it opens, a spinner and two skeleton rows. */
export async function AuthPageLoading() {
    const locale = await getServerLocale();
    const t = getT(locale);

    return (
        <section aria-busy="true" aria-live="polite">
            <AuthShell
                title={t('auth.loading.title', 'Готовим вход')}
                lead={t('auth.loading.description', 'Проверяем безопасное подключение и открываем способы входа.')}
            >
                <div className="flex justify-center py-1" aria-hidden="true">
                    <span className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--accent-fill)] motion-reduce:animate-none" />
                </div>
                <div aria-hidden="true" className="h-[52px] animate-pulse rounded-[var(--radius-control)] bg-[var(--surface-emphasis)] motion-reduce:animate-none" />
                <div aria-hidden="true" className="h-[52px] animate-pulse rounded-[var(--radius-control)] bg-[var(--surface-emphasis)] motion-reduce:animate-none" />
                <p className="pt-1 text-center text-xs text-[var(--text-secondary)]">
                    {t('auth.loading.hint', 'Обычно это занимает всего несколько секунд')}
                </p>
            </AuthShell>
        </section>
    );
}
