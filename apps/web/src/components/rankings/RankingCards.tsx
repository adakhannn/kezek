'use client';

import type { RankingCity, RankingPeriodKind, SpecialtySlug } from '@shared-client/rankings';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { rankingPeriodText } from '@/lib/rankings/rankingText';

type Place = {
    period_kind: RankingPeriodKind;
    period_start: string;
    city: RankingCity;
    specialty: SpecialtySlug;
    place: number;
};

type Translate = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

/** «2 место · Барбер · Ош · ноябрь 2026». */
export function rankingPlaceText(place: Place, locale: Locale, t: Translate, template = t('ratings.staff.placeLine', '{place} место · {specialty} · {city} · {period}')): string {
    return template
        .replace('{place}', String(place.place))
        .replace('{specialty}', t(`ratings.specialty.${place.specialty}`, place.specialty))
        .replace('{city}', t(`ratings.city.${place.city}`, place.city))
        .replace('{period}', rankingPeriodText(place.period_kind, place.period_start, locale, t));
}

/** `rankingsOpen` false (audit P2: the business's city has no public ranking yet) hides the card. */
type StaffState = { optIn: boolean; businessOptOut: boolean; places: Place[]; rankingsOpen?: boolean };

/**
 * The master's cabinet (docs/RATINGS_V2.md §3): the consent switch «Участвовать в рейтинге лучших мастеров
 * Kelchi» and the master's top-10 places. GET/POST /api/staff/ranking-consent.
 */
export function StaffRankingCard() {
    const { t, locale } = useLanguage();
    const [state, setState] = useState<StaffState | null>(null);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);

    useEffect(() => {
        let active = true;
        if (typeof fetch !== 'function') return undefined;
        fetch('/api/staff/ranking-consent', { cache: 'no-store' })
            .then((response) => response.json())
            .then((payload) => {
                if (!active) return;
                if (payload?.ok && payload.data) setState(payload.data as StaffState);
                else setLoadFailed(true);
            })
            .catch(() => { if (active) setLoadFailed(true); });
        return () => { active = false; };
    }, []);

    async function toggle(optIn: boolean) {
        if (!state) return;
        const previous = state.optIn;
        setState({ ...state, optIn });
        setSaving(true);
        setMessage(null);
        try {
            const response = await fetch('/api/staff/ranking-consent', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ optIn }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) throw new Error('save failed');
            setMessage({ variant: 'success', text: t('ratings.staff.saved', 'Сохранено') });
        } catch {
            setState((current) => (current ? { ...current, optIn: previous } : current));
            setMessage({ variant: 'danger', text: t('ratings.staff.saveError', 'Не удалось сохранить. Попробуйте ещё раз.') });
        } finally {
            setSaving(false);
        }
    }

    // Nothing until the answer: a card that appears and then vanishes (city not open) would only flicker.
    if (loadFailed || !state || state.rankingsOpen === false) return null;

    return (
        <Card variant="elevated" className="p-4 sm:p-6" data-testid="staff-ranking-card">
            <h2 className="mb-3 text-xl font-bold text-gray-900 dark:text-gray-100 sm:text-2xl">{t('ratings.staff.title', 'Рейтинг лучших мастеров')}</h2>
            {message ? <AlertBanner variant={message.variant} message={message.text} compact className="mb-3" /> : null}
            <label className="flex items-start gap-3">
                <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={state?.optIn ?? false}
                    disabled={!state || saving}
                    onChange={(event) => void toggle(event.target.checked)}
                    data-testid="ranking-consent"
                />
                <span className="text-sm text-gray-800 dark:text-gray-200">
                    {t('ratings.staff.consent', 'Участвовать в рейтинге лучших мастеров Kelchi: имя, фото и место работы будут видны всем')}
                </span>
            </label>
            {state?.businessOptOut ? (
                <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{t('ratings.staff.businessOptOut', 'Владелец отключил участие бизнеса в рейтинге, поэтому вас в нём не будет.')}</p>
            ) : null}
            {state ? (
                <div className="mt-4">
                    <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{t('ratings.staff.places', 'Ваши места')}</h3>
                    {state.places.length === 0 ? (
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('ratings.staff.noPlaces', 'Пока нет мест в топ-10. Итоги подводятся 1-го числа каждого месяца.')}</p>
                    ) : (
                        <ul className="mt-1 space-y-1" data-testid="staff-ranking-places">
                            {state.places.map((place) => (
                                <li key={`${place.period_kind}-${place.period_start}-${place.city}-${place.specialty}`} className="text-sm text-gray-800 dark:text-gray-200">
                                    🏆 {rankingPlaceText(place, locale, t)}
                                </li>
                            ))}
                        </ul>
                    )}
                    <Link href="/top" className="mt-3 inline-block items-center text-sm font-medium text-indigo-600 max-md:inline-flex max-md:min-h-11 hover:underline dark:text-indigo-400">
                        {t('ratings.staff.openTop', 'Открыть рейтинг')}
                    </Link>
                </div>
            ) : null}
        </Card>
    );
}

