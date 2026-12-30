import { unstable_noStore as noStore } from 'next/cache';

import { RoleAndBusinessSwitcher } from './RoleAndBusinessSwitcher';
import { SignInButton } from './SignInButton';
import { BUSINESS_PAGE_HREF } from './businessLinks';
import { getT } from './i18n/server';

import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { hasWorkspace, type ShellAccount } from '@/lib/shellAccount';
import { getViewerAtHand } from '@/lib/viewerAtHand';

export const dynamic = 'force-dynamic';

const HEADER_LINK =
    'kz-on-facade kz-select inline-flex min-h-11 items-center whitespace-nowrap rounded-[var(--radius-control)] px-3 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** «Мои записи» and, for who has no workspace, «Для бизнеса» on ≥ 1024 px. Below they are in the burger and in the bar of a phone. */
export async function HeaderLinks() {
    noStore();

    const { viewer } = await getViewerAtHand();
    if (viewer.status === 'unavailable') return null;
    const t = await getT();
    return (
        <nav aria-label={t('header.sections')} className="hidden items-center gap-1 lg:flex">
            <Link href="/cabinet/bookings" className={HEADER_LINK}>
                {t('header.myBookings', 'Мои записи')}
            </Link>
            {viewer.status === 'signed-in' && hasWorkspace(viewer.roles) ? null : (
                <Link href={BUSINESS_PAGE_HREF} className={HEADER_LINK}>
                    {t('cabinet.forBusiness.title', 'Для бизнеса')}
                </Link>
            )}
        </nav>
    );
}

/** The right side of the header on ≥ 1024 px (client design §4.7): «Войти», or the account menu with the cabinets and «Выйти». */
export async function AuthStatusServer() {
    noStore();

    const { viewer } = await getViewerAtHand();
    const t = await getT();
    if (viewer.status === 'unavailable') {
        return (
            <div className="hidden items-center lg:flex">
                <span className="rounded-[var(--radius-control)] bg-[var(--status-warning-soft)] px-3 py-2 text-sm font-medium text-[var(--text-primary)]">
                    {t('header.auth.serviceUnavailable', 'Сервис временно недоступен')}
                </span>
            </div>
        );
    }

    if (viewer.status === 'anonymous') {
        // Outline: the page's own primary («Записаться») stays the one filled button on the screen.
        return (
            <div className="hidden items-center lg:flex">
                <SignInButton className={buttonStyles({ variant: 'outline', size: 'md', className: 'kz-on-facade' })} />
            </div>
        );
    }

    const account: ShellAccount = { userId: viewer.userId, label: viewer.accountLabel, roles: viewer.roles };

    return (
        <div className="hidden items-center lg:flex">
            <RoleAndBusinessSwitcher key={account.userId} account={account} />
        </div>
    );
}
