/**
 * The manager's view of staff (the website's /dashboard/staff/*): the JSON the web API returns.
 * Shapes follow apps/web/src/lib/dashboardStaffReadService.ts and the finance/schedule services.
 */

import type { StaffQrLink } from '../../components/StaffQr';
import type { PreliminaryFigures } from '../../components/PreliminaryStatsBlock';
import type { ShiftPaymentMethod } from '../../lib/shiftLine';
import type { PlanLimits } from '../manage/billing/billingData';

export type StaffRow = {
    id: string;
    full_name: string;
    is_active: boolean | null;
    branch_id: string;
    /** The master's photo; an older server does not send it (initials are shown). */
    avatar_url?: string | null;
    /** Sent by newer servers; shown only to tell apart masters with the same name. */
    email?: string | null;
    phone?: string | null;
    /** False: a card without a Kelchi account (added by name); an older server does not send it. */
    has_account?: boolean;
    /** Does a service on sale, has working hours: without either no client can be booked. Null: could not be read; an older server sends neither. */
    has_services?: boolean | null;
    has_schedule?: boolean | null;
    branches: { name: string } | null;
};

/** null: not the owner (the card is hidden); pending null: the count could not be read. */
export type StaffApplicationSummary = { pending: number | null } | null;

export type StaffListPayload = {
    rows: StaffRow[];
    pendingInvitationStaffIds: string[];
    staffApplications: StaffApplicationSummary;
    business: { name: string | null; city: string | null };
    /** The plan's limits (tariffs); null when unread, absent on an older server. */
    planLimits?: PlanLimits | null;
};

export type Branch = { id: string; name: string; is_active: boolean };

export type StaffCard = {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    branch_id: string;
    is_active: boolean;
    percent_master: number | null;
    percent_salon: number | null;
    hourly_rate: number | null;
    /** The photo, when the server sends it; Avatar falls back to initials. */
    avatar_url?: string | null;
};

/** How the master of a card gets into Kelchi; `link` is a one-time link nobody has used yet. */
export type StaffAccessState = {
    has_account: boolean;
    own: boolean;
    /** Whose account it is, with a masked address; an older server does not say. */
    account?: { name: string | null; contact: string | null; administrator: boolean } | null;
    invited: boolean;
    link: { expires_at: string } | null;
};

export type StaffReview = {
    id: string;
    rating: number;
    comment: string | null;
    created_at: string;
    booking_id: string;
    service_name: string | null;
    start_at: string;
    end_at: string;
    client_name: string | null;
    client_phone: string | null;
};

export type RatingWeights = {
    reviews: number;
    productivity: number;
    loyalty: number;
    discipline: number;
    windowDays: number;
};

export type StaffDetailPayload = {
    staff: StaffCard;
    branches: Branch[];
    reviews: StaffReview[];
    ratingScore: number | null;
    ratingWeights: RatingWeights | null;
    /** Audit P2: «Индекс работы» (block and badge) shows only when true; missing on an older server = hidden. */
    workIndexOpen?: boolean;
    /** False: no working hours, clients cannot book. Null: could not be read; missing on an older server. */
    hasSchedule?: boolean | null;
    /** Missing on an older server: the card says nothing about the way into Kelchi. */
    access?: StaffAccessState;
    /** «Принимает живую очередь»; null or missing: the queue is off in the business, or the server is older. */
    walkIn?: { accepts: boolean } | null;
    /** «Показать QR»; null or missing: nobody can book this master yet, or the server is older. */
    qr?: StaffQrLink | null;
};

export type FoundUser = { id: string; email: string | null; phone: string | null; full_name: string };

export type StaffService = {
    id: string;
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    branch_id: string;
    active: boolean;
};

export type TimeRange = { start: string; end: string };

export type ScheduleContextPayload = {
    staff: { id: string; full_name: string; branch_id: string };
    branches: { id: string; name: string }[];
    business: { name: string | null; city: string | null };
};

export type StaffFinanceStatsPeriod = 'day' | 'month' | 'year';

export type StaffFinanceStatsShiftItem = {
    id: string;
    client_name: string;
    service_name: string;
    service_amount: number;
    consumables_amount: number;
    note: string | null;
    booking_id: string | null;
    created_at: string | null;
    discount_amount?: number | null;
    tip_amount?: number | null;
    payment_method?: string | null;
};

export type StaffFinanceStatsShift = {
    ledger_revision: number;
    timezone: string;
    day_hours: number;
    id: string;
    shift_date: string;
    status: 'open' | 'closed';
    opened_at: string | null;
    closed_at: string | null;
    total_amount: number;
    consumables_amount: number;
    master_share: number;
    salon_share: number;
    base_master_share?: number;
    base_salon_share?: number;
    late_minutes: number;
    hours_worked: number | null;
    hourly_rate: number | null;
    guaranteed_amount: number;
    topup_amount?: number;
    /** Wave 2a (absent in older payloads): tips (apart from master_share), discounts, the cron's mark. */
    tips_amount?: number;
    discount_amount?: number;
    auto_closed?: boolean;
    items: StaffFinanceStatsShiftItem[];
};

