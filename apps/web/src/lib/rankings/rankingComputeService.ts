import { isRankingCity, isSpecialtySlug, lastFinishedPeriods, type RankingPeriodKind } from '@shared-client/rankings';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { getExpoAccessToken } from '@/lib/env';
import { logError, logWarn } from '@/lib/log';
import { notificationLocale, notificationText, type NotificationLocale } from '@/lib/notifications/notificationText';
import { EXPO_PUSH_SEND_URL } from '@/lib/notifications/outboxTransport';
import { listPushTokens, maskPushToken, removeInvalidPushToken } from '@/lib/pushTokens';
import type { DbClient, DbQueryClient } from '@/lib/supabaseTypes';

/**
 * Computing and freezing the master rankings (docs/RATINGS_V2.md §3) and telling masters of a new
 * top-10 place. compute_staff_rankings does the counting in SQL; a computed period is frozen and a
 * second call returns `frozen` unless the super-admin forces a recompute.
 */

export type ComputeResult = {
    /** not_started: a period before ranking_config.starts_from, not computed (nothing stored). */
    status: 'computed' | 'frozen' | 'not_started';
    period_kind: RankingPeriodKind;
    period_start: string;
    groups: number;
    published: number;
    rows: number;
};

type Failure = { ok: false; status: number; error: string; message: string };

export async function computeStaffRankings(
    admin: DbQueryClient,
    kind: RankingPeriodKind,
    start: string,
    options: { force?: boolean; actorId?: string | null } = {},
): Promise<{ ok: true; data: ComputeResult } | Failure> {
    const { data, error } = await admin.rpc('compute_staff_rankings', {
        p_kind: kind,
        p_start: start,
        p_force: options.force === true,
        ...(options.actorId ? { p_actor: options.actorId } : {}),
    });
    if (error) {
        const message = error.message ?? '';
        if (message.includes('RANKING_PERIOD_NOT_FINISHED')) {
            return { ok: false, status: 409, error: 'period_not_finished', message: serverCommonRu['server.common.rankingPeriodNotFinished'] };
        }
        if (message.includes('INVALID_RANKING_PERIOD')) {
            return { ok: false, status: 400, error: 'invalid_period', message: serverCommonRu['server.common.rankingPeriodInvalid'] };
        }
        return { ok: false, status: 500, error: 'internal', message: reportDatabaseError('ComputeStaffRankings', error, DATABASE_FAILURE_MESSAGES.save) };
    }
    return { ok: true, data: data as unknown as ComputeResult };
}

type NotifyRow = {
    id: string;
    place: number;
    period_kind: string;
    period_start: string;
    city: string;
    staff_id: string;
    specialties: { slug: string; name_ru: string; name_ky: string; name_en: string } | null;
    staff: { user_id: string | null; ranking_opt_in: boolean; is_active: boolean | null } | null;
};

function specialtyName(row: NotifyRow, locale: NotificationLocale): string {
    const specialty = row.specialties;
    if (!specialty) return '';
    return (locale === 'ky' ? specialty.name_ky : locale === 'en' ? specialty.name_en : specialty.name_ru) || specialty.name_ru;
}

function periodText(row: NotifyRow, locale: NotificationLocale): string {
    const year = row.period_start.slice(0, 4);
    return row.period_kind === 'year'
        ? notificationText(locale, 'server.notifications.rankingPeriodYear', { year })
        : notificationText(locale, 'server.notifications.rankingPeriodMonth', { month: row.period_start.slice(5, 7), year });
}

export type NotifyResult = { rows: number; pushed: number; failed: number };

/**
 * Push to every master with a new top-10 place of the period (notified_at is null). The place is also
 * in the master's cabinet; a row is marked notified whether or not the master has the app, so a
 * recompute does not notify twice for the same row. A push failure is logged and counted, never thrown.
 */
