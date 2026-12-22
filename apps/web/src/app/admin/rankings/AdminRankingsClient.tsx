'use client';

import { lastFinishedPeriods, type RankingCity, type RankingPeriodKind, type SpecialtySlug } from '@shared-client/rankings';
import { useCallback, useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { rankingPeriodText } from '@/lib/rankings/rankingText';

type Config = { month_min_reviews: number; year_min_reviews: number; min_participants: number; top_size: number; prior_weight: number; returning_weight: number; starts_from: string };
type Group = { city: RankingCity; specialty: SpecialtySlug; participants: number; reviews_count: number; published: boolean };
type Period = { period_kind: RankingPeriodKind; period_start: string; computed_at: string; groups: Group[] };

// Labels come from the ratings dictionary (ru, ky, en).
const CONFIG_FIELDS: Array<[keyof Config, string]> = [
    ['month_min_reviews', 'ratings.admin.monthMin'],
    ['year_min_reviews', 'ratings.admin.yearMin'],
    ['min_participants', 'ratings.admin.minParticipants'],
    ['top_size', 'ratings.admin.topSize'],
    ['prior_weight', 'ratings.admin.priorWeight'],
    ['returning_weight', 'ratings.admin.returningWeight'],
    ['starts_from', 'ratings.admin.startsFrom'],
];

/** Super admin: ranking_config, the computed snapshots with their groups, compute and an explicit recompute. */
export function AdminRankingsClient() {
    const { t, locale } = useLanguage();
    const [config, setConfig] = useState<Record<keyof Config, string> | null>(null);
    const [periods, setPeriods] = useState<Period[]>([]);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger' | 'info'; text: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const latest = lastFinishedPeriods();
    const [target, setTarget] = useState(`month:${latest.month}`);

    const load = useCallback(async () => {
        const response = await fetch('/admin/api/rankings', { cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) {
            setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('ratings.admin.error', 'Не удалось выполнить действие') });
            return;
        }
        const loaded = payload.data.config as Config | null;
        if (loaded) setConfig(Object.fromEntries(CONFIG_FIELDS.map(([key]) => [key, String(loaded[key])])) as Record<keyof Config, string>);
        setPeriods(payload.data.periods as Period[]);
    }, [t]);

    useEffect(() => { void load(); }, [load]);

    async function post(url: string, body: unknown) {
        setBusy(true);
        setMessage(null);
        try {
            const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
                setMessage({ variant: 'danger', text: typeof payload.message === 'string' ? payload.message : t('ratings.admin.error', 'Не удалось выполнить действие') });
                return null;
            }
            return payload.data;
        } finally {
            setBusy(false);
        }
    }

    async function saveConfig(event: React.FormEvent) {
        event.preventDefault();
        if (!config) return;
        const body = Object.fromEntries(CONFIG_FIELDS.map(([key]) => [key, key === 'starts_from' ? config[key] : Number(config[key])]));
        if (await post('/admin/api/rankings/config', body)) setMessage({ variant: 'success', text: t('ratings.admin.saved', 'Сохранено') });
    }

    async function compute(kind: RankingPeriodKind, start: string, force: boolean, confirmed = false) {
        if (force && !confirmed && !window.confirm(t('ratings.admin.recomputeConfirm', 'Пересчитать снимок?'))) return;
        const data = await post('/admin/api/rankings/compute', { period: kind, start, force });
        if (!data) return;
        // A period before ranking_config.starts_from is skipped; the super-admin may compute it anyway.
        if (data.status === 'not_started') {
            if (window.confirm(t('ratings.admin.notStarted', '{date}').replace('{date}', String(data.starts_from ?? '')))) {
                await compute(kind, start, true, true);
            }
            return;
        }
        setMessage(data.status === 'frozen'
            ? { variant: 'info', text: t('ratings.admin.frozen', 'Снимок уже есть и заморожен.') }
            : {
                variant: 'success',
                text: t('ratings.admin.computed', 'Итоги подведены: групп {groups}, опубликовано {published}, мест {rows}')
                    .replace('{groups}', String(data.groups)).replace('{published}', String(data.published)).replace('{rows}', String(data.rows)),
            });
        await load();
    }

    const [targetKind, targetStart] = target.split(':') as [RankingPeriodKind, string];

    return (
        <main className="mx-auto max-w-4xl space-y-6 px-4 py-8" data-testid="admin-rankings">
            <h1 className="type-page-title text-[var(--text-primary)]">{t('ratings.admin.title', 'Рейтинг мастеров')}</h1>
            {message ? <AlertBanner variant={message.variant} message={message.text} /> : null}

            <Card variant="elevated" padding="lg">
                <h2 className="type-section-title mb-4 text-[var(--text-primary)]">{t('ratings.admin.config', 'Настройки')}</h2>
                {config ? (
                    <form onSubmit={saveConfig} className="grid gap-4 sm:grid-cols-2">
                        {CONFIG_FIELDS.map(([key, labelKey]) => (
                            <Input
                                key={key}
                                type={key === 'starts_from' ? 'date' : 'number'}
                                label={t(labelKey)}
                                value={config[key]}
                                min={key === 'starts_from' ? undefined : key === 'returning_weight' ? 0 : key === 'prior_weight' ? 0.5 : 1}
                                max={key === 'returning_weight' ? 0.5 : undefined}
                                step={key === 'starts_from' ? undefined : key === 'returning_weight' ? 0.05 : key === 'prior_weight' ? 0.5 : 1}
                                onChange={(event) => setConfig({ ...config, [key]: event.target.value })}
                            />
                        ))}
                        <div className="flex items-end">
                            <Button type="submit" disabled={busy}>{t('ratings.admin.save', 'Сохранить')}</Button>
                        </div>
                    </form>
                ) : null}
            </Card>

            <Card variant="elevated" padding="lg">
                <h2 className="type-section-title mb-4 text-[var(--text-primary)]">{t('ratings.admin.snapshots', 'Снимки')}</h2>
                <div className="mb-4 flex flex-wrap items-end gap-3">
                    <Select label={t('ratings.top.period', 'Период')} value={target} onChange={(event) => setTarget(event.target.value)}>
                        {[`month:${latest.month}`, `year:${latest.year}`].map((value) => {
                            const [kind, start] = value.split(':') as [RankingPeriodKind, string];
                            return <option key={value} value={value}>{t(`ratings.kind.${kind}`, kind)}: {rankingPeriodText(kind, start, locale, t)}</option>;
                        })}
                    </Select>
                    <Button type="button" disabled={busy} onClick={() => void compute(targetKind, targetStart, false)}>
                        {t('ratings.admin.compute', 'Подвести итоги')}
                    </Button>
                </div>
                {periods.length === 0 ? (
                    <p className="type-body text-[var(--text-secondary)]">{t('ratings.admin.empty', 'Снимков пока нет')}</p>
                ) : (
                    <ul className="space-y-4">
                        {periods.map((period) => (
                            <li key={`${period.period_kind}:${period.period_start}`} className="rounded-xl border border-[var(--border-subtle)] p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <p className="type-label text-[var(--text-primary)]">
                                            {t(`ratings.kind.${period.period_kind}`, period.period_kind)}: {rankingPeriodText(period.period_kind, period.period_start, locale, t)}
                                        </p>
                                        <p className="type-caption text-[var(--text-muted)]">
                                            {t('ratings.admin.computedAt', 'Подведён {date}').replace('{date}', new Date(period.computed_at).toLocaleString(locale === 'en' ? 'en-GB' : 'ru-RU'))}
                                        </p>
                                    </div>
                                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void compute(period.period_kind, period.period_start, true)}>
                                        {t('ratings.admin.recompute', 'Пересчитать')}
                                    </Button>
                                </div>
                                <ul className="mt-2 space-y-1">
                                    {period.groups.map((group) => (
                                        <li key={`${group.city}:${group.specialty}`} className="type-caption text-[var(--text-secondary)]">
                                            {t('ratings.admin.groupLine', '{city} · {specialty}: мастеров {participants}, отзывов {reviews}')
                                                .replace('{city}', t(`ratings.city.${group.city}`, group.city))
                                                .replace('{specialty}', t(`ratings.specialty.${group.specialty}`, group.specialty))
                                                .replace('{participants}', String(group.participants))
                                                .replace('{reviews}', String(group.reviews_count))}
                                            {group.published ? (
                                                <Link
                                                    href={`/top?${new URLSearchParams({ period: period.period_kind, start: period.period_start, city: group.city, specialty: group.specialty }).toString()}`}
                                                    className="ml-2 text-indigo-600 hover:underline dark:text-indigo-400"
                                                >
                                                    {t('ratings.admin.view', 'Показать')}
                                                </Link>
                                            ) : (
                                                <span className="ml-2 text-[var(--text-muted)]">({t('ratings.admin.notPublished', 'не опубликовано')})</span>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </main>
    );
}
