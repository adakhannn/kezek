import { readScheduleConflicts, type ScheduleConflicts } from '@shared-client/scheduleConflicts';
import { readTeamWeek, type TeamWeek } from '@shared-client/teamWeek';
import { readTimeOffRequestList, type TimeOffRequestList } from '@shared-client/timeOffRequests';

import { apiRequest } from '../../lib/api';
import { ensureCurrentBusiness } from '../manage/currentBusiness';
import type {
    AuditLogEntry,
    FoundUser,
    ManagedFinancePayload,
    PlannedWeek,
    ScheduleContextPayload,
    ScheduleSnapshot,
    StaffDetailPayload,
    StaffFinanceStatsPayload,
    StaffFinanceStatsPeriod,
    StaffListPayload,
    TimeOff,
    WeekPlan,
} from './types';

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

/** A 2xx answer without ok: true is a failure too; its message is the server's text. */
export class StaffCommandError extends Error {
    constructor(message: string, readonly details?: unknown) {
        super(message);
    }
}

function unwrap<T>(response: Envelope<T> | null | undefined, fallback: string): T {
    if (!response?.ok) throw new StaffCommandError(response?.message || response?.error || fallback, response);
    return response.data as T;
}

const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});

/**
 * Every call acts on the user's current business on the server (the website's choice): the business
 * opened in the app is made current first, so the app and the website manage the same business.
 */
async function request<T>(bizId: string, path: string, init: RequestInit = {}): Promise<Envelope<T>> {
    await ensureCurrentBusiness(bizId);
    return apiRequest<Envelope<T>>(path, init);
}

const id = (value: string) => encodeURIComponent(value);

export async function fetchStaffList(bizId: string): Promise<StaffListPayload> {
    return unwrap(await request<StaffListPayload>(bizId, '/api/dashboard/staff'), 'staff_list_failed');
}

export async function fetchStaffDetail(bizId: string, staffId: string): Promise<StaffDetailPayload> {
    return unwrap(await request<StaffDetailPayload>(bizId, `/api/dashboard/staff/${id(staffId)}`), 'staff_detail_failed');
}

export async function fetchScheduleContext(bizId: string, staffId: string): Promise<ScheduleContextPayload> {
    return unwrap(await request<ScheduleContextPayload>(bizId, `/api/dashboard/staff/${id(staffId)}/schedule-context`), 'schedule_context_failed');
}

/** The website's dismiss/restore buttons: POST without a body, `{ ok: true }` on success. */
export async function runStaffAction(bizId: string, staffId: string, action: 'dismiss' | 'restore'): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/${action}`, { method: 'POST' }), 'staff_action_failed');
}

/** What a new card got together with the name (the server's NewCardSetup). */
export type NewCardSetup = {
    /** How many services the card got; null when they could not be saved. */
    services_linked: number | null;
    schedule_initialized: boolean;
    schedule_error: 'branch_hours_missing' | 'failed' | null;
};

/** What a new card is asked to get: the branch, the services ticked and, with `branchHours`, the hours of the branch as the regular week. */
export type NewCardRequest = { branchId: string; serviceIds: string[]; branchHours: boolean };

const cardFields = ({ branchId, serviceIds, branchHours }: NewCardRequest) => ({
    branch_id: branchId, is_active: true, service_ids: serviceIds, ...(branchHours ? { schedule: 'branch' } : {}),
});

/** «Я тоже работаю мастером» (POST /api/staff/self): the owner's own card with every service and the hours of the branch; the owner role is kept. */
export async function createSelfStaffCard(bizId: string): Promise<{ staff_id: string; status: 'created' | 'reactivated' | 'already_active' } & NewCardSetup> {
    return unwrap(await request(bizId, '/api/staff/self', json({ set_up: true })), 'self_staff_failed');
}

/** «Добавить мастера по имени» (POST /api/staff/create): a card without a Kelchi account. */
export async function createStaffByName(bizId: string, input: { fullName: string; phone: string | null } & NewCardRequest): Promise<{ id: string } & NewCardSetup> {
    return unwrap(await request(bizId, '/api/staff/create', json({ full_name: input.fullName, phone: input.phone, ...cardFields(input) })), 'staff_create_failed');
}

/** A one-time link for the master of a card without an account; it is answered once, here. */
export async function createStaffLink(bizId: string, staffId: string): Promise<{ link: string; expires_at: string }> {
    return unwrap(await request(bizId, `/api/staff/${id(staffId)}/invitation/link`, { method: 'POST' }), 'invitation_link_failed');
}

export async function cancelStaffInvitation(bizId: string, staffId: string): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/invitation/cancel`, { method: 'POST' }), 'invitation_cancel_failed');
}

