import { AppShellHeaderFrame } from './AppShellHeaderFrame';
import { AuthStatusServer } from './AuthStatusServer';
import { Logo } from './Logo';
import { MobileHeaderMenu } from './MobileHeaderMenu';
import { LanguageSwitcher } from './i18n/LanguageSwitcher';

import type { ShellAccount } from '@/lib/shellAccount';
import { getShellViewer } from '@/lib/shellViewer';

/**
 * A 64 px bar on the page surface with a hairline (client design §4.7). From 1024 px: wordmark,
 * language, «Мои записи» or «Войти», the account menu. Below: the wordmark and the burger, which
 * holds everything, so nothing overflows between 640 and 1024 px.
 */
export async function AppShellHeader() {
    const viewer = await getShellViewer();
    const account: ShellAccount | null = viewer.status === 'signed-in'
        ? { userId: viewer.userId, label: viewer.accountLabel, roles: viewer.roles }
        : null;
    return (
        <AppShellHeaderFrame>
            <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
                <div className="mr-auto flex min-w-0 items-center">
                    <Logo />
                </div>

                <div className="hidden lg:block">
                    <LanguageSwitcher />
                </div>

                <AuthStatusServer />

                <div className="shrink-0 lg:hidden">
                    <MobileHeaderMenu account={account} />
                </div>
            </div>
        </AppShellHeaderFrame>
    );
}
