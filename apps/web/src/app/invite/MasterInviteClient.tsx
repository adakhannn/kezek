'use client';

import { fillText } from '@shared-client/fillText';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SignedInAs } from '@/components/SignedInAs';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { useInvitationLink } from '@/hooks/useInvitationLink';
import type { StaffLinkOffer } from '@/lib/staffInvitationLink';

/** Which business invites, to which card, and the one button that takes it. */
export function MasterInviteClient({ signedIn, account }: { signedIn: boolean; account: string | null }) {
    const { t } = useLanguage();
    const { token, offer, done, busy, error, accept } = useInvitationLink<StaffLinkOffer>({
        api: '/api/staff-invitations/link', stored: 'kezek.staffInvitation', signedIn, failed: t('cabinet.staffLink.failed'),
    });
    const text = 'text-[15px] text-[var(--text-primary)]';
    const who = <SignedInAs account={account} back="/invite" />;

    function body() {
        if (done !== null) {
            return (
                <>
                    <p role="status" className={text}>{fillText(t('cabinet.staffLink.done'), { business: done })}</p>
                    <Link className={buttonStyles({ size: 'lg', fullWidth: true })} href="/staff">{t('cabinet.staffLink.open')}</Link>
                </>
            );
        }
        if (token === undefined) return null;
        if (token === null) return <p className={text}>{t('cabinet.staffLink.missing')}</p>;
        if (!signedIn) {
            return (
                <>
                    <p className={text}>{t('cabinet.staffLink.signIn')}</p>
                    <Link className={buttonStyles({ size: 'lg', fullWidth: true })} href={`/auth/sign-in?redirect=${encodeURIComponent('/invite')}`}>{t('cabinet.staffLink.signInButton')}</Link>
                </>
            );
        }
        if (!offer) return error ? who : <p role="status" className={text}>{t('cabinet.staffLink.loading')}</p>;
        return (
            <>
                <p className={text}>{fillText(t('cabinet.staffLink.offer'), { business: offer.business_name })}</p>
                <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3">
                    <p className="text-sm text-[var(--text-secondary)]">{t('cabinet.staffLink.card')}</p>
                    <p className="mt-0.5 break-words font-medium text-[var(--text-primary)]">{[offer.staff_name, offer.branch_name].filter(Boolean).join(' · ')}</p>
                </div>
                <p className="text-sm text-[var(--text-secondary)]">{t('cabinet.staffLink.can')}</p>
                {who}
                <Button type="button" size="lg" fullWidth isLoading={busy} onClick={() => void accept()}>{t('cabinet.staffLink.accept')}</Button>
            </>
        );
    }

    return (
        <main className="mx-auto w-full max-w-[32rem] space-y-4 px-4 py-6 sm:py-10" data-testid="staff-invite">
            <h1 className="type-page-title text-[var(--text-primary)]">{t('cabinet.staffLink.title')}</h1>
            {error ? <AlertBanner variant="danger" message={error} /> : null}
            {body()}
        </main>
    );
}
