
import { getT } from './_components/i18n/server';

import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

/**
 * 404 (direction C §5.12): a centred 400 px column on the canvas, a 48 raised circle with a compass,
 * «Такой страницы нет», «Возможно, ссылка устарела.», ink «На главную» and outline «Мои записи».
 */
export default async function NotFound() {
    const t = await getT();

    return (
        <div className="mx-auto flex min-h-[60vh] w-full max-w-[25rem] flex-col items-center justify-center px-4 py-12 text-center" data-testid="not-found">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--text-primary)]" aria-hidden="true">
                <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="9" />
                    <path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z" />
                </svg>
            </span>
            <h1 className="kz-type-title mt-4 text-[var(--text-primary)]">{t('common.notFound.title', 'Такой страницы нет')}</h1>
            <p className="kz-type-body mt-2 text-[var(--text-secondary)]">{t('common.notFound.description', 'Возможно, ссылка устарела.')}</p>
            <div className="mt-6 flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
                <Link href="/" className={buttonStyles({ variant: 'primary', className: 'sm:min-w-40' })}>
                    {t('error.general.action.home', 'На главную')}
                </Link>
                <Link href="/cabinet" className={buttonStyles({ variant: 'outline', className: 'sm:min-w-40' })}>
                    {t('header.myBookings', 'Мои записи')}
                </Link>
            </div>
        </div>
    );
}