/** «Отключить аккаунт»: the card stays with its bookings and schedule and can be offered to another person. */
export async function detachStaffAccount(bizId: string, staffId: string): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/account/detach`, { method: 'POST' }), 'account_detach_failed');
}

export type StaffUpdateBody = {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    branch_id: string;
    is_active: boolean;
    percent_master: number;
    percent_salon: number;
    hourly_rate: number | null;
    /** Sent only while the live queue is on: not sent, it stays as it is. */
    walk_in_enabled?: boolean;
};

export async function updateStaff(bizId: string, body: StaffUpdateBody): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(body.id)}/update`, json(body)), 'staff_update_failed');
}

/**
 * The week moves with the master (20261231340000); the bookings it no longer covers stay in the old branch and come back
 * as {details, total}, read here into the list of a refusal. An older server answers without them: nothing is listed.
 */
export async function transferStaff(bizId: string, staffId: string, targetBranchId: string, expectedBranchId: string): Promise<ScheduleConflicts> {
    const answer = unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/transfer`, json({
        target_branch_id: targetBranchId,
        expected_branch_id: expectedBranchId,
    })), 'staff_transfer_failed');
    return readScheduleConflicts(answer);
}

export async function searchUsers(bizId: string, q: string): Promise<FoundUser[]> {
    await ensureCurrentBusiness(bizId);
    const response = await apiRequest<{ ok?: boolean; items?: FoundUser[]; error?: string; message?: string }>('/api/users/search', json({ q }));
    if (!response?.ok) throw new StaffCommandError(response?.message || response?.error || 'search_failed');
    return response.items ?? [];
}

/** `already_staff`: this person is on the team, nothing was created. */
export type CreateFromUserResult = { id: string; status: 'pending' | 'already_staff' } & NewCardSetup;

export async function createStaffFromUser(bizId: string, input: { userId: string } & NewCardRequest): Promise<CreateFromUserResult> {
    return unwrap(await request<CreateFromUserResult>(bizId, '/api/staff/create-from-user', json({ user_id: input.userId, ...cardFields(input) })), 'staff_create_failed');
}

/** «Связать с аккаунтом»: invites the account to an existing card without one (staff_id). */
export async function inviteToStaffCard(bizId: string, input: { userId: string; staffId: string }): Promise<CreateFromUserResult> {
    return unwrap(await request<CreateFromUserResult>(bizId, '/api/staff/create-from-user', json({
        user_id: input.userId,
        staff_id: input.staffId,
    })), 'staff_create_failed');
}

export async function fetchManagedFinance(bizId: string, staffId: string, date: string | null): Promise<ManagedFinancePayload> {
    const params = new URLSearchParams({ staffId });
    if (date) params.set('date', date);
    const data = unwrap(await request<ManagedFinancePayload>(bizId, `/api/staff/finance?${params.toString()}`), 'finance_load_failed');
    if (!data?.today) throw new StaffCommandError('finance_load_failed');
    return data;
}

export type ShiftVersion = { expectedShiftId: string; expectedRevision: number };
export type WireShiftItem = {
    id?: string;
    clientId?: string;
    clientName: string;
    serviceName: string;
    serviceAmount: number;
    consumablesAmount: number;
    bookingId: string | null;
    paymentMethod?: 'cash' | 'card' | 'transfer';
    tipAmount?: number;
};

/** The manager's shift commands, exactly as the website sends them (useFinanceMutations). */
export async function openManagedShift(bizId: string, staffId: string, date: string | null): Promise<void> {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    unwrap(await request<unknown>(bizId, `/api/dashboard/staff/${id(staffId)}/shift/open${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }), 'shift_open_failed');
}

