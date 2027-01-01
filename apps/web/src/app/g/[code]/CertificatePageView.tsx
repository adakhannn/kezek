'use client';

import { fillText } from '@shared-client/fillText';
import type { GiftCertificatePage } from '@shared-client/giftCertificates';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CertificatePicture, certificateDay } from '@/components/certificates/CertificatePicture';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { formatMoney } from '@/lib/finance/financeFormat';

export function CertificatePageView({ certificate }: { certificate: GiftCertificatePage | null }) {
    const { t, locale } = useLanguage();
    if (!certificate) {
        return <main className="mx-auto max-w-xl px-4 py-10"><EmptyState title={t('certificates.page.missing')} description={t('certificates.page.missingText')} /></main>;
    }
    const { state, bizName, bizSlug, staffId, manager } = certificate;
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    const day = certificateDay(certificate.validUntil, locale);
    return (
        <main className="mx-auto max-w-xl space-y-4 px-4 py-6" data-testid="certificate-page">
            <div>
                <p className="type-label text-[var(--text-secondary)]">{t('certificates.page.meta')}</p>
                <h1 className="type-page-title break-words text-[var(--text-primary)]">{bizName}</h1>
            </div>
            {/* A colleague came to take it off: their step is first. */}
            {(staffId || manager) && state === 'active' ? (
                <Card padding="md" className="space-y-3" data-testid="certificate-page-team">
                    <h2 className="type-section-title text-[var(--text-primary)]">{t('certificates.page.work')}</h2>
                    {staffId ? <p className="text-[var(--text-primary)]">{t('certificates.page.workText')}</p> : null}
                    <div className="space-y-2">
                        {staffId ? <Link href={`/staff/finance?gift=${certificate.code}`} className={buttonStyles({ fullWidth: true })}>{t('certificates.page.toShift')}</Link> : null}
                        {manager ? <Link href={`/dashboard/gift-certificates?code=${certificate.code}`} className={buttonStyles({ variant: 'outline', fullWidth: true })}>{t('certificates.page.toCabinet')}</Link> : null}
                    </div>
                </Card>
            ) : null}
            <Card padding="md" className="space-y-4">
                {state === 'active' ? (
                    <div>
                        <p className="type-label text-[var(--text-secondary)]">{t('certificates.page.left')}</p>
                        <p className="kz-tabular text-4xl font-bold text-[var(--text-primary)]" data-testid="certificate-page-left">{money(certificate.left)}</p>
                        <p className="mt-1 text-[var(--text-secondary)]">
                            {[certificate.used > 0 ? t('certificates.page.of').replace('{amount}', () => money(certificate.amount)) : null, t('certificates.page.until').replace('{date}', () => day)].filter(Boolean).join(' · ')}
                        </p>
                    </div>
                ) : (
                    <AlertBanner
                        variant={state === 'used' ? 'info' : 'warning'}
                        message={fillText(t(`certificates.page.${state}`), { date: day, name: bizName })}
                    />
                )}
                {state === 'active' ? <p className="text-[var(--text-primary)]">{t('certificates.page.how')}</p> : null}
                <Link href={`/b/${bizSlug}`} className={buttonStyles({ fullWidth: true, variant: staffId || manager ? 'outline' : 'primary' })}>{t('certificates.page.book')}</Link>
            </Card>
            {state === 'active' ? (
                <Card padding="md" className="space-y-3">
                    <CertificatePicture certificate={certificate} business={bizName} />
                    <p className="type-caption text-[var(--text-secondary)]">{t('certificates.page.keep')}</p>
                </Card>
            ) : null}
        </main>
    );
}
