/**
 * Return reminders («Пора вернуться»; owner-facing «Напоминания о повторном визите»): a message to a
 * client when the term since their last completed visit has passed (return reminders CONTRACT §3B, §4B).
 * The HTTP shapes shared by the website, the app and tests. Pure types, constants and guards; no runtime
 * dependencies. The server maps the snake_case RPC results to these camelCase shapes
 * (apps/web/src/lib/returnReminders/returnRemindersMappers.ts).
 *
 * Every route is behind RETURN_REMINDERS_ENABLED: off → 503 `service_unavailable` before auth, and the
 * UIs hide the feature (`isReturnRemindersUnavailable`).
 */

export const RETURN_REMINDER_MODES = ['business', 'days', 'off'] as const;
/** Per service group: `business` = the business default term, `days` = its own term, `off` = never. */
export type ReturnReminderMode = (typeof RETURN_REMINDER_MODES)[number];

/** Bounds of a term (service `days` and the business default), inclusive. */
export const RETURN_REMINDER_DAYS_MIN = 7;
export const RETURN_REMINDER_DAYS_MAX = 365;

export function isReturnReminderDays(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value)
        && value >= RETURN_REMINDER_DAYS_MIN && value <= RETURN_REMINDER_DAYS_MAX;
}

/** The raw link token (32 random bytes, base64url, no padding); only its SHA-256 is stored. */
export const RETURN_REMINDER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isReturnReminderToken(value: unknown): value is string {
    return typeof value === 'string' && RETURN_REMINDER_TOKEN_PATTERN.test(value);
}

export const RETURN_REMINDER_ERROR_CODES = [
    'validation', 'unauthorized', 'forbidden', 'not_found', 'return_reminder_busy', 'service_unavailable', 'internal',
] as const;
export type ReturnReminderErrorCode = (typeof RETURN_REMINDER_ERROR_CODES)[number];

export function isReturnReminderErrorCode(value: unknown): value is ReturnReminderErrorCode {
    return typeof value === 'string' && (RETURN_REMINDER_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * The server does not offer return reminders (supplies I7 rule): 503 other than `return_reminder_busy`
 * (the flag is off) or 404 other than `not_found` (an older server without the route) → hide the
 * owner settings, the service field and the profile switch.
 */
export function isReturnRemindersUnavailable(status: number | null | undefined, code: string | null | undefined): boolean {
    if (status === 503) return code !== 'return_reminder_busy';
    if (status === 404) return code !== 'not_found';
    return false;
}

/** A service group's setting: `days` is set only for mode `days` (7..365), else null. */
export type ServiceReturnReminder = { mode: ReturnReminderMode; days: number | null };

/** PUT /api/dashboard/services/[id]/return-reminder body; `days` is required for mode `days` only. */
export type ServiceReturnReminderBody = { mode: ReturnReminderMode; days?: number };

/** PUT /api/dashboard/services/[id]/return-reminder → the whole service group (all branch copies). */
export type ServiceReturnReminderResponse = { returnReminder: ServiceReturnReminder; updated: number };

/** `defaultDays` null = «Только по срокам услуг» (services in mode `business` get no reminder). */
export type ReturnReminderSettings = { enabled: boolean; defaultDays: number | null };

/** PUT /api/dashboard/return-reminders body; omitted fields stay as they are. */
export type ReturnReminderSettingsBody = { enabled?: boolean; defaultDays?: number | null };

/** PUT /api/dashboard/return-reminders → `{ settings }`. */
export type ReturnReminderSettingsResponse = { settings: ReturnReminderSettings };

/**
 * Last `days` (30) days: `sent` reminders, and how many of those clients created a booking (not
 * cancelled) in the same business within 7 days after it.
 */
export type ReturnReminderStats = { days: number; sent: number; booked: number };

/** GET /api/dashboard/return-reminders. */
export type ReturnReminderDashboardResponse = { settings: ReturnReminderSettings; stats: ReturnReminderStats };

/** GET / PUT /api/me/return-reminders — the profile switch «Напоминать о повторном визите». */
export type ReturnRemindersAccount = { enabled: boolean };

export const RETURN_REMINDER_OPT_OUT_SCOPES = ['business', 'all'] as const;
/** «Не напоминать от этого салона» / «Не напоминать ни от каких салонов». */
export type ReturnReminderOptOutScope = (typeof RETURN_REMINDER_OPT_OUT_SCOPES)[number];

/** What the anchor's client has already opted out of. */
export type ReturnReminderOptedOut = 'none' | ReturnReminderOptOutScope;

/**
 * The «Записаться» button, the «Записаться снова» rule (docs/REBOOK.md): `slots` = the time step with
 * the same master; `choose_staff` = the master step («Любой мастер» is one option); `business_page` =
 * the salon page.
 */
export type ReturnReminderRebookAction = 'slots' | 'choose_staff' | 'business_page';

export type ReturnReminderRebook = {
    action: ReturnReminderRebookAction;
    preset: { branchId: string | null; staffId: string | null; serviceIds: string[] };
    /** Path on the website: the booking form with the preset, or the business page. */
    webPath: string;
};

export type ReturnReminderServiceName = { nameRu: string; nameKy: string | null; nameEn: string | null };

export type ReturnReminderOpenView = {
    state: 'open';
    businessName: string;
    businessSlug: string;
    branchName: string;
    /** The anchor visit's master (full_name, nominative). */
    staffName: string;
    /** The service that set the term, in three languages; null when it cannot be named. */
    service: ReturnReminderServiceName | null;
    /** ISO instant of the anchor visit; show the date in `timeZone`. */
    lastVisitAt: string;
    timeZone: string;
    elapsedDays: number;
    optedOut: ReturnReminderOptedOut;
    /** null = the salon takes no online bookings: no «Записаться» button. */
    rebook: ReturnReminderRebook | null;
};

/** POST /api/return-reminders/view → the landing page (site `/rr/<token>`, app `ReturnReminder`). Read-only. */
export type ReturnReminderView = { state: 'invalid' } | ReturnReminderOpenView;

/** POST /api/return-reminders/view body (the token travels only in the body, never in a query). */
export type ReturnReminderViewBody = { token: string };

/** POST /api/return-reminders/opt-out body. */
export type ReturnReminderOptOutBody = { token: string; scope: ReturnReminderOptOutScope };

/** POST /api/return-reminders/opt-out. */
export type ReturnReminderOptOutResponse = { state: 'opted_out' | 'invalid' };

export const RETURN_REMINDER_PUSH_TYPE = 'return_reminder';

/**
 * Expo push `data` of a return reminder. New builds open `kezek://rr/<token>`; old builds route an
 * unknown type with a UUID `bookingId` to the anchor booking (its «Записаться снова»).
 */
export type ReturnReminderPushData = {
    type: typeof RETURN_REMINDER_PUSH_TYPE;
    token: string;
    /** The cycle's anchor visit. */
    bookingId: string;
    bizId: string;
};

export function isReturnReminderPushData(value: unknown): value is ReturnReminderPushData {
    if (!value || typeof value !== 'object') return false;
    const data = value as Record<string, unknown>;
    return data.type === RETURN_REMINDER_PUSH_TYPE
        && isReturnReminderToken(data.token)
        && typeof data.bookingId === 'string' && data.bookingId.length > 0
        && typeof data.bizId === 'string' && data.bizId.length > 0;
}
