'use client';

import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { Skeleton, SkeletonText } from '@/components/ui/Skeleton';
import { StatusChip } from '@/components/ui/StatusChip';
import { formatDateTime } from '@/lib/dateFormat';
import type { LoginCodesHealth } from '@/lib/whatsAppCodeDelivery';

type SystemHealthData = {
    ok: boolean;
    timestamp: string;
    cronJobs: {
        shifts: {
            ok: boolean;
            openShiftsOlderThan2Days: number;
            lastCheckDate: string;
        };
        ratings: {
            ok: boolean;
            staffLastMetricDate: string | null;
            branchLastMetricDate: string | null;
            bizLastMetricDate: string | null;
            daysSinceLastMetric: number | null;
        };
    };
    apiMetrics: {
        ok: boolean;
        totalRequests: number;
        errorRate: number;
        avgDuration: number;
        p95Duration: number;
        p99Duration: number;
        recentErrors: number;
    };
    uiErrors: {
        ok: boolean;
        recentErrors: number;
        lastErrorDate: string | null;
    };
    integrations: {
        whatsapp: {
            ok: boolean;
            configured: boolean;
            providerReachable: boolean;
            providerMessage?: string;
            lastSuccessDate: string | null;
            recentFailures: number;
        };
        telegram: {
            ok: boolean;
            configured: boolean;
            providerReachable: boolean;
            providerMessage?: string;
            lastSuccessDate: string | null;
            recentFailures: number;
        };
    };
    loginCodes?: LoginCodesHealth | null;
};

type SystemHealthResponse = {
    ok: boolean;
    data: SystemHealthData;
    error?: string;
};