export async function notifyNewRankingPlaces(
    admin: DbClient,
    kind: RankingPeriodKind,
    start: string,
    fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: NotifyResult } | Failure> {
    // Claim first, push second: one UPDATE ... WHERE notified_at IS NULL RETURNING marks the rows, so two
    // runs at once (the cron and a super-admin compute) never push the same place twice. A failed push is
    // not retried (at most once); the place stays visible in the master's cabinet.
    const claimed = await admin
        .from('staff_rankings')
        .update({ notified_at: new Date().toISOString() })
        .eq('period_kind', kind)
        .eq('period_start', start)
        .lte('place', 10)
        .is('notified_at', null)
        .select('id');
    if (claimed.error) return { ok: false, status: 500, error: 'internal', message: reportDatabaseError('RankingNotify', claimed.error, DATABASE_FAILURE_MESSAGES.save) };
    const ids = (claimed.data ?? []).map((row) => row.id);
    if (ids.length === 0) return { ok: true, data: { rows: 0, pushed: 0, failed: 0 } };

    const { data, error } = await admin
        .from('staff_rankings')
        .select('id,place,period_kind,period_start,city,staff_id,specialties(slug,name_ru,name_ky,name_en),staff(user_id,ranking_opt_in,is_active)')
        .in('id', ids);
    if (error) return { ok: false, status: 500, error: 'internal', message: reportDatabaseError('RankingNotify', error, DATABASE_FAILURE_MESSAGES.load) };
    const rows = (data ?? []) as unknown as NotifyRow[];

    const recipients = rows.filter((row) => row.staff?.user_id && row.staff.ranking_opt_in && row.staff.is_active !== false
        && isRankingCity(row.city) && isSpecialtySlug(row.specialties?.slug));
    const userIds = [...new Set(recipients.map((row) => row.staff!.user_id!))];
    let pushed = 0;
    let failed = 0;
    if (userIds.length > 0) {
        try {
            const [tokens, profiles] = await Promise.all([
                listPushTokens(admin, userIds),
                admin.from('profiles').select('id, preferred_locale').in('id', userIds),
            ]);
            const localeById = new Map((profiles.data ?? []).map((row: { id: string; preferred_locale: string | null }) => [row.id, notificationLocale(row.preferred_locale)]));
            const messages = recipients.flatMap((row) => {
                const userId = row.staff!.user_id!;
                const locale = localeById.get(userId) ?? 'ru';
                const body = notificationText(locale, 'server.notifications.rankingBody', {
                    place: row.place,
                    specialty: specialtyName(row, locale),
                    city: notificationText(locale, `server.notifications.rankingCity.${row.city as 'osh' | 'bishkek' | 'other'}`),
                    period: periodText(row, locale),
                });
                return tokens.filter((token) => token.user_id === userId).map((token) => ({
                    to: token.token,
                    title: notificationText(locale, 'server.notifications.rankingTitle'),
                    body,
                    sound: 'default',
                    priority: 'default',
                    channelId: 'default',
                    data: { type: 'ranking', periodKind: row.period_kind, periodStart: row.period_start, city: row.city, specialty: row.specialties?.slug, place: row.place },
                }));
            });
            for (let i = 0; i < messages.length; i += 100) {
                const batch = messages.slice(i, i + 100);
                const result = await sendExpoBatch(admin, batch, fetchImpl);
                pushed += result.pushed;
                failed += result.failed;
            }
        } catch (pushError) {
            logError('RankingNotify', 'Ranking push failed', pushError);
            failed += 1;
        }
    }

    return { ok: true, data: { rows: rows.length, pushed, failed } };
}

async function sendExpoBatch(admin: DbClient, batch: Array<{ to: string }>, fetchImpl: typeof fetch): Promise<{ pushed: number; failed: number }> {
    const headers: Record<string, string> = { 'content-type': 'application/json', Accept: 'application/json' };
    const token = getExpoAccessToken()?.trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
        const response = await fetchImpl(EXPO_PUSH_SEND_URL, { method: 'POST', headers, body: JSON.stringify(batch), signal: controller.signal });
        const body = await response.json().catch(() => null) as { data?: Array<{ status?: string; details?: { error?: string } }> } | null;
        if (!response.ok || !Array.isArray(body?.data)) {
            logWarn('RankingNotify', 'Expo push request failed', { status: response.status });
            return { pushed: 0, failed: batch.length };
        }
        let pushed = 0;
        let failed = 0;
        for (const [index, ticket] of body.data.entries()) {
            if (ticket?.status === 'ok') { pushed += 1; continue; }
            failed += 1;
            if (ticket?.details?.error === 'DeviceNotRegistered' && batch[index]) {
                await removeInvalidPushToken(admin, batch[index].to).catch((removeError) =>
                    logWarn('RankingNotify', 'Unregistered push token could not be removed', { token: maskPushToken(batch[index].to), error: removeError }));
            }
        }
        return { pushed, failed };
    } finally {
        clearTimeout(timer);
    }
}

export type RankingsCronResult = {
    month: ComputeResult;
    year: ComputeResult;
    notified: { month: NotifyResult; year: NotifyResult };
};

/**
 * The monthly run (cron every night at 21:00 UTC = 03:00 Asia/Bishkek): the last finished month and year
 * are computed once and then frozen, so the first run after the 1st (or 1 January) computes and every
 * later run only answers `frozen`. New places are notified after computing.
 */
export async function runStaffRankingsCron(admin: DbClient, now: Date = new Date(), fetchImpl: typeof fetch = fetch): Promise<{ ok: true; data: RankingsCronResult } | Failure> {
    const periods = lastFinishedPeriods(now);
    const month = await computeStaffRankings(admin, 'month', periods.month);
    if (!month.ok) return month;
    const year = await computeStaffRankings(admin, 'year', periods.year);
    if (!year.ok) return year;
    const notifiedMonth = await notifyNewRankingPlaces(admin, 'month', periods.month, fetchImpl);
    if (!notifiedMonth.ok) return notifiedMonth;
    const notifiedYear = await notifyNewRankingPlaces(admin, 'year', periods.year, fetchImpl);
    if (!notifiedYear.ok) return notifiedYear;
    return { ok: true, data: { month: month.data, year: year.data, notified: { month: notifiedMonth.data, year: notifiedYear.data } } };
}
