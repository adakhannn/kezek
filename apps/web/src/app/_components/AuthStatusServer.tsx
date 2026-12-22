import { unstable_noStore as noStore } from 'next/cache';

import { BUSINESS_APPLY_HREF } from './BusinessEntryLinks';
import { RoleAndBusinessSwitcher } from './RoleAndBusinessSwitcher';
import { SignInButton } from './SignInButton';
import { getT } from './i18n/server';

import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { ShellAccount } from '@/lib/shellAccount';
import { getShellViewer } from '@/lib/shellViewer';

export const dynamic = 'force-dynamic';

const HEADER_LINK =
    'kz-select inline-flex min-h-11 items-center whitespace-nowrap rounded-[var(--radius-control)] px-3 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/**
 * The right side of the header on ≥ 1024 px (client design §4.7): «Войти» when signed out,
 * otherwise «Мои записи» and the account menu with the other cabinets and «Выйти».
 */
export async function AuthStatusServer() {
    noStore();

    const viewer = await getShellViewer();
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
            <div className="hidden items-center gap-1 lg:flex">
                <Link href={BUSINESS_APPLY_HREF} className={HEADER_LINK}>
                    {t('cabinet.forBusiness.connect', 'Подключить бизнес')}
                </Link>
                <SignInButton className={buttonStyles({ variant: 'outline', size: 'md' })} />
            </div>
        );
    }

    const account: ShellAccount = { userId: viewer.userId, label: viewer.accountLabel, roles: viewer.roles };

    return (
        <div className="hidden items-center gap-1 lg:flex">
            {viewer.roles.hasCabinet ? (
                <Link
                    href="/cabinet"
                    className={HEADER_LINK}
                >
                    {t('header.myBookings', 'Мои записи')}
                </Link>
            ) : null}
            <RoleAndBusinessSwitcher key={account.userId} account={account} />
        </div>
    );
}
