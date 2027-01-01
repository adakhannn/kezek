'use client';

import { spellCertificateCode, type GiftCertificate, type GiftCertificateList } from '@shared-client/giftCertificates';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CertificateDialog } from './CertificateDialog';
import { SellCertificateDialog } from './SellCertificateDialog';
import { askCertificates } from './certificatesClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CertificatesClosing } from '@/app/_components/sections/SectionOff';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { certificateDay } from '@/components/certificates/CertificatePicture';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { PageHeader } from '@/components/ui/PageHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { formatMoney } from '@/lib/finance/financeFormat';

const STATE_STYLE: Record<GiftCertificate['state'], string> = {
    active: 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]',
    used: 'bg-[var(--surface-raised)] text-[var(--text-secondary)]',
    expired: 'bg-[var(--surface-raised)] text-[var(--text-secondary)]',
    cancelled: 'bg-[var(--status-danger-soft)] text-[var(--status-danger-text)]',
};

/** The owner's list: what is owed, the certificates, the sale. */
export function GiftCertificatesClient({ businessName, selling, initialSearch }: { businessName: string; /** False while only the sold ones are served. */ selling: boolean; initialSearch: string }) {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const [list, setList] = useState<GiftCertificateList | null>(null);
    const [tab, setTab] = useState<'active' | 'finished'>('active');
    const [search, setSearch] = useState(initialSearch);
    const [failed, setFailed] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [sale, setSale] = useState(false);
    const [opened, setOpened] = useState<{ id: string; fresh: boolean } | null>(null);
    const sequence = useRef(0);
    const arrived = useRef(initialSearch);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));

    const load = useCallback(async (after?: GiftCertificate) => {
        const own = ++sequence.current;
        setLoading(true);
        const params = new URLSearchParams({ finished: tab === 'finished' ? '1' : '0' });
        if (search.trim()) params.set('search', search.trim());
        if (after) {
            params.set('before', after.soldAt);
            params.set('beforeId', after.id);
        }
        const answer = await askCertificates<GiftCertificateList>(`/api/dashboard/gift-certificates?${params.toString()}`, bizId);
        if (own !== sequence.current) return;
        setLoading(false);
        if (!answer.ok) {
            setFailed(answer.message ?? t('certificates.loadError'));
            return;
        }
        setFailed(null);
        setList((before) => (after && before ? { ...answer.data, items: [...before.items, ...answer.data.items] } : answer.data));
        // Came from the QR of one certificate: it opens at once, whether it still pays or not.
        if (arrived.current) {
            const code = arrived.current;
            const found = answer.data.items.find((item) => item.code === code);
            if (found || tab === 'finished') arrived.current = '';
            if (found) setOpened({ id: found.id, fresh: false });
            else if (tab === 'active') setTab('finished');
        }
    }, [tab, search, bizId, t]);

    useEffect(() => {
        const timer = setTimeout(() => { void load(); }, search ? 300 : 0);
        return () => clearTimeout(timer);
    }, [load, search]);

    return (
        <div className="space-y-4 px-3 py-4 sm:space-y-6 sm:px-4 sm:py-6 lg:px-8 lg:py-8">
            <PageHeader
                title={t('certificates.title')}
                description={t('certificates.lead')}
                actions={selling ? <Button type="button" onClick={() => setSale(true)} data-testid="certificate-new">{t('certificates.sell')}</Button> : undefined}
            />
            {selling ? null : <CertificatesClosing ownerBizId={bizId ?? undefined} />}
            {list && list.active > 0 ? (
                <Card padding="md" data-testid="certificates-owed">
                    <p className="type-label text-[var(--text-secondary)]">{t('certificates.owed')}</p>
                    <p className="type-page-title kz-tabular mt-1 text-[var(--text-primary)]">{money(list.owed)}</p>
                    <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('certificates.owed.note').replace('{count}', String(list.active))}</p>
                </Card>
            ) : null}
            <Card padding="md" className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <SegmentedControl
                        ariaLabel={t('certificates.title')}
                        options={[{ value: 'active', label: t('certificates.tab.active'), count: list?.active }, { value: 'finished', label: t('certificates.tab.finished'), count: list?.finished }]}
                        value={tab}
                        onChange={setTab}
                    />
                    <Input containerClassName="min-w-0 flex-1" type="search" aria-label={t('certificates.search.label')} placeholder={t('certificates.search')} value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
                {failed ? <AlertBanner variant="danger" compact message={failed} action={<Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t('common.loadFailed.retry')}</Button>} /> : null}
                {list && !failed && list.items.length === 0 && !loading ? (
                    <p className="py-6 text-center text-[var(--text-secondary)]">{t(search.trim() ? 'certificates.empty.search' : tab === 'finished' ? 'certificates.empty.finished' : 'certificates.empty')}</p>
                ) : null}
                {list && list.items.length > 0 ? (
                    <ul className={`divide-y divide-[var(--border-subtle)] ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
                        {list.items.map((item) => (
                            <li key={item.id}>
                                <button type="button" className="flex w-full items-center justify-between gap-3 py-3 text-left" onClick={() => setOpened({ id: item.id, fresh: false })} data-testid="certificate-row">
                                    <span className="min-w-0">
                                        <span className="block break-words font-semibold text-[var(--text-primary)]">{item.recipientName || t('certificates.noName')}</span>
                                        <span className="block text-sm text-[var(--text-secondary)]">
                                            {[item.giverName ? t('certificates.from').replace('{name}', () => item.giverName!) : null, spellCertificateCode(item.code), t('certificates.until').replace('{date}', () => certificateDay(item.validUntil, locale))].filter(Boolean).join(' · ')}
                                        </span>
                                    </span>
                                    <span className="shrink-0 text-right">
                                        <span className="kz-tabular block font-semibold text-[var(--text-primary)]">{money(item.state === 'active' ? item.left : item.amount)}</span>
                                        {item.state === 'active'
                                            ? item.used > 0 ? <span className="block text-xs text-[var(--text-secondary)]">{t('certificates.page.of').replace('{amount}', () => money(item.amount))}</span> : null
                                            : <span className={`mt-1 inline-block rounded-md px-2 py-0.5 text-xs font-medium ${STATE_STYLE[item.state]}`}>{t(`certificates.state.${item.state}`)}</span>}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
                {list?.hasMore && !failed ? <Button type="button" variant="outline" isLoading={loading} onClick={() => void load(list.items.at(-1))}>{t('certificates.more')}</Button> : null}
            </Card>
            {sale ? (
                <SellCertificateDialog
                    // Also after a lost answer: what was sold is seen in the list and is not sold again.
                    onClose={() => { setSale(false); void load(); }}
                    onSold={(certificate) => {
                        setSale(false);
                        setOpened({ id: certificate.id, fresh: true });
                        setSearch('');
                        setTab('active');
                        void load();
                    }}
                />
            ) : null}
            {opened ? <CertificateDialog key={opened.id} id={opened.id} fresh={opened.fresh} businessName={businessName} onClose={() => setOpened(null)} onChanged={() => void load()} /> : null}
        </div>
    );
}