type OwnerState = { optedOut: boolean; consenting: number; total: number; places: Array<Place & { staff_id: string; full_name: string }>; rankingsOpen?: boolean };

/** The owner's block on the cabinet home: the business's masters in the Kelchi rankings. GET /api/dashboard/rankings. */
export function OwnerRankingsCard() {
    const { t, locale } = useLanguage();
    const [state, setState] = useState<OwnerState | null>(null);

    useEffect(() => {
        let active = true;
        if (typeof fetch !== 'function') return undefined;
        fetch('/api/dashboard/rankings', { cache: 'no-store' })
            .then((response) => response.json())
            .then((payload) => { if (active && payload?.ok && payload.data) setState(payload.data as OwnerState); })
            .catch(() => undefined);
        return () => { active = false; };
    }, []);

    if (!state || state.rankingsOpen === false) return null;
    const lineTemplate = t('ratings.owner.line', '{name}: {place} место · {specialty} · {city} · {period}');

    return (
        <section className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 shadow-sm dark:border-indigo-900 dark:bg-indigo-950/30" data-testid="owner-rankings-card">
            <p className="type-label text-indigo-900 dark:text-indigo-100">{t('ratings.owner.title', 'Ваши мастера в рейтинге Kelchi')}</p>
            {state.optedOut ? (
                <p className="type-caption mt-1 text-indigo-800/80 dark:text-indigo-200/90">{t('ratings.owner.optedOut', 'Участие бизнеса в рейтинге отключено в настройках.')}</p>
            ) : (
                <>
                    <p className="type-caption mt-1 text-indigo-800/80 dark:text-indigo-200/90">
                        {t('ratings.owner.consenting', 'Согласились участвовать: {count} из {total}').replace('{count}', String(state.consenting)).replace('{total}', String(state.total))}
                    </p>
                    {state.places.length === 0 ? (
                        <p className="type-caption mt-2 text-indigo-800/80 dark:text-indigo-200/90">{t('ratings.owner.empty', 'Пока никого в топ-10. Мастер участвует, только если сам согласился в своём кабинете.')}</p>
                    ) : (
                        <ul className="mt-2 space-y-1">
                            {state.places.map((place) => (
                                <li key={`${place.staff_id}-${place.period_kind}-${place.period_start}-${place.city}-${place.specialty}`} className="text-sm text-indigo-950 dark:text-indigo-50">
                                    🏆 {rankingPlaceText(place, locale, t, lineTemplate.replace('{name}', place.full_name))}
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
            <Link href="/top" className="type-caption mt-2 inline-block items-center text-indigo-700 max-md:inline-flex max-md:min-h-11 underline hover:no-underline dark:text-indigo-300">
                {t('ratings.staff.openTop', 'Открыть рейтинг')}
            </Link>
        </section>
    );
}
