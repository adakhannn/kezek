import Link from 'next/link';

import { getT } from './_components/i18n/server';

export default async function NotFound() {
    const t = await getT();

    return (
        <div className="mx-auto flex min-h-[60vh] w-full max-w-[28rem] items-center justify-center px-4 py-12">
            <section className="w-full text-center sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-8">
                <p className="type-caption mb-3 uppercase tracking-[0.2em] text-[var(--text-secondary)]">404</p>
                <h1 className="type-page-title text-[var(--text-primary)]">{t('common.notFound.title', 'Страница не найдена')}</h1>
                <p className="type-body mt-3 text-[var(--text-secondary)]">
                    {t(
                        'common.notFound.description',
                        'Возможно, ссылка устарела или в адресе есть ошибка. Вернитесь на главную страницу или войдите в аккаунт, чтобы продолжить работу.',
                    )}
                </p>
                <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                    <Link
                        href="/"
                        className="inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-5 text-sm font-semibold text-[var(--accent-on-fill)] hover:bg-[var(--accent-fill-pressed)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    >
                        {t('error.general.action.home', 'На главную')}
                    </Link>
                    <Link
                        href="/auth/sign-in"
                        className="inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-default)] px-5 text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    >
                        {t('header.signIn', 'Войти')}
                    </Link>
                </div>
            </section>
        </div>
    );
}
