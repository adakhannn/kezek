'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Dialog } from '@/components/ui/Dialog';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { BILLING_PAGE_HREF, planUpgradeMessage, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';

/** Link to «Тариф и оплата» with the upgrade message, inline in a form. */
export function PlanUpgradeNotice({ info, onClose, className }: { info: PlanUpgradeInfo; onClose?: () => void; className?: string }) {
    const { t } = useLanguage();
    return (
        <AlertBanner
            variant="warning"
            title={t('billing.upgrade.title', 'Нужен другой тариф')}
            message={planUpgradeMessage(info, t)}
            onClose={onClose}
            closeLabel={t('common.close', 'Закрыть')}
            className={className}
            action={
                <Link href={BILLING_PAGE_HREF} className={buttonStyles({ variant: 'primary', size: 'sm' })} data-testid="plan-upgrade-link">
                    {t('billing.upgrade.link', 'Тариф и оплата')}
                </Link>
            }
        />
    );
}

/** The same prompt as a dialog, for actions without room for an inline banner (list buttons). */
export function PlanUpgradeDialog({ info, onClose }: { info: PlanUpgradeInfo | null; onClose: () => void }) {
    const { t } = useLanguage();
    return (
        <Dialog
            open={Boolean(info)}
            onClose={onClose}
            title={t('billing.upgrade.title', 'Нужен другой тариф')}
            size="sm"
            footer={
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button type="button" onClick={onClose} className={buttonStyles({ variant: 'secondary' })}>
                        {t('common.close', 'Закрыть')}
                    </button>
                    <Link href={BILLING_PAGE_HREF} className={buttonStyles({ variant: 'primary' })} data-testid="plan-upgrade-link">
                        {t('billing.upgrade.link', 'Тариф и оплата')}
                    </Link>
                </div>
            }
        >
            {info ? <p className="type-body text-[var(--text-secondary)]">{planUpgradeMessage(info, t)}</p> : null}
        </Dialog>
    );
}
