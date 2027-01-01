'use client';

import { financeOffBlocked, type FinanceObligations } from '@shared-client/sections';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import Link from '@/components/ui/IntentLink';
import { formatMoney } from '@/lib/finance/financeFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/**
 * Why «Финансы» cannot be switched off now, and where each reason is settled (docs/BUSINESS_SECTIONS.md). It only shows:
 * the payout link opens the form with the sum, the owner records it himself. links: the owner's screens; the admin card
 * shows the reasons alone.
 */
export function FinanceOffBlocked({ open, finance, links = false, onClose }: {
    open: boolean; finance: FinanceObligations | null; links?: boolean; onClose: () => void;
}) {
    const { t, locale } = useLanguage();
    const money = (amount: number) => formatMoney(amount, locale, (key, fallback) => t(key, fallback));
    const day = (date: string) => formatLocalizedDate(new Date(`${date}T00:00:00Z`), locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const link = 'inline-flex min-h-11 items-center underline text-[var(--text-primary)]';
    return (
        <Dialog
            open={open && financeOffBlocked(finance)}
            onClose={onClose}
            title={t('sections.financeOpen.title')}
            size="sm"
            footer={<div className="flex justify-end"><Button type="button" onClick={onClose}>{t('sections.financeOpen.understood')}</Button></div>}
        >
            {finance ? (
                <div className="type-body space-y-3 text-[var(--text-secondary)]" data-testid="finance-off-blocked">
                    <p>{t('sections.financeOpen.intro')}</p>
                    {finance.open_shifts.length > 0 ? (
                        <p data-testid="finance-off-blocked-shifts">{t('sections.financeOpen.shifts').replace('{list}', finance.open_shifts.map((shift) => `${shift.name} (${day(shift.date)})`).join(', '))}</p>
                    ) : null}
                    {finance.debts.length > 0 ? (
                        <div data-testid="finance-off-blocked-debts">
                            <p>{t('sections.financeOpen.debts')}</p>
                            <ul>
                                {finance.debts.map((debt) => (
                                    <li key={debt.staff_id} className="flex flex-wrap items-center justify-between gap-x-3">
                                        <span>{debt.name}{debt.is_active ? '' : ` (${t('sections.financeOpen.dismissed')})`}: {money(debt.amount)}</span>
                                        {links ? <Link className={link} href={`/dashboard/staff/${debt.staff_id}/finance/stats?payout=${debt.amount}`}>{t('sections.financeOpen.pay')}</Link> : null}
                                    </li>
                                ))}
                            </ul>
                            <p className="type-caption">{t('sections.financeOpen.debtsHint')}</p>
                        </div>
                    ) : null}
                    {finance.certificates > 0 ? (
                        <div data-testid="finance-off-blocked-certificates">
                            <p>{t('sections.financeOpen.certificates').replace('{count}', String(finance.certificates)).replace('{amount}', () => money(finance.certificates_left))}</p>
                            {links ? <Link className={link} href="/dashboard/gift-certificates">{t('sections.financeOpen.openCertificates')}</Link> : null}
                        </div>
                    ) : null}
                    {finance.prepaid_packages > 0 ? (
                        <div data-testid="finance-off-blocked-prepaid">
                            <p>{t('sections.financeOpen.prepaid').replace('{packages}', String(finance.prepaid_packages)).replace('{visits}', String(finance.prepaid_visits))}</p>
                            {links ? <Link className={link} href="/dashboard/visit-packages?tab=sold">{t('sections.financeOpen.packages')}</Link> : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </Dialog>
    );
}
