import { AppShellHeaderFrame } from './AppShellHeaderFrame';
import { AuthStatusServer, HeaderLinks } from './AuthStatusServer';
import { Logo } from './Logo';
import { MobileHeaderMenu } from './MobileHeaderMenu';
import { SignOutDialog } from './SignOutDialog';
import { LanguageSwitcher } from './i18n/LanguageSwitcher';

import type { ShellAccount } from '@/lib/shellAccount';
import { getViewerAtHand } from '@/lib/viewerAtHand';

/**
 * A 64 px bar on the page surface with a hairline (client design §4.7); on the home page it is the top of the violet front. From
 * 1024 px: wordmark, «Мои записи», «Для бизнеса», language, «Войти» or the account menu. Below: the wordmark, the language and the
 * burger, which holds the rest, so nothing overflows between 320 and 1024 px. The language is never
 * inside the burger: a visitor who cannot read the page would not look for it there.
 */
export async function AppShellHeader() {
    const { viewer } = await getViewerAtHand();
    const account: ShellAccount | null = viewer.status === 'signed-in'
        ? { userId: viewer.userId, label: viewer.accountLabel, roles: viewer.roles }
        : null;
    return (
        <AppShellHeaderFrame>
            <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-1 px-4 sm:px-6 lg:gap-3 lg:px-8">
                <div className="mr-auto flex min-w-0 items-center">
                    <Logo />
                </div>

                <HeaderLinks />

                <LanguageSwitcher />

                <AuthStatusServer />

                <div className="shrink-0 lg:hidden">
                    <MobileHeaderMenu account={account} />
                </div>
                {account ? <SignOutDialog /> : null}
            </div>
        </AppShellHeaderFrame>
    );
}
