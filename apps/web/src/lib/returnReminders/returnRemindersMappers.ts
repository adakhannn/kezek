import type {
    ReturnReminderMode,
    ReturnReminderOptedOut,
    ReturnReminderSettings,
    ReturnReminderStats,
    ReturnRemindersAccount,
    ServiceReturnReminder,
} from '@shared-client/returnReminders';

import type { RebookVisit } from '@/lib/rebookPreset';
import { returnRemindersEnabled } from '@/lib/returnReminders/returnRemindersConfig';

/**
 * The snake_case answers of the return reminder SQL functions (20261226090200) as the camelCase HTTP shapes of
 * @shared-client/returnReminders. A shape that does not match throws ReturnReminderShapeError: the service logs it
 * and answers 500 instead of passing an unknown value on.
 */
export class ReturnReminderShapeError extends Error {
    constructor(message: string) { super(message); this.name = 'ReturnReminderShapeError'; }
}

type Row = Record<string, unknown>;

function record(value: unknown, what: string): Row {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ReturnReminderShapeError(`${what}: not an object`);
    return value as Row;
}

function int(value: unknown, what: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new ReturnReminderShapeError(`${what}: not a count`);
    return value;
}

function text(value: unknown, what: string): string {
    if (typeof value !== 'string' || value.length === 0) throw new ReturnReminderShapeError(`${what}: not a string`);
    return value;
}

function optionalText(value: unknown, what: string): string | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') throw new ReturnReminderShapeError(`${what}: not a string`);
    return value;
}

function bool(value: unknown, what: string): boolean {
    if (typeof value !== 'boolean') throw new ReturnReminderShapeError(`${what}: not a boolean`);
    return value;
}

function days(value: unknown, what: string): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 7 || value > 365) throw new ReturnReminderShapeError(`${what}: not a term`);
    return value;
}

const MODES: readonly ReturnReminderMode[] = ['business', 'days', 'off'];

function mode(value: unknown): ReturnReminderMode {
    if (typeof value !== 'string' || !(MODES as readonly string[]).includes(value)) throw new ReturnReminderShapeError('mode: unknown');
    return value as ReturnReminderMode;
}

/** update_return_reminder_settings → { enabled, defaultDays } (enabled_at stays on the server). */
export function mapReturnReminderSettings(value: unknown): ReturnReminderSettings {
    const row = record(value, 'settings');
    return { enabled: bool(row.enabled, 'settings.enabled'), defaultDays: days(row.default_days, 'settings.default_days') };
}

/** The businesses row of the dashboard read → settings. */
export function mapBusinessReturnReminderRow(value: unknown): ReturnReminderSettings {
    const row = record(value, 'business');
    return {
        enabled: bool(row.return_reminders_enabled, 'business.return_reminders_enabled'),
        defaultDays: days(row.return_reminders_default_days, 'business.return_reminders_default_days'),
    };
}

/** return_reminder_stats → { days, sent, booked } */
export function mapReturnReminderStats(value: unknown): ReturnReminderStats {
    const row = record(value, 'stats');
    const sent = int(row.sent, 'stats.sent');
    const booked = int(row.booked, 'stats.booked');
    if (booked > sent) throw new ReturnReminderShapeError('stats: booked > sent');
    return { days: int(row.days, 'stats.days'), sent, booked };
}

/** set_service_group_return_reminder → { returnReminder: { mode, days }, updated } */
export function mapServiceGroupReturnReminder(value: unknown): { returnReminder: ServiceReturnReminder; updated: number } {
    const row = record(value, 'group');
    const m = mode(row.mode);
    const d = days(row.days, 'group.days');
    if ((m === 'days') !== (d !== null)) throw new ReturnReminderShapeError('group: mode and days disagree');
    return { returnReminder: { mode: m, days: d }, updated: int(row.updated, 'group.updated') };
}

/** A services row (return_reminder_mode, return_after_days) → { mode, days }. */
export function mapServiceReturnReminder(row: { return_reminder_mode?: unknown; return_after_days?: unknown }): ServiceReturnReminder {
    const m = mode(row.return_reminder_mode);
    return { mode: m, days: m === 'days' ? days(row.return_after_days, 'service.return_after_days') : null };
}

