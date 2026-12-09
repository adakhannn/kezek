import {
    isReturnReminderDays,
    isReturnReminderToken,
    isReturnRemindersUnavailable,
    type ReturnReminderDashboardResponse,
    type ReturnReminderMode,
    type ReturnReminderOpenView,
    type ReturnReminderOptOutScope,
    type ReturnReminderServiceName,
    type ReturnReminderSettings,
    type ReturnReminderSettingsBody,
    type ReturnReminderView,
    type ServiceReturnReminder,
} from '@shared-client/returnReminders';

import { translatePlural, type Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { suppliesFailure } from '../../lib/supplies';
import type { RebookTarget } from '../rebook/rebookApi';
import { ensureCurrentBusiness } from '../manage/currentBusiness';

/**
 * «Напоминания о повторном визите» (return reminders CONTRACT §3B, docs/api/CLIENT_AND_AUTH_FLOWS.md and
 * BUSINESS_WORKFLOWS.md): the anonymous token routes of the reminder page, the client's profile switch and
 * the owner's settings and service field. Every answer is the `{ ok, data }` envelope. RETURN_REMINDERS_ENABLED
 * off → 503 `service_unavailable` before auth: the UIs hide the switch, the settings and the field.
 */

type Envelope<T> = { ok?: boolean; data?: T };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function unwrap<T>(response: Envelope<T> | null | undefined, valid: (data: unknown) => boolean): T {
    if (!response?.ok || !valid(response.data)) throw new Error('Unexpected return reminders response');
    return response.data as T;
}

const json = (method: 'POST' | 'PUT', body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});

export const returnReminderKeys = {
    view: (token: string) => ['return-reminder', token] as const,
    account: (userId: string | null) => ['return-reminders', 'account', userId] as const,
    dashboard: (bizId: string) => ['manage', bizId, 'return-reminders'] as const,
};

/** The server does not offer return reminders: hide the entry (503 except busy, 404 of an older server). */
export function returnRemindersUnavailable(error: unknown): boolean {
    const failure = suppliesFailure(error);
    return isReturnRemindersUnavailable(failure.status, failure.code);
}

/** Retry a read only when it may succeed: never for a hidden feature or a refusal. */
export function retryReturnRemindersRead(failureCount: number, error: unknown): boolean {
    if (returnRemindersUnavailable(error)) return false;
    const { status } = suppliesFailure(error);
    if (status !== null && status >= 400 && status < 500) return false;
    return failureCount < 2;
}

function isOpenView(data: Record<string, unknown>): boolean {
    return typeof data.businessName === 'string' && typeof data.businessSlug === 'string'
        && typeof data.staffName === 'string' && typeof data.lastVisitAt === 'string'
        && typeof data.elapsedDays === 'number';
}

const isSettings = (value: unknown): value is ReturnReminderSettings => isRecord(value) && typeof value.enabled === 'boolean'
    && (value.defaultDays === null || typeof value.defaultDays === 'number');

