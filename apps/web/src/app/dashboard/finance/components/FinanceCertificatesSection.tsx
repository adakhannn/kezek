'use client';

import type { GiftCertificateFinance } from '@shared-client/giftCertificates';
import { useEffect, useState } from 'react';

import type { Period } from './allStaffFinanceStatsTypes';
import { financePeriodRange } from './financePeriodDate';

import { useDashboardBizId, useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { askCertificates } from '@/app/dashboard/gift-certificates/certificatesClient';
import Link from '@/components/ui/IntentLink';
import { formatMoney } from '@/lib/finance/financeFormat';

type Translate = (key: string, fallback?: string) => string;

/** «Сертификаты» on the finance page: what was sold, spent and given back in the period, and what the business still owes its guests. */
export function FinanceCertificatesSection({ period, date, branchId, locale, t }: {
    period: Period;
    /** The business-local day anchor of the page (YYYY-MM-DD); '' until the server answered. */
    date: string;
    branchId: string | 'all'; locale: string; t: Translate;
}) {
    const bizId = useDashboardBizId();
    const sections = useDashboardSections();
    const [report, setReport] = useState<GiftCertificateFinance | null>(null);
    const [failed, setFailed] = useState(false);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));

    useEffect(() => {
        if (!date) return undefined;
        let closed = false;
        const { dateFrom, dateTo } = financePeriodRange(period, date);
        const params = new URLSearchParams({ dateFrom, dateTo });
        if (branchId !== 'all') params.set('branchId', branchId);
        void askCertificates<GiftCertificateFinance>(`/api/dashboard/finance/certificates?${params.toString()}`, bizId).then((answer) => {
            if (closed) return;
            setFailed(!answer.ok);
            setReport(answer.ok ? answer.data : null);
        });
        return () => { closed = true; };
    }, [period, date, branchId, bizId]);

    const empty = report && report.sales.count === 0 && report.refunds.count === 0 && report.used.count === 0 && report.advanceRemaining === 0 && report.expiredUnused === 0;
    // Nobody sells them here: no empty block. Money that exists is always shown.
    if (!failed && (!report || empty) && sections?.gift_certificates !== 'on') return null;

    const row = (label: string, value: number, note?: string) => (
        <div>
            <dt className="text-xs text-[var(--text-muted)]">{label}</dt>
            <dd className="font-semibold">{money(value)}</dd>
            {note ? <dd className="text-xs text-[var(--text-muted)]">{note}</dd> : null}
        </div>
    );
    return (
        <section data-testid="finance-certificates" className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-6 sm:py-4">
                <div>
                    <h2 className="text-base font-semibold text-[var(--text-primary)] sm:text-lg">{t('certificates.report.title')}</h2>
                    <p className="text-xs text-[var(--text-muted)]">{t('certificates.report.note')}</p>
                </div>
                <Link href="/dashboard/gift-certificates" className="inline-flex min-h-11 items-center text-sm underline">{t('sections.financeOpen.openCertificates')}</Link>
            </div>
            <div className="px-4 py-4 sm:px-6">
                {failed ? <p role="alert" className="text-sm text-[var(--status-danger-text)]">{t('certificates.report.failed')}</p>
                    : !report ? <div aria-hidden="true" className="h-16 animate-pulse rounded-lg bg-[var(--surface-raised)]" />
                    : (
                        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                            {row(t('certificates.report.sales'), report.sales.total, report.sales.count ? `${t('finance.payment.cash')}: ${money(report.sales.cash)}` : undefined)}
                            {row(t('certificates.report.used'), report.used.total)}
                            {report.refunds.count > 0 ? row(t('certificates.report.refunds'), report.refunds.total, `${t('finance.payment.cash')}: ${money(report.refunds.cash)}`) : null}
                            {row(t('certificates.report.advance'), report.advanceRemaining)}
                            {report.expiredUnused > 0 ? row(t('certificates.report.expired'), report.expiredUnused) : null}
                        </dl>
                    )}
            </div>
        </section>
    );
}