export type SavedLedger = { shiftId: string; revision: number; items: WireShiftItem[] };

export async function saveManagedShiftItems(bizId: string, staffId: string, shiftDate: string | null, items: WireShiftItem[], version: ShiftVersion): Promise<SavedLedger> {
    return unwrap(await request<SavedLedger>(bizId, '/api/staff/shift/items', json({
        items, staffId, shiftDate, expectedShiftId: version.expectedShiftId, expectedRevision: version.expectedRevision,
    })), 'shift_save_failed');
}

export async function closeManagedShift(bizId: string, staffId: string, date: string | null, items: WireShiftItem[], totalAmount: number, version: ShiftVersion): Promise<void> {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    unwrap(await request<unknown>(bizId, `/api/dashboard/staff/${id(staffId)}/shift/close${query}`, json({
        items, totalAmount, expectedShiftId: version.expectedShiftId, expectedRevision: version.expectedRevision,
    })), 'shift_close_failed');
}

export async function fetchFinanceStats(bizId: string, staffId: string, period: StaffFinanceStatsPeriod, dateParam: string | null): Promise<StaffFinanceStatsPayload> {
    const params = new URLSearchParams({ period });
    if (dateParam) params.set('date', dateParam);
    const response = await request<{ stats?: StaffFinanceStatsPayload }>(bizId, `/api/dashboard/staff/${id(staffId)}/finance/stats?${params.toString()}`);
    const legacy = response as Envelope<{ stats?: StaffFinanceStatsPayload }> & { stats?: StaffFinanceStatsPayload };
    if (!legacy?.ok) throw new StaffCommandError(legacy?.message || legacy?.error || 'finance_stats_failed');
    const stats = legacy.data?.stats ?? legacy.stats;
    if (!stats) throw new StaffCommandError('finance_stats_incomplete');
    return stats;
}

export async function updateShiftHours(bizId: string, shiftId: string, hoursWorked: number, expectedRevision: number): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/dashboard/staff-shifts/${id(shiftId)}/update-hours`, json({
        hours_worked: hoursWorked,
        expectedRevision,
    })), 'shift_hours_failed');
}

export async function fetchFinanceAuditLog(bizId: string, staffId: string): Promise<AuditLogEntry[]> {
    const data = unwrap(await request<{ entries?: AuditLogEntry[] }>(bizId, `/api/dashboard/staff/${id(staffId)}/finance/audit-log`), 'audit_log_failed');
    return data?.entries ?? [];
}

/** «График» of the team (GET /api/dashboard/schedule/week): the week of `from` (its Monday), or this week. */
export async function fetchTeamWeek(bizId: string, from: string | null): Promise<TeamWeek> {
    const query = from ? `?from=${encodeURIComponent(from)}` : '';
    const week = readTeamWeek(unwrap(await request<unknown>(bizId, `/api/dashboard/schedule/week${query}`), 'team_week_failed'));
    if (!week) throw new StaffCommandError('team_week_failed');
    return week;
}

export async function fetchScheduleSnapshot(bizId: string, staffId: string, from: string | null): Promise<ScheduleSnapshot> {
    const query = from ? `?from=${encodeURIComponent(from)}` : '';
    return unwrap(await request<ScheduleSnapshot>(bizId, `/api/staff/${id(staffId)}/schedule${query}`), 'schedule_load_failed');
}

/**
 * `planned` comes with a week, `time_off_kind` with a closed day; an older server sends neither.
 * `cycleLength`/`cycleStart`: the schedule in force is a shift cycle, days '1'..cycleLength from cycleStart.
 */
export type ScheduleDraft = {
    revision: number;
    days: WeekPlan;
    branchId?: string | null;
    source?: string;
    planned?: PlannedWeek[];
    time_off_kind?: 'absence' | 'day_off';
    cycleLength?: number | null;
    cycleStart?: string | null;
};

export async function fetchScheduleDraft(bizId: string, staffId: string, kind: 'week' | 'day', date: string): Promise<ScheduleDraft> {
    // cycles=1: this version reads shift cycles; without it the server refuses a cycle (an older app would take its days for weekdays).
    const params = new URLSearchParams({ draftKind: kind, draftDate: date, ...(kind === 'week' ? { cycles: '1' } : {}) });
    return unwrap(await request<ScheduleDraft>(bizId, `/api/staff/${id(staffId)}/schedule?${params.toString()}`), 'schedule_draft_failed');
}

export async function publishSchedule(bizId: string, staffId: string, body: { kind: 'week' | 'day'; from: string; branchId: string; expectedRevision: number; days: WeekPlan; cycleLength?: number }): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/schedule`, json(body)), 'schedule_publish_failed');
}

