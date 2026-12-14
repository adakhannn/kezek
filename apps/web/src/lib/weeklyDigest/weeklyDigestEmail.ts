import { escapeHtml } from '@/lib/htmlEscape';
import { notificationText, type NotificationLocale, type NotificationTextKey } from '@/lib/notifications/notificationText';
import type { DigestMetric, WeeklyDigest } from '@/lib/weeklyDigest/weeklyDigestTypes';

/**
 * The weekly digest letter and push (docs/digest/WEEKLY_DIGEST.md §Письмо) in the owner's language
 * (profiles.preferred_locale, as every owner notification): HTML and plain text, a link to «Отчёты» and the
 * unsubscribe link. Texts: server.notifications.weeklyDigest.* in serverNotifications.{ru,ky,en}.ts.
 */

type Key = 'subject' | 'heading' | 'intro' | 'turnover' | 'visits' | 'bookings' | 'noShow' | 'cancelled' | 'previous'
    | 'moneyLocked' | 'moneyLockedNoPlan' | 'lapsedTitle' | 'lapsedLine' | 'lapsedMore' | 'lapsedNone' | 'nextWeekTitle'
    | 'nextWeekTotal' | 'staffLine' | 'staffBusy' | 'staffFree' | 'noStaff' | 'hoursMinutes' | 'hours' | 'minutes'
    | 'adviceTitle' | 'adviceNote' | 'openReports' | 'footer' | 'unsubscribe' | 'settingsHint' | 'pushTitle' | 'pushBody'
    | 'pushBodyNoMoney' | 'money';

const text = (locale: NotificationLocale, key: Key, values?: Record<string, string | number>) =>
    notificationText(locale, `server.notifications.weeklyDigest.${key}` as NotificationTextKey, values);

/** «15 400 сом» (whole som, grouped; en «15,400 som»). */
export function formatDigestMoney(amount: number, locale: NotificationLocale): string {
    const grouped = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 0 }).format(Math.round(amount)).replace(/[\u00a0\u202f]/g, ' ');
    return text(locale, 'money', { amount: grouped });
}

/** «↑ 12%», «↓ 5%», «→ 0%»; «—» without a previous week. */
export function formatChange(change: number | null): string {
    if (change === null) return '—';
    if (change > 0) return `↑ ${change}%`;
    if (change < 0) return `↓ ${Math.abs(change)}%`;
    return '→ 0%';
}

/** «7–13.12.2026», «30.11–06.12.2026» (dates of the business calendar; no time zone involved). */
export function formatWeekRange(from: string, to: string): string {
    const [fy, fm, fd] = from.split('-');
    const [ty, tm, td] = to.split('-');
    if (fy === ty && fm === tm) return `${Number(fd)}–${td}.${tm}.${ty}`;
    if (fy === ty) return `${fd}.${fm}–${td}.${tm}.${ty}`;
    return `${fd}.${fm}.${fy}–${td}.${tm}.${ty}`;
}

/** «12 ч 30 мин», «3 ч», «45 мин». */
export function formatBookedTime(minutes: number, locale: NotificationLocale): string {
    const total = Math.max(0, Math.round(minutes));
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (hours && rest) return text(locale, 'hoursMinutes', { hours, minutes: rest });
    if (hours) return text(locale, 'hours', { hours });
    return text(locale, 'minutes', { minutes: rest });
}

function dayMonth(date: string): string {
    const [, m, d] = date.split('-');
    return `${d}.${m}`;
}

function planName(plan: { name_ru: string; name_ky: string | null; name_en: string | null }, locale: NotificationLocale): string {
    return (locale === 'ky' ? plan.name_ky : locale === 'en' ? plan.name_en : plan.name_ru) || plan.name_ru;
}

type Row = { label: string; value: string; change: string; previous: string };

function metricRow(locale: NotificationLocale, label: Key, metric: DigestMetric, money = false): Row {
    const format = (value: number) => (money ? formatDigestMoney(value, locale) : String(value));
    return { label: text(locale, label), value: format(metric.value), change: formatChange(metric.change_pct), previous: text(locale, 'previous', { value: format(metric.previous) }) };
}

export type DigestLetter = { subject: string; html: string; text: string; pushTitle: string; pushBody: string };