export const returnReminderApi = {
    /** The reminder page; a malformed token is never sent. Anything but a known `open` is `invalid`. */
    view: async (token: string): Promise<ReturnReminderView> => {
        if (!isReturnReminderToken(token)) return { state: 'invalid' };
        const data = unwrap<Record<string, unknown>>(
            await apiRequest<Envelope<Record<string, unknown>>>('/api/return-reminders/view', json('POST', { token })),
            (value) => isRecord(value) && typeof value.state === 'string',
        );
        return data.state === 'open' && isOpenView(data) ? (data as unknown as ReturnReminderOpenView) : { state: 'invalid' };
    },
    optOut: async (token: string, scope: ReturnReminderOptOutScope): Promise<'opted_out' | 'invalid'> => {
        const data = unwrap<{ state?: unknown }>(
            await apiRequest<Envelope<{ state?: unknown }>>('/api/return-reminders/opt-out', json('POST', { token, scope })),
            isRecord,
        );
        return data.state === 'opted_out' ? 'opted_out' : 'invalid';
    },
    account: async (): Promise<boolean> => {
        const data = unwrap<{ enabled: boolean }>(
            await apiRequest<Envelope<{ enabled: boolean }>>('/api/me/return-reminders'),
            (value) => isRecord(value) && typeof value.enabled === 'boolean',
        );
        return data.enabled;
    },
    setAccount: async (enabled: boolean): Promise<boolean> => {
        const data = unwrap<{ enabled: boolean }>(
            await apiRequest<Envelope<{ enabled: boolean }>>('/api/me/return-reminders', json('PUT', { enabled })),
            (value) => isRecord(value) && typeof value.enabled === 'boolean',
        );
        return data.enabled;
    },
    dashboard: async (bizId: string): Promise<ReturnReminderDashboardResponse> => {
        await ensureCurrentBusiness(bizId);
        return unwrap<ReturnReminderDashboardResponse>(
            await apiRequest<Envelope<ReturnReminderDashboardResponse>>('/api/dashboard/return-reminders'),
            (value) => isRecord(value) && isSettings(value.settings) && isRecord(value.stats),
        );
    },
    saveSettings: async (bizId: string, body: ReturnReminderSettingsBody): Promise<ReturnReminderSettings> => {
        await ensureCurrentBusiness(bizId);
        const data = unwrap<{ settings: ReturnReminderSettings }>(
            await apiRequest<Envelope<{ settings: ReturnReminderSettings }>>('/api/dashboard/return-reminders', json('PUT', body)),
            (value) => isRecord(value) && isSettings(value.settings),
        );
        return data.settings;
    },
    /** The whole service group (every branch copy). */
    saveService: async (bizId: string, serviceId: string, value: ServiceReturnReminder): Promise<ServiceReturnReminder> => {
        await ensureCurrentBusiness(bizId);
        const body = value.mode === 'days' ? { mode: value.mode, days: value.days } : { mode: value.mode };
        const data = unwrap<{ returnReminder: ServiceReturnReminder }>(
            await apiRequest<Envelope<{ returnReminder: ServiceReturnReminder }>>(
                `/api/dashboard/services/${encodeURIComponent(serviceId)}/return-reminder`,
                json('PUT', body),
            ),
            (response) => isRecord(response) && isRecord(response.returnReminder),
        );
        return data.returnReminder;
    },
};

/** `service.return_reminder` of GET /api/dashboard/services/[id]; null when absent (flag off, older server) or malformed. */
export function serviceReturnReminderFrom(value: unknown): ServiceReturnReminder | null {
    if (!isRecord(value)) return null;
    const mode = value.mode as ReturnReminderMode;
    if (mode === 'days') return isReturnReminderDays(value.days) ? { mode, days: value.days } : null;
    if (mode === 'business' || mode === 'off') return { mode, days: null };
    return null;
}

/** A days field («30») as a term, or null when it is not a whole number of 7..365. */
export function parseReturnDays(text: string): number | null {
    const trimmed = text.trim();
    if (!/^\d{1,3}$/.test(trimmed)) return null;
    const days = Number(trimmed);
    return isReturnReminderDays(days) ? days : null;
}

/**
 * The time since the visit, said like a person would (CONTRACT §3B `formatReturnPeriod`): under 14 days in
 * days; whole weeks up to 9 weeks in weeks; from 60 days in months; otherwise in rounded weeks.
 */
export function returnPeriodText(t: Translate, days: number): string {
    const value = Math.max(0, Math.round(days));
    if (value < 14) return translatePlural(t, 'returnReminders.period.days', value);
    if (value % 7 === 0 && value <= 63) return translatePlural(t, 'returnReminders.period.weeks', value / 7);
    if (value >= 60) return translatePlural(t, 'returnReminders.period.months', Math.round(value / 30));
    return translatePlural(t, 'returnReminders.period.weeks', Math.round(value / 7));
}

/** The service that set the term in the app language, Russian as the fallback. */
export function returnServiceName(service: ReturnReminderServiceName | null, locale: 'ru' | 'ky' | 'en'): string | null {
    if (!service) return null;
    if (locale === 'ky' && service.nameKy) return service.nameKy;
    if (locale === 'en' && service.nameEn) return service.nameEn;
    return service.nameRu || null;
}

/** «Записаться» of the page as a «Записаться снова» target (openRebook); null = no button. */
export function returnRebookTarget(view: ReturnReminderOpenView): RebookTarget | null {
    if (!view.rebook) return null;
    return {
        action: view.rebook.action,
        preset: {
            branch_id: view.rebook.preset.branchId,
            staff_id: view.rebook.preset.staffId,
            service_ids: view.rebook.preset.serviceIds,
        },
        business: { slug: view.businessSlug, name: view.businessName },
    };
}
