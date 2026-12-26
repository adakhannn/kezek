'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

/**
 * Whose account will take what an invitation offers, and the way to another one: on a shared computer the person who reads the page may not be the one
 * who is signed in. `back` is the page itself; the token of the link stays in the tab.
 */
export function SignedInAs({ account, back }: { account: string | null; back: string }) {
    const { t } = useLanguage();
    return (
        <p className="text-sm text-[var(--text-secondary)]" data-testid="signed-in-as">
            {account ? <span className="break-words">{t('cabinet.invite.signedInAs').replace('{account}', () => account)} </span> : null}
            <Link className="inline-block py-3 font-medium text-[var(--text-primary)] underline underline-offset-4" href={`/auth/sign-in?switch=1&redirect=${encodeURIComponent(back)}`}>
                {t('cabinet.invite.otherAccount')}
            </Link>
        </p>
    );
}