export function buildWeeklyDigestLetter(digest: WeeklyDigest, params: {
    locale: NotificationLocale; business: string; origin: string; unsubscribeUrl: string | null;
}): DigestLetter {
    const { locale, business } = params;
    const range = formatWeekRange(digest.week_start, digest.week_end);
    const reportsUrl = `${params.origin}/dashboard/analytics`;
    const rows: Row[] = [];
    let moneyNote: string | null = null;
    if (digest.money.locked) {
        moneyNote = digest.money.required_plan
            ? text(locale, 'moneyLocked', { plan: planName(digest.money.required_plan, locale) })
            : text(locale, 'moneyLockedNoPlan');
    } else {
        rows.push(metricRow(locale, 'turnover', digest.money.turnover, true), metricRow(locale, 'visits', digest.money.visits));
    }
    rows.push(metricRow(locale, 'bookings', digest.bookings.total), metricRow(locale, 'noShow', digest.bookings.no_show),
        metricRow(locale, 'cancelled', digest.bookings.cancelled));

    const lapsed = digest.lapsed.clients.map((client) => text(locale, 'lapsedLine', { name: client.name, visits: client.visits, date: dayMonth(client.last_visit) }));
    const lapsedMore = digest.lapsed.total > digest.lapsed.clients.length ? text(locale, 'lapsedMore', { count: digest.lapsed.total }) : null;
    const staff = digest.upcoming.staff.map((row) => {
        const line = text(locale, 'staffLine', { name: row.name, count: row.bookings, time: formatBookedTime(row.booked_minutes, locale) });
        const level = row.level === 'busy' ? text(locale, 'staffBusy') : row.level === 'free' ? text(locale, 'staffFree') : null;
        return level ? `${line} (${level})` : line;
    });
    const nextTotal = text(locale, 'nextWeekTotal', { count: digest.upcoming.bookings, time: formatBookedTime(digest.upcoming.booked_minutes, locale) });

    // ---------------------------------------------------------------- plain text
    const plain: string[] = [text(locale, 'heading', { range }), '', text(locale, 'intro', { business }), ''];
    for (const row of rows) plain.push(`${row.label}: ${row.value} ${row.change} (${row.previous})`);
    if (moneyNote) plain.push(moneyNote);
    plain.push('', text(locale, 'lapsedTitle'));
    if (lapsed.length) plain.push(...lapsed.map((line) => `- ${line}`)); else plain.push(text(locale, 'lapsedNone'));
    if (lapsedMore) plain.push(lapsedMore);
    plain.push('', text(locale, 'nextWeekTitle'), nextTotal);
    if (staff.length) plain.push(...staff.map((line) => `- ${line}`)); else plain.push(text(locale, 'noStaff'));
    if (digest.advice) plain.push('', `${text(locale, 'adviceTitle')}: ${digest.advice}`, text(locale, 'adviceNote'));
    plain.push('', `${text(locale, 'openReports')}: ${reportsUrl}`, '', text(locale, 'footer', { business }));
    if (params.unsubscribeUrl) plain.push(`${text(locale, 'unsubscribe')}: ${params.unsubscribeUrl}`);
    plain.push(text(locale, 'settingsHint'));

    // ---------------------------------------------------------------- HTML (escaped everywhere: names come from the data)
    const e = escapeHtml;
    const td = 'padding:6px 8px;border-bottom:1px solid #eee;';
    const html = [
        '<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111;max-width:560px">',
        `<h2 style="margin:0 0 4px">${e(text(locale, 'heading', { range }))}</h2>`,
        `<p style="margin:0 0 16px;color:#555">${e(text(locale, 'intro', { business }))}</p>`,
        '<table style="border-collapse:collapse;width:100%;margin-bottom:8px">',
        ...rows.map((row) => `<tr><td style="${td}">${e(row.label)}</td><td style="${td}font-weight:600;text-align:right">${e(row.value)}</td>`
            + `<td style="${td}text-align:right;white-space:nowrap">${e(row.change)}</td><td style="${td}color:#777;font-size:13px">${e(row.previous)}</td></tr>`),
        '</table>',
        moneyNote ? `<p style="color:#555">${e(moneyNote)}</p>` : '',
        `<h3 style="margin:20px 0 6px">${e(text(locale, 'lapsedTitle'))}</h3>`,
        lapsed.length ? `<ul style="margin:0;padding-left:20px">${lapsed.map((line) => `<li>${e(line)}</li>`).join('')}</ul>` : `<p style="margin:0">${e(text(locale, 'lapsedNone'))}</p>`,
        lapsedMore ? `<p style="margin:6px 0 0;color:#555">${e(lapsedMore)}</p>` : '',
        `<h3 style="margin:20px 0 6px">${e(text(locale, 'nextWeekTitle'))}</h3>`,
        `<p style="margin:0 0 6px">${e(nextTotal)}</p>`,
        staff.length ? `<ul style="margin:0;padding-left:20px">${staff.map((line) => `<li>${e(line)}</li>`).join('')}</ul>` : `<p style="margin:0">${e(text(locale, 'noStaff'))}</p>`,
        digest.advice ? `<div style="margin:20px 0;padding:12px 14px;background:#f5f7fb;border-radius:8px"><strong>${e(text(locale, 'adviceTitle'))}</strong><br>${e(digest.advice)}`
            + `<div style="margin-top:6px;color:#777;font-size:12px">${e(text(locale, 'adviceNote'))}</div></div>` : '',
        `<p style="margin:20px 0"><a href="${e(reportsUrl)}" style="background:#111;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${e(text(locale, 'openReports'))}</a></p>`,
        `<p style="color:#777;font-size:12px;margin:24px 0 0">${e(text(locale, 'footer', { business }))}`,
        params.unsubscribeUrl ? ` <a href="${e(params.unsubscribeUrl)}" style="color:#777">${e(text(locale, 'unsubscribe'))}</a>.` : '',
        ` ${e(text(locale, 'settingsHint'))}</p>`,
        '</div>',
    ].join('');

    // ---------------------------------------------------------------- push
    const pushBody = digest.money.locked
        ? text(locale, 'pushBodyNoMoney', { business, bookings: digest.bookings.total.value, change: formatChange(digest.bookings.total.change_pct) })
        : text(locale, 'pushBody', { business, turnover: formatDigestMoney(digest.money.turnover.value, locale),
            change: formatChange(digest.money.turnover.change_pct), bookings: digest.bookings.total.value });

    return { subject: text(locale, 'subject', { range, business }), html, text: plain.join('\n'), pushTitle: text(locale, 'pushTitle'), pushBody };
}
