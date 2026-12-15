'use client';

import { useCallback, useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatMoney } from '@/lib/finance/financeFormat';

type PackageItem = {
  id: string;
  plan_id: string;
  plan_name_ru: string | null;
  plan_name_ky: string | null;
  plan_name_en: string | null;
  remaining_visits: number;
  /** Deprecated: the plan's live visit count; visits_total is the sold one. */
  plan_visit_count: number | null;
  // Visit packages fix pack: the terms as sold, where it works, its state.
  biz_name?: string | null;
  branches?: { id: string; name: string }[] | null;
  service?: { id: string; name_ru: string; name_ky: string | null; name_en: string | null } | null;
  kind?: 'prepaid' | 'discount_card';
  discount_type?: 'percent' | 'fixed_price' | null;
  discount_value?: number | null;
  visits_total?: number | null;
  status?: 'active' | 'expired' | 'used_up' | 'cancelled';
  valid_until: string;
  purchased_at: string;
  created_at: string;
  /** Computed by the server in the package's business time zone (ARCH-11). */
  is_active: boolean;
};

function isActive(p: PackageItem): boolean {
  return p.is_active;
}

export default function MyVisitPackagesBlock() {
  const { t, locale } = useLanguage();
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [expiredOpen, setExpiredOpen] = useState(false);

  const fetchPackages = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/me/visit-packages?status=all', { cache: 'no-store' });
      const json = await res.json();
      if (json?.ok && Array.isArray(json?.data?.packages)) {
        setPackages(json.data.packages);
        setLoadFailed(false);
      } else {
        // FE-08: a failed load is an error with a retry; the paid packages must not just vanish.
        setPackages([]);
        setLoadFailed(true);
      }
    } catch {
      setPackages([]);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPackages();
  }, [fetchPackages]);

  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr + 'T12:00:00');
      return d.toLocaleDateString(locale === 'en' ? 'en-GB' : 'ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  const planName = (p: PackageItem) =>
    (locale === 'ky' ? p.plan_name_ky : locale === 'en' ? p.plan_name_en : null) || p.plan_name_ru || '—';
  const total = (p: PackageItem) => p.visits_total ?? p.plan_visit_count;
  const terms = (p: PackageItem) => {
    if (p.kind === 'prepaid') return t('cabinet.packages.kindPrepaid', 'Оплачен заранее');
    if (p.discount_type === 'fixed_price' && p.discount_value != null) {
      return t('cabinet.packages.cardVisitPrice', 'Визит по цене {price}').replace('{price}', formatMoney(p.discount_value, locale, t));
    }
    if (p.discount_value != null) return t('cabinet.packages.cardPercent', 'Скидка {value}% на каждый визит').replace('{value}', String(p.discount_value));
    return null;
  };
  const serviceName = (p: PackageItem) =>
    p.service
      ? (locale === 'ky' ? p.service.name_ky : locale === 'en' ? p.service.name_en : null) || p.service.name_ru
      : t('cabinet.packages.anyService', 'любая услуга');
  const branchNames = (p: PackageItem) =>
    p.branches?.length ? p.branches.map((b) => b.name).join(', ') : t('cabinet.packages.allBranches', 'все филиалы');
  const stateLabel = (p: PackageItem) =>
    p.status === 'cancelled'
      ? t('cabinet.packages.status.cancelled', 'Отменён')
      : p.status === 'used_up' || p.remaining_visits <= 0
        ? t('cabinet.packages.status.usedUp', 'Использован')
        : t('cabinet.packages.status.expired', 'Истёк');

  const activeList = packages.filter(isActive);
  const expiredList = packages.filter((p) => !isActive(p));

  if (loading) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5 space-y-3" data-testid="packages-loading" aria-busy="true">
        <span className="sr-only">{t('cabinet.packages.loading', 'Загрузка пакетов...')}</span>
        <Skeleton aria-hidden="true" className="motion-reduce:animate-none h-5 w-32 rounded-[var(--radius-control)]" />
        <Skeleton aria-hidden="true" className="motion-reduce:animate-none h-14 w-full rounded-[var(--radius-control)]" />
      </div>
    );
  }

  const heading = (
    <>
      <h2 className="kz-type-headline mb-1 text-[var(--text-primary)]">
        {t('cabinet.packages.title', 'Мои пакеты')}
      </h2>
      <p className="mb-3 text-sm text-[var(--text-secondary)]">
        {t('cabinet.packages.subtitle', 'Активные пакеты визитов')}
      </p>
    </>
  );

  if (loadFailed) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5">
        {heading}
        <LoadFailedNotice
          title={t('cabinet.packages.loadError', 'Не удалось загрузить ваши пакеты визитов')}
          onRetry={() => void fetchPackages()}
        />
      </div>
    );
  }

  if (packages.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5">
        {heading}

        {activeList.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {activeList.map((pkg) => (
              <div
                key={pkg.id}
                className="rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4"
              >
                <h3 className="mb-1 text-[15px] font-semibold text-[var(--text-primary)]">
                  {planName(pkg)}
                </h3>
                {terms(pkg) ? <p className="text-sm font-medium text-[var(--text-primary)]">{terms(pkg)}</p> : null}
                <p className="kz-tabular text-sm text-[var(--text-primary)]">
                  {t('cabinet.packages.remaining', 'Осталось')}: {pkg.remaining_visits}
                  {total(pkg) != null && <> {t('cabinet.packages.of', 'из')} {total(pkg)}</>}{' '}
                  {t('cabinet.packages.visits', 'визитов')}
                </p>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {t('cabinet.packages.validThrough', 'Действует до {date} включительно').replace('{date}', formatDate(pkg.valid_until))}
                </p>
                {pkg.biz_name ? (
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    {t('cabinet.packages.business', 'Где действует: {name}').replace('{name}', pkg.biz_name)}
                  </p>
                ) : null}
                {pkg.kind ? (
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    {t('cabinet.packages.service', 'Услуга: {name}').replace('{name}', serviceName(pkg))}
                    {' · '}
                    {t('cabinet.packages.branches', 'Филиалы: {names}').replace('{names}', branchNames(pkg))}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">
            {t('cabinet.packages.noActive', 'Нет активных пакетов')}
          </p>
        )}

        {expiredList.length > 0 && (
          <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              onClick={() => setExpiredOpen((o) => !o)}
              aria-expanded={expiredOpen}
              className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] px-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <svg
                aria-hidden="true"
                className={`h-4 w-4 transition-transform motion-reduce:transition-none ${expiredOpen ? 'rotate-90' : ''}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
              {t('cabinet.packages.expiredToggle', 'Истёкшие')} ({expiredList.length})
            </button>
            {expiredOpen && (
              <div className="mt-3 space-y-2 pl-6">
                {expiredList.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="border-l-2 border-[var(--border-subtle)] pl-3 text-sm text-[var(--text-secondary)]"
                  >
                    <span className="font-medium text-[var(--text-primary)]">
                      {planName(pkg)}
                    </span>
                    {' — '}
                    {stateLabel(pkg)},{' '}
                    {pkg.remaining_visits} {t('cabinet.packages.visits', 'визитов')},{' '}
                    {t('cabinet.packages.until', 'до')} {formatDate(pkg.valid_until)}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