export type StaffFinanceStatsPayload = {
    period: StaffFinanceStatsPeriod;
    dateFrom: string;
    dateTo: string;
    staffName: string | null;
    shiftsCount: number;
    openShiftsCount: number;
    closedShiftsCount: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    totalClients: number;
    totalBaseMasterShare: number;
    totalBaseSalonShare: number;
    totalGuaranteedAmount: number;
    totalTopupAmount?: number;
    /** Wave 2a (absent from an older server): totals count closed shifts only; open ones come apart. */
    totalTips?: number;
    preliminary?: PreliminaryFigures | null;
    hasGuaranteedPayment: boolean;
    shifts: StaffFinanceStatsShift[];
};

export type AuditFieldChange = { field: string; old_value: number | null; new_value: number | null };
export type AuditLogEntry = {
    id: string;
    changed_at: string;
    changed_by_user_id: string | null;
    changed_by_name: string | null;
    field_changes: AuditFieldChange[];
    message: string | null;
};

/** A shift of GET /api/staff/finance?staffId= (the manager's shift workspace). */
export type ManagedShift = {
    id: string;
    ledger_revision: number;
    shift_date: string;
    opened_at: string | null;
    closed_at: string | null;
    status: 'open' | 'closed';
    total_amount: number;
    consumables_amount: number;
    master_share: number;
    salon_share: number;
    percent_master: number;
    percent_salon: number;
    hours_worked?: number | null;
    hourly_rate?: number | null;
    guaranteed_amount?: number;
    topup_amount?: number;
    late_minutes?: number;
    /** Wave 2a (absent in older payloads). */
    tips_amount?: number | null;
    discount_amount?: number | null;
    auto_closed?: boolean | null;
};

export type ManagedShiftItem = {
    id?: string;
    clientId?: string;
    clientName: string;
    serviceName: string;
    serviceAmount: number;
    consumablesAmount: number;
    bookingId?: string | null;
    createdAt?: string | null;
    /** Wave 2a: how the client paid, the tip (100% to the master), the promotion discount (read-only). */
    paymentMethod?: ShiftPaymentMethod;
    tipAmount?: number;
    discountAmount?: number;
    /** Read-only: the prepaid part, and the gift certificate with the part it pays. */
    packageAmount?: number;
    certificateId?: string | null;
    certificateAmount?: number;
};

export type FinanceServiceName = { name_ru: string; name_ky?: string | null; name_en?: string | null };

export type FinanceBooking = {
    id: string;
    client_name: string | null;
    client_phone: string | null;
    start_at: string;
    services: FinanceServiceName | FinanceServiceName[] | null;
};

export type ManagedFinancePayload = {
    calendar?: { date: string; timezone: string } | null;
    today: {
        exists: boolean;
        status: 'open' | 'closed' | 'none';
        shift: ManagedShift | null;
        items: ManagedShiftItem[];
    };
    bookings?: FinanceBooking[];
    services?: (FinanceServiceName | string)[];
    staffPercentMaster: number;
    staffPercentSalon: number;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    isDayOff: boolean;
    /** The day is free because the branch is closed (newer servers). */
    branchClosed?: boolean;
};

/** The published schedule: weeks (or shift cycles), single days and absences. */
export type ScheduleDayPlan = { intervals: TimeRange[]; breaks: TimeRange[] };
export type WeekPlan = Record<string, ScheduleDayPlan>;
export type EffectiveDay = ScheduleDayPlan & {
    date: string;
    branch_id: string | null;
    tz: string;
    source: 'week' | 'day' | 'absence' | 'unconfigured';
    /** Only with source 'absence': a day off, or a vacation and the like. An older server does not send it. */
    time_off_kind?: 'absence' | 'day_off';
    /** The branch is closed for this day: no hours, whatever the schedule under it says. An older server does not send it. */
    branch_closed?: boolean;
    branch_closed_until?: string;
    branch_closed_note?: string | null;
};
/** A regular week saved for a later date; it replaces the current one from `from` on. */
/** `cycleLength`: a shift cycle, days '1'..cycleLength counted from `from`. */
export type PlannedWeek = { from: string; branchId: string; days: WeekPlan; cycleLength?: number | null };
export type ScheduleSnapshot = { revision: number; timezone: string; today: string; days: EffectiveDay[] };
export type TimeOff = {
    id: string;
    date_from: string;
    date_to: string;
    reason: string | null;
    created_at: string | null;
    cancelled_at: string | null;
    /** 'day_off': a day the master picked; an older server does not send it. */
    kind?: 'absence' | 'day_off';
    /** The rest of an absence that «Выйти раньше» ended yesterday (its cancelled original is not listed). */
    ended_early?: boolean;
};