export async function resetScheduleDay(bizId: string, staffId: string, from: string, expectedRevision: number): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/schedule`, json({ action: 'reset-day', from, expectedRevision })), 'schedule_reset_failed');
}

export type BranchHoursWire = { day_of_week: number; intervals?: { start: string; end: string }[] | null; breaks?: { start: string; end: string }[] | null };

export async function fetchBranchSchedule(bizId: string, branchId: string): Promise<BranchHoursWire[]> {
    const response = await request<{ schedule?: BranchHoursWire[] }>(bizId, `/api/branches/${id(branchId)}/schedule`);
    const legacy = response as Envelope<{ schedule?: BranchHoursWire[] }> & { schedule?: BranchHoursWire[] };
    if (!legacy?.ok) throw new StaffCommandError(legacy?.message || legacy?.error || 'branch_hours_failed');
    return legacy.data?.schedule ?? legacy.schedule ?? [];
}

export async function fetchTimeOff(bizId: string, staffId: string): Promise<{ today: string; items: TimeOff[] }> {
    return unwrap(await request<{ today: string; items: TimeOff[] }>(bizId, `/api/staff/${id(staffId)}/time-off`), 'time_off_failed');
}

export type TimeOffInput = { from: string; to: string; reason: string };

/** Returns how many bookings the absence left to decide («Закрыть и решить позже», `closeWithBookings`). */
export async function createTimeOff(bizId: string, staffId: string, input: TimeOffInput & { confirmOverRule?: true; closeWithBookings?: true }): Promise<number> {
    const saved = unwrap(await request<{ openBookings?: number } | null>(bizId, `/api/staff/${id(staffId)}/time-off`, json(input)), 'time_off_save_failed');
    return saved?.openBookings ?? 0;
}

/** «Выйти раньше»: an absence that has started ends yesterday, the master works from today (the site's TimeOffEditor). */
export async function endTimeOffEarly(bizId: string, staffId: string, timeOffId: string): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/time-off`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: timeOffId, endEarly: true }),
    }), 'time_off_save_failed');
}

export async function cancelTimeOff(bizId: string, staffId: string, timeOffId: string): Promise<void> {
    unwrap(await request<unknown>(bizId, `/api/staff/${id(staffId)}/time-off`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: timeOffId }),
    }), 'time_off_save_failed');
}

/** «Просьбы о выходном» of the business (schedule step 9); null while the server has no such feature (503) or answers otherwise. */
export async function fetchTimeOffRequests(bizId: string): Promise<TimeOffRequestList | null> {
    try {
        // An answer this build cannot read (an older or newer server) hides the block rather than showing an error.
        return readTimeOffRequestList(unwrap(await request<unknown>(bizId, '/api/dashboard/schedule/time-off-requests'), 'time_off_requests_failed'));
    } catch (error) {
        if ((error as { status?: unknown } | null)?.status === 503) return null;
        throw error;
    }
}

/** Approve or decline a request; returns the bookings an approval left to decide («Закрыть и решить позже»). */
export async function decideTimeOffRequest(bizId: string, requestId: string, body: {
    decision: 'approve' | 'decline'; note?: string; closeWithBookings?: true; confirmOverRule?: true;
}): Promise<number> {
    const saved = unwrap(await request<{ openBookings?: number } | null>(bizId, `/api/dashboard/schedule/time-off-requests/${id(requestId)}`, json(body)), 'time_off_request_failed');
    return saved?.openBookings ?? 0;
}
