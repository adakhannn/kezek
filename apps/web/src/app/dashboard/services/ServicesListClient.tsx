'use client';

import { getServiceName } from '@shared-client/i18n';
import type { ServiceTemplate } from '@shared-client/serviceTemplates';

import DeleteServiceButton from './DeleteServiceButton';
import { ServiceTemplatesCard } from './ServiceTemplatesCard';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LaunchNextStepNotice } from '@/app/dashboard/components/LaunchNextStepNotice';
import { buttonStyles } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';

type Branch = { id: string; name: string };

type GroupedService = {
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number;
    price_from: number;
    price_to: number;
    active: boolean;
    branch_ids: string[];
    first_id: string;
};

export default function ServicesListClient({
    list,
    branches,
    branchFilter,
    bizName,
    bizCity,
    templates = [],
}: {
    list: GroupedService[];
    branches: Branch[];
    branchFilter: string;
    bizName?: string | null;
    bizCity?: string | null;
    /** Typical services of the business's categories (audit P15б), shown while it has no services. */
    templates?: ServiceTemplate[];
}) {
    const { t, locale } = useLanguage();

    const formatNumber = (n: number) =>
        n.toLocaleString(locale === 'en' ? 'en-US' : 'ru-RU');

    /** «500 сом» or «500–700 сом»; a service without a price has no sum to show. */
    const priceText = ({ price_from: from, price_to: to }: GroupedService) => {
        const sums = [...new Set([from, to])].filter((sum) => sum > 0);
        return sums.length > 0 ? t('booking.price.value').replace('{price}', sums.map(formatNumber).join('–')) : '—';
    };

    const displayBizName = bizName || t('finance.biz.defaultName', 'Ваш бизнес в Kezek');
    const displayServiceName = (service: GroupedService) => getServiceName(service, locale);

    return (
        <div className="px-3 sm:px-4 lg:px-8 py-4 sm:py-6 lg:py-8 space-y-4 sm:space-y-6">
            <LaunchNextStepNotice />
            <div className="bg-[var(--surface-card)] rounded-xl sm:rounded-2xl p-4 sm:p-6 shadow-lg border border-[var(--border-subtle)]">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-bold text-[var(--text-primary)] mb-1 sm:mb-2">
                            {t('services.title', 'Услуги')}
                        </h1>
                        <p className="text-sm sm:text-base text-[var(--text-secondary)]">
                            {t('services.subtitle', 'Управление услугами бизнеса')}
                        </p>
                        <p className="mt-1 text-xs sm:text-sm text-[var(--text-muted)]">
                            {t('services.biz.context', 'Бизнес')}: {displayBizName}
                            {bizCity ? ` · ${bizCity}` : ''}
                        </p>
                    </div>
                    <Link
                        href="/dashboard/services/new"
                        className="px-3 sm:px-4 py-2 sm:py-2.5 bg-[var(--ink-fill)] text-[var(--on-ink)] font-medium rounded-lg hover:bg-[var(--ink-fill-pressed)] shadow-md hover:shadow-lg transition-all duration-200 text-xs sm:text-sm flex min-h-11 items-center justify-center gap-2 w-full sm:w-auto md:min-h-0"
                    >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        {t('services.addService', 'Добавить услугу')}
                    </Link>
                </div>
            </div>

            {list.length === 0 && !branchFilter ? (
                <ServiceTemplatesCard templates={templates} branchIds={branches.map((branch) => branch.id)} />
            ) : null}

            {/* One branch is not a choice; a filter left in the address can always be taken off. */}
            {branches.length > 1 || branchFilter ? <div className="bg-[var(--surface-card)] rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-lg border border-[var(--border-subtle)]">
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:items-center">
                    <span className="text-xs sm:text-sm font-medium text-[var(--text-secondary)] flex-shrink-0">
                        {t('services.filter.branch', 'Филиал:')}
                    </span>
                    <div className="flex flex-wrap gap-2">
                        <Link
                            className={`inline-flex items-center text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 rounded-lg font-medium transition-all duration-200 ${
                                branchFilter
                                    ? 'bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] hover:bg-[var(--surface-raised)]'
                                    : 'bg-[var(--surface-raised)] text-[var(--accent-text)] border border-[var(--border-default)]'
                            }`}
                            href="/dashboard/services"
                        >
                            {t('services.filter.allBranches', 'Все')}
                        </Link>
                        {branches.map((b) => (
                            <Link
                                key={b.id}
                                className={`inline-flex items-center text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 rounded-lg font-medium transition-all duration-200 ${
                                    branchFilter === b.id
                                        ? 'bg-[var(--surface-raised)] text-[var(--accent-text)] border border-[var(--border-default)]'
                                        : 'bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] hover:bg-[var(--surface-raised)]'
                                }`}
                                href={`/dashboard/services?branch=${b.id}`}
                            >
                                {b.name}
                            </Link>
                        ))}
                    </div>
                </div>
            </div> : null}

            {/* Compact view: cards stay readable while the workspace sidebar is visible. */}
            <div className="grid grid-cols-1 xl:grid-cols-2 2xl:hidden gap-3 sm:gap-4">
                {list.map((s) => {
                    const branchNames = s.branch_ids
                        .map((bid) => branches.find((b) => b.id === bid)?.name)
                        .filter(Boolean)
                        .join(', ');

                    return (
                        <div
                            key={s.first_id}
                            className="bg-[var(--surface-card)] rounded-xl border border-[var(--border-subtle)] p-4 shadow-sm"
                        >
                            <div className="flex items-start justify-between gap-3 mb-4">
                                <h3 className="min-w-0 text-base sm:text-lg font-semibold leading-snug text-[var(--text-primary)] break-words">
                                    {displayServiceName(s)}
                                </h3>
                                <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${
                                        s.active
                                            ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]'
                                            : 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
                                    }`}
                                >
                                    {s.active
                                        ? t('services.status.active', 'активна')
                                        : t('services.status.hidden', 'скрыта')}
                                </span>
                            </div>
                            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm text-[var(--text-secondary)] mb-4">
                                <div className="min-w-0 rounded-lg bg-[var(--surface-raised)] p-3">
                                    <dt className="text-xs font-medium text-[var(--text-muted)] mb-1">
                                        {t('services.table.duration', 'Длительность')}:
                                    </dt>
                                    <dd className="font-medium text-[var(--text-primary)]">
                                        {s.duration_min} {t('services.unit.minutes', 'мин')}
                                    </dd>
                                </div>
                                <div className="min-w-0 rounded-lg bg-[var(--surface-raised)] p-3">
                                    <dt className="text-xs font-medium text-[var(--text-muted)] mb-1">
                                        {t('services.table.price', 'Цена')}:
                                    </dt>
                                    <dd className="font-medium text-[var(--text-primary)] break-words">{priceText(s)}</dd>
                                </div>
                                <div className="min-w-0 rounded-lg bg-[var(--surface-raised)] p-3">
                                    <dt className="text-xs font-medium text-[var(--text-muted)] mb-1">
                                        {t('services.table.branches', 'Филиал')}:
                                    </dt>
                                    <dd className="font-medium text-[var(--text-primary)] break-words">
                                        {branchNames || '—'}
                                        {s.branch_ids.length > 1 && (
                                            <span className="ml-1 text-xs text-[var(--text-muted)]">
                                                ({s.branch_ids.length})
                                            </span>
                                        )}
                                    </dd>
                                </div>
                            </dl>
                            <div className="flex flex-col sm:flex-row sm:justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
                                <Link
                                    href={`/dashboard/services/${s.first_id}`}
                                    className={buttonStyles({
                                        variant: 'outline',
                                        size: 'sm',
                                        className: 'w-full sm:w-auto text-center',
                                    })}
                                >
                                    {t('common.editShort', 'Изменить')}
                                </Link>
                                <div className="w-full sm:w-auto">
                                    <DeleteServiceButton id={s.first_id} />
                                </div>
                            </div>
                        </div>
                    );
                })}
                {list.length === 0 && (
                    <div className="bg-[var(--surface-card)] rounded-xl border border-[var(--border-subtle)] p-8 text-center text-[var(--text-muted)]">
                        <p>{t('services.empty', 'Нет услуг')}</p>
                        <Link
                            href="/dashboard/services/new"
                            data-testid="services-empty-add"
                            className="mt-4 inline-flex items-center justify-center rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-medium text-[var(--on-ink)] shadow-sm hover:bg-[var(--ink-fill-pressed)]"
                        >
                            {t('services.addService', 'Добавить услугу')}
                        </Link>
                    </div>
                )}
            </div>

            {/* Wide desktop: table has enough room for six meaningful columns. */}
            <div className="hidden 2xl:block bg-[var(--surface-card)] rounded-2xl shadow-lg border border-[var(--border-subtle)] overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="min-w-full">
                        <thead>
                            <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-raised)]">
                                <th className="text-left text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider p-4">
                                    {t('services.table.name', 'Название')}
                                </th>
                                <th className="text-left text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider p-4">
                                    {t('services.table.duration', 'Длительность')}
                                </th>
                                <th className="text-left text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider p-4">
                                    {t('services.table.price', 'Цена')}
                                </th>
                                <th className="text-left text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider p-4">
                                    {t('services.table.branches', 'Филиал')}
                                </th>
                                <th className="text-left text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider p-4">
                                    {t('services.table.status', 'Статус')}
                                </th>
                                <th className="text-left text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider p-4 w-40">
                                    {t('services.table.actions', 'Действия')}
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                            {list.map((s) => {
                                const branchNames = s.branch_ids
                                    .map((bid) => branches.find((b) => b.id === bid)?.name)
                                    .filter(Boolean)
                                    .join(', ');

                                return (
                                    <tr
                                        key={s.first_id}
                                        className="hover:bg-[var(--surface-raised)] transition-colors"
                                    >
                                        <td className="p-4 text-sm font-medium text-[var(--text-primary)]">
                                            {displayServiceName(s)}
                                        </td>
                                        <td className="p-4 text-sm text-[var(--text-secondary)]">
                                            {s.duration_min}{' '}
                                            {t('services.unit.minutes', 'мин')}
                                        </td>
                                        <td className="p-4 text-sm text-[var(--text-secondary)]">{priceText(s)}</td>
                                        <td className="p-4 text-sm text-[var(--text-secondary)]">
                                            {branchNames || '—'}
                                            {s.branch_ids.length > 1 && (
                                                <span className="ml-2 text-xs text-[var(--text-muted)]">
                                                    ({s.branch_ids.length})
                                                </span>
                                            )}
                                        </td>
                                        <td className="p-4">
                                            <span
                                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                                                    s.active
                                                        ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]'
                                                        : 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
                                                }`}
                                            >
                                                {s.active
                                                    ? t('services.status.active', 'активна')
                                                    : t('services.status.hidden', 'скрыта')}
                                            </span>
                                        </td>
                                        <td className="p-4">
                                            <div className="flex gap-2">
                                                <Link
                                                    href={`/dashboard/services/${s.first_id}`}
                                                    className={buttonStyles({
                                                        variant: 'outline',
                                                        size: 'sm',
                                                        className: 'leading-none',
                                                    })}
                                                >
                                                    {t('common.editShort', 'Изменить')}
                                                </Link>
                                                <DeleteServiceButton id={s.first_id} />
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                            {list.length === 0 && (
                                <tr>
                                    <td
                                        className="p-8 text-center text-[var(--text-muted)]"
                                        colSpan={6}
                                    >
                                        <p>{t('services.empty', 'Нет услуг')}</p>
                                        <Link
                                            href="/dashboard/services/new"
                                            data-testid="services-empty-add"
                                            className="mt-4 inline-flex items-center justify-center rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-medium text-[var(--on-ink)] shadow-sm hover:bg-[var(--ink-fill-pressed)]"
                                        >
                                            {t('services.addService', 'Добавить услугу')}
                                        </Link>
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}