/** return_reminders_account / set_return_reminders_account → { enabled } */
export function mapReturnRemindersAccount(value: unknown): ReturnRemindersAccount {
    return { enabled: bool(record(value, 'account').enabled, 'account.enabled') };
}

/** opt_out_return_reminders_by_token → { state } */
export function mapReturnReminderOptOut(value: unknown): { state: 'opted_out' | 'invalid' } {
    const state = record(value, 'optOut').state;
    if (state !== 'opted_out' && state !== 'invalid') throw new ReturnReminderShapeError('optOut: unknown state');
    return { state };
}

const OPTED_OUT: readonly ReturnReminderOptedOut[] = ['none', 'business', 'all'];

/** The open page of return_reminder_by_token, before the «Записаться» rule is applied. */
export type ReturnReminderPage = {
    visit: RebookVisit;
    staffName: string;
    branchName: string;
    service: { nameRu: string; nameKy: string | null; nameEn: string | null } | null;
    lastVisitAt: string;
    timeZone: string;
    elapsedDays: number;
    optedOut: ReturnReminderOptedOut;
};

/** return_reminder_by_token → null (invalid link) or the page data. */
export function mapReturnReminderPage(value: unknown): ReturnReminderPage | null {
    const row = record(value, 'page');
    if (row.state === 'invalid') return null;
    if (row.state !== 'open') throw new ReturnReminderShapeError('page: unknown state');
    const optedOut = row.opted_out;
    if (typeof optedOut !== 'string' || !(OPTED_OUT as readonly string[]).includes(optedOut)) throw new ReturnReminderShapeError('page: opted_out');
    const serviceIds = row.service_ids;
    if (!Array.isArray(serviceIds) || serviceIds.some((id) => typeof id !== 'string')) throw new ReturnReminderShapeError('page: service_ids');
    const elapsed = row.elapsed_days;
    if (typeof elapsed !== 'number' || !Number.isInteger(elapsed)) throw new ReturnReminderShapeError('page: elapsed_days');
    const driving = row.driving_service === null || row.driving_service === undefined ? null : record(row.driving_service, 'page.driving_service');
    const startAt = text(row.start_at, 'page.start_at');
    const timeZone = text(row.business_tz, 'page.business_tz');
    const branchId = text(row.branch_id, 'page.branch_id');
    const staffId = text(row.staff_id, 'page.staff_id');
    const branchName = optionalText(row.branch_name, 'page.branch_name') ?? '';
    const staffName = optionalText(row.staff_name, 'page.staff_name') ?? '';
    return {
        visit: {
            bookingId: text(row.booking_id, 'page.booking_id'),
            startAt,
            business: { id: text(row.biz_id, 'page.biz_id'), slug: text(row.business_slug, 'page.business_slug'), name: text(row.business_name, 'page.business_name'), tz: timeZone },
            branch: { id: branchId, name: branchName },
            staff: { id: staffId, full_name: staffName },
            serviceIds: serviceIds as string[],
            services: [],
        },
        staffName,
        branchName,
        service: driving
            ? { nameRu: text(driving.name_ru, 'page.driving_service.name_ru'), nameKy: optionalText(driving.name_ky, 'name_ky'), nameEn: optionalText(driving.name_en, 'name_en') }
            : null,
        lastVisitAt: startAt,
        timeZone,
        elapsedDays: Math.max(0, elapsed),
        optedOut: optedOut as ReturnReminderOptedOut,
    };
}

/**
 * The `return_reminder` field of GET /api/dashboard/services/[id] (return reminders CONTRACT §3B): present only
 * when the flag is on and the columns could be read; any problem leaves the field out (old schema safe).
 */
export function serviceReturnReminderField(row: Record<string, unknown> | null | undefined): { return_reminder: { mode: string; days: number | null } } | Record<string, never> {
    if (!returnRemindersEnabled() || !row || !('return_reminder_mode' in row)) return {};
    try {
        return { return_reminder: mapServiceReturnReminder(row) };
    } catch {
        return {};
    }
}