export default function SystemHealthClient() {
    const { t } = useLanguage();
    const [data, setData] = useState<SystemHealthData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [lastUpdate, setLastUpdate] = useState<Date | null>(null);

    const loadHealth = async () => {
        try {
            setLoading(true);
            setError(null);

            const response = await fetch('/admin/api/system-health', {
                cache: 'no-store',
            });

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const result: SystemHealthResponse = await response.json();

            if (!result.ok || !result.data) {
                throw new Error(result.error || 'Failed to load system health');
            }

            setData(result.data);
            setLastUpdate(new Date());
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Unknown error');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadHealth();
        // A tab in the background asks nothing.
        const interval = setInterval(() => { if (document.visibilityState === 'visible') void loadHealth(); }, 30000);
        return () => clearInterval(interval);
    }, []);

    const formatDuration = (ms: number) => {
        if (ms < 1000) return `${Math.round(ms)}ms`;
        return `${(ms / 1000).toFixed(2)}s`;
    };

    const formatDate = (dateStr: string | null) => {
        if (!dateStr) return '—';
        return formatDateTime(dateStr, 'ru', true);
    };

    if (loading && !data) {
        return (
            <div className="container mx-auto space-y-6 px-4 py-8">
                <Skeleton className="h-10 w-72" />
                <div className="grid gap-6 md:grid-cols-2">
                    {Array.from({ length: 4 }).map((_, index) => (
                        <Card key={index} variant="elevated" padding="lg">
                            <Skeleton className="mb-3 h-5 w-40" />
                            <SkeletonText lines={4} />
                        </Card>
                    ))}
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="container mx-auto px-4 py-8">
                <AlertBanner
                    variant="danger"
                    title={t('admin.systemHealth.loadError', 'Ошибка загрузки')}
                    message={error}
                    action={
                        <Button onClick={loadHealth} variant="danger" size="sm">
                            {t('admin.systemHealth.retry', 'Попробовать снова')}
                        </Button>
                    }
                />
            </div>
        );
    }

    if (!data) {
        return null;
    }

    return (
        <div className="container mx-auto space-y-6 px-4 py-8">
            <PageHeader
                title={t('admin.systemHealth.title', 'Здоровье системы')}
                description={t('admin.systemHealth.description', 'Агрегированная панель мониторинга состояния системы.')}
                meta={
                    lastUpdate ? (
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                            {t('admin.systemHealth.updatedAt', 'Обновлено:')} {formatDateTime(lastUpdate.toISOString(), 'ru', true)}
                        </span>
                    ) : null
                }
                actions={
                    <Button onClick={loadHealth} disabled={loading} size="sm">
                        <svg className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        <span>{loading ? t('admin.systemHealth.refreshing', 'Обновление...') : t('admin.systemHealth.refresh', 'Обновить')}</span>
                    </Button>
                }
            />

            <AlertBanner
                variant={data.ok ? 'success' : 'danger'}
                title={t('admin.systemHealth.overall.title', 'Общий статус системы')}
                message={
                    data.ok
                        ? t('admin.systemHealth.overall.ok', 'Все компоненты работают нормально.')
                        : t('admin.systemHealth.overall.problems', 'Обнаружены проблемы в одном или нескольких компонентах.')
                }
                action={<StatusChip status={data.ok ? 'ok' : 'error'} label={data.ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')} />}
            />

            <div className="grid gap-6 md:grid-cols-2">
                <Card variant="elevated" padding="lg">
                    <SectionHeader
                        title={t('admin.systemHealth.cron.title', 'Cron-задачи')}
                        action={<StatusChip status={data.cronJobs.shifts.ok && data.cronJobs.ratings.ok ? 'ok' : 'error'} label={data.cronJobs.shifts.ok && data.cronJobs.ratings.ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')} />}
                        className="mb-4"
                    />
                    <div className="space-y-4">
                        <HealthPanel
                            title={t('admin.systemHealth.cron.shifts', 'Закрытие смен')}
                            ok={data.cronJobs.shifts.ok}
                            lines={[
                                t('admin.systemHealth.cron.openShifts', 'Незакрытых смен старше 2 дней: {count}').replace('{count}', String(data.cronJobs.shifts.openShiftsOlderThan2Days)),
                                t('admin.systemHealth.cron.lastCheck', 'Последняя проверка: {date}').replace('{date}', String(data.cronJobs.shifts.lastCheckDate)),
                            ]}
                        />
                        <HealthPanel
                            title={t('admin.systemHealth.cron.ratings', 'Пересчёт рейтингов')}
                            ok={data.cronJobs.ratings.ok}
                            lines={[
                                data.cronJobs.ratings.daysSinceLastMetric !== null
                                    ? t('admin.systemHealth.cron.lastRecalc', 'Последний пересчёт: {days} дн. назад').replace('{days}', String(data.cronJobs.ratings.daysSinceLastMetric))
                                    : t('admin.systemHealth.cron.neverRecalculated', 'Рейтинги никогда не пересчитывались'),
                                `Staff: ${formatDate(data.cronJobs.ratings.staffLastMetricDate)}`,
                                `Branch: ${formatDate(data.cronJobs.ratings.branchLastMetricDate)}`,
                                `Biz: ${formatDate(data.cronJobs.ratings.bizLastMetricDate)}`,
                            ]}
                        />
                    </div>
                </Card>

                <Card variant="elevated" padding="lg">
                    <SectionHeader
                        title={t('admin.systemHealth.api.title', 'Запросы смены и финансов мастера')}
                        action={<StatusChip status={data.apiMetrics.ok ? 'ok' : 'error'} label={data.apiMetrics.ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')} />}
                        className="mb-4"
                    />
                    <div className="grid grid-cols-2 gap-4">
                        <MetricBlock label={t('admin.systemHealth.api.totalRequests', 'Всего запросов (1ч)')} value={data.apiMetrics.totalRequests} />
                        <MetricBlock label={t('admin.systemHealth.api.errorRate', 'Процент ошибок')} value={`${data.apiMetrics.errorRate.toFixed(2)}%`} />
                        <MetricBlock label={t('admin.systemHealth.api.avgDuration', 'Среднее время')} value={formatDuration(data.apiMetrics.avgDuration)} />
                        <MetricBlock label="P95" value={formatDuration(data.apiMetrics.p95Duration)} />
                        <MetricBlock label="P99" value={formatDuration(data.apiMetrics.p99Duration)} />
                        <MetricBlock label={t('admin.systemHealth.api.errors', 'Ошибок (1ч)')} value={data.apiMetrics.recentErrors} highlight={data.apiMetrics.recentErrors > 0} />
                    </div>
                </Card>

                <Card variant="elevated" padding="lg">
                    <SectionHeader
                        title={t('admin.systemHealth.ui.title', 'Ошибки сервера')}
                        action={<StatusChip status={data.uiErrors.ok ? 'ok' : 'error'} label={data.uiErrors.ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')} />}
                        className="mb-4"
                    />
                    <div className="space-y-3">
                        <MetricBlock label={t('admin.systemHealth.ui.errors24h', 'Ошибок за последние 24ч')} value={data.uiErrors.recentErrors} highlight={data.uiErrors.recentErrors > 0} />
                        <MetricBlock label={t('admin.systemHealth.ui.lastError', 'Последняя ошибка')} value={formatDate(data.uiErrors.lastErrorDate)} />
                    </div>
                </Card>

                <Card variant="elevated" padding="lg">
                    <SectionHeader
                        title={t('admin.systemHealth.integrations.title', 'Интеграции')}
                        action={
                            <StatusChip
                                status={data.integrations.whatsapp.ok && data.integrations.telegram.ok ? 'ok' : 'error'}
                                label={data.integrations.whatsapp.ok && data.integrations.telegram.ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')}
                            />
                        }
                        className="mb-4"
                    />
                    <div className="space-y-4">
                        <HealthPanel
                            title="WhatsApp"
                            ok={data.integrations.whatsapp.ok}
                            lines={[
                                data.integrations.whatsapp.configured
                                    ? data.integrations.whatsapp.providerReachable
                                        ? t('admin.systemHealth.integrations.reachable', 'Провайдер доступен, учётные данные приняты')
                                        : data.integrations.whatsapp.providerMessage || t('admin.systemHealth.integrations.notResponding', 'Провайдер не отвечает')
                                    : data.integrations.whatsapp.providerMessage || t('admin.systemHealth.integrations.notConfigured', 'Провайдер не настроен'),
                                t('admin.systemHealth.integrations.lastSuccess', 'Последний успех: {date}').replace('{date}', formatDate(data.integrations.whatsapp.lastSuccessDate)),
                                data.integrations.whatsapp.recentFailures > 0 ? t('admin.systemHealth.integrations.failures24h', 'Ошибок за 24ч: {count}').replace('{count}', String(data.integrations.whatsapp.recentFailures)) : t('admin.systemHealth.integrations.noFailures', 'Нет новых сбоев'),
                            ]}
                        />
                        <HealthPanel
                            title="Telegram"
                            ok={data.integrations.telegram.ok}
                            lines={[
                                data.integrations.telegram.configured
                                    ? data.integrations.telegram.providerReachable
                                        ? t('admin.systemHealth.integrations.reachable', 'Провайдер доступен, учётные данные приняты')
                                        : data.integrations.telegram.providerMessage || t('admin.systemHealth.integrations.notResponding', 'Провайдер не отвечает')
                                    : data.integrations.telegram.providerMessage || t('admin.systemHealth.integrations.notConfigured', 'Провайдер не настроен'),
                                t('admin.systemHealth.integrations.lastSuccess', 'Последний успех: {date}').replace('{date}', formatDate(data.integrations.telegram.lastSuccessDate)),
                                data.integrations.telegram.recentFailures > 0 ? t('admin.systemHealth.integrations.failures24h', 'Ошибок за 24ч: {count}').replace('{count}', String(data.integrations.telegram.recentFailures)) : t('admin.systemHealth.integrations.noFailures', 'Нет новых сбоев'),
                            ]}
                        />
                    </div>
                </Card>

                <LoginCodesCard codes={data.loginCodes ?? null} now={Date.parse(data.timestamp)} formatDate={formatDate} />
            </div>

            <Card variant="outlined" padding="md" className="text-xs text-gray-600 dark:text-gray-400">
                <p>
                    {t('admin.systemHealth.footer.prefix', 'Данные обновляются автоматически каждые 30 секунд. Для детальной информации используйте разделы')}{' '}
                    <a href="/admin/monitoring" className="text-blue-600 hover:underline dark:text-blue-400">
                        {t('admin.systemHealth.footer.monitoring', 'Мониторинг')}
                    </a>{' '}
                    {t('admin.systemHealth.footer.and', 'и')}{' '}
                    <a href="/admin/health-check" className="text-blue-600 hover:underline dark:text-blue-400">
                        Health Check
                    </a>
                    {t('admin.systemHealth.footer.suffix', '.')}
                </p>
            </Card>
        </div>
    );
}

/** What Meta's refusal means, for the codes seen with sign-in messages; any other is shown by its number. */
const META_REASONS: Record<string, string> = {
    whatsapp_131026: 'admin.systemHealth.codes.reason.undeliverable',
    whatsapp_131049: 'admin.systemHealth.codes.reason.limited',
    whatsapp_131042: 'admin.systemHealth.codes.reason.payment',
    whatsapp_131031: 'admin.systemHealth.codes.reason.locked',
    whatsapp_132001: 'admin.systemHealth.codes.reason.template',
    whatsapp_190: 'admin.systemHealth.codes.reason.token',
};

/** Accepted and still silent after this long: Meta said nothing about the delivery. */
const SILENT_AFTER_MS = 10 * 60_000;

function LoginCodesCard({ codes, now, formatDate }: { codes: LoginCodesHealth | null; now: number; formatDate: (date: string | null) => string }) {
    const { t } = useLanguage();
    const word = (code: LoginCodesHealth['recent'][number]) => {
        if (code.status === 'delivered') return t('admin.systemHealth.codes.delivered', 'Доставлен');
        if (code.status === 'failed') return t('admin.systemHealth.codes.failed', 'Не доставлен');
        return now - Date.parse(code.createdAt) > SILENT_AFTER_MS
            ? t('admin.systemHealth.codes.silent', 'Нет ответа о доставке')
            : t('admin.systemHealth.codes.accepted', 'Отправлен');
    };
    return (
        <Card variant="elevated" padding="lg" className="md:col-span-2" data-testid="login-codes">
            <SectionHeader
                title={t('admin.systemHealth.codes.title', 'Коды входа в WhatsApp')}
                action={codes && codes.recent.length > 0 ? <StatusChip status={codes.ok ? 'ok' : 'error'} label={codes.ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')} /> : null}
                className="mb-4"
            />
            {!codes ? (
                <p className="text-sm text-gray-600 dark:text-gray-400">{t('admin.systemHealth.codes.unavailable', 'Не удалось загрузить')}</p>
            ) : codes.recent.length === 0 ? (
                <p className="text-sm text-gray-600 dark:text-gray-400">{t('admin.systemHealth.codes.empty', 'За последние 30 дней кодов не отправляли')}</p>
            ) : (
                <ul className="divide-y divide-gray-200 dark:divide-gray-800">
                    {codes.recent.map((code) => (
                        <li key={code.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
                            <span className="text-gray-900 dark:text-gray-100">
                                {formatDate(code.createdAt)} · …{code.phoneTail} · {code.purpose === 'profile' ? t('admin.systemHealth.codes.profile', 'номер в профиле') : t('admin.systemHealth.codes.login', 'вход')}
                            </span>
                            <span className={code.status === 'failed' ? 'text-red-700 dark:text-red-400' : 'text-gray-600 dark:text-gray-300'}>
                                {word(code)}
                                {code.errorCode ? ` — ${META_REASONS[code.errorCode] ? `${t(META_REASONS[code.errorCode])} ` : ''}(${code.errorCode.replace('whatsapp_', 'Meta ')})` : ''}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

function HealthPanel({
    title,
    ok,
    lines,
}: {
    title: string;
    ok: boolean;
    lines: string[];
}) {
    const { t } = useLanguage();
    return (
        <div
            className={`rounded-lg border p-4 ${
                ok
                    ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30'
                    : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/30'
            }`}
        >
            <div className="mb-2 flex items-center justify-between gap-3">
                <span className="font-medium text-gray-900 dark:text-gray-100">{title}</span>
                <StatusChip status={ok ? 'ok' : 'error'} label={ok ? 'OK' : t('admin.systemHealth.problem', 'Проблема')} />
            </div>
            <div className="space-y-1.5">
                {lines.map((line, index) => (
                    <p key={index} className="text-sm text-gray-600 dark:text-gray-300">
                        {line}
                    </p>
                ))}
            </div>
        </div>
    );
}

function MetricBlock({
    label,
    value,
    highlight = false,
}: {
    label: string;
    value: string | number;
    highlight?: boolean;
}) {
    return (
        <div>
            <p className="text-xs text-gray-600 dark:text-gray-400">{label}</p>
            <p className={`mt-1 text-lg font-semibold ${highlight ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'}`}>{value}</p>
        </div>
    );
}

