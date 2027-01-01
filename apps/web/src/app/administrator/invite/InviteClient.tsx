'use client';

import { fillText } from '@shared-client/fillText';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SignedInAs } from '@/components/SignedInAs';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { useInvitationLink } from '@/hooks/useInvitationLink';
import type { InvitationOffer } from '@/lib/administrator/team';

/** What the link offers and the one button that accepts it. */
export function InviteClient({ signedIn, account }: { signedIn: boolean; account: string | null }) {
    const { t } = useLanguage();
    const { token, offer, done, busy, error, accept } = useInvitationLink<InvitationOffer>({
        api: '/api/administrator/invitation', stored: 'kezek.administratorInvitation', signedIn, failed: t('administrator.failed'),
    });
    const text = 'text-[15px] text-[var(--text-primary)]';
    const note = 'text-sm text-[var(--text-secondary)]';
    const who = <SignedInAs account={account} back="/administrator/invite" />;

    function body() {
        if (done !== null) {
            return (
                <>
                    <p role="status" className={text}>{fillText(t('administrator.invite.done'), { business: done })}</p>
                    <Link className={buttonStyles({ size: 'lg', fullWidth: true })} href="/administrator">{t('administrator.invite.open')}</Link>
                </>
            );
        }
        if (token === undefined) return null;
        if (token === null) return <p className={text}>{t('administrator.invite.missing')}</p>;
        if (!signedIn) {
            return (
                <>
                    <p className={text}>{t('administrator.invite.signIn')}</p>
                    <Link className={buttonStyles({ size: 'lg', fullWidth: true })} href={`/auth/sign-in?redirect=${encodeURIComponent('/administrator/invite')}`}>{t('administrator.invite.signInButton')}</Link>
                </>
            );
        }
        if (!offer || offer.accepted) return error ? who : <p role="status" className={text}>{t('administrator.invite.loading')}</p>;
        return (
            <>
                <p className={text}>{fillText(t('administrator.invite.offer'), { business: offer.business_name })}</p>
                <p className={text}>{offer.all_branches ? t('administrator.invite.whereAll') : t('administrator.invite.where').replace('{branches}', () => offer.branches.join(', '))}</p>
                <p className={note}>{t('administrator.invite.can')}</p>
                <p className={note}>{t('administrator.closed')}</p>
                {who}
                <Button type="button" size="lg" fullWidth isLoading={busy} onClick={() => void accept()}>{t('administrator.invite.accept')}</Button>
            </>
        );
    }

    return (
        <div className="mx-auto max-w-xl space-y-4" data-testid="administrator-invite">
            <PageHeader title={t('administrator.invite.title')} />
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {body()}
        </div>
    );
}
