import { formatInTimeZone } from 'date-fns-tz';

import { logError } from '@/lib/log';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { winningWeeks } from '@/lib/scheduling/model';
import type { DbTableClient } from '@/lib/supabaseTypes';
import { getBusinessTimezone } from '@/lib/time';

/**
 * The launch checklist of a business (salon onboarding, package 2): what a new owner still has to
 * do before a client can really book online. Computed once on the server; the website dashboard
 * home and GET /api/dashboard/overview (the app) show the same steps.
 */

export type LaunchStepKey =
    | 'branch'
    | 'services'
    | 'staff'
    | 'serviceStaff'
    | 'staffSchedule'
    | 'contacts'
    | 'notifications';

/** Steps 1–5: without them a client cannot book. Steps 6–7 are recommended. */
export const REQUIRED_LAUNCH_STEPS: readonly LaunchStepKey[] = ['branch', 'services', 'staff', 'serviceStaff', 'staffSchedule'];
export const LAUNCH_STEP_ORDER: readonly LaunchStepKey[] = [...REQUIRED_LAUNCH_STEPS, 'contacts', 'notifications'];

/** The screen that fixes a step: the website opens `href`, the app opens its own screen by `screen`. */
export type LaunchStepTarget =
    | { screen: 'branchNew' }
    | { screen: 'branchHours'; id: string; name: string | null }
    | { screen: 'serviceNew' }
    | { screen: 'service'; id: string; name: string | null }
    | { screen: 'staffNew' }
    | { screen: 'staffSchedule'; id: string; name: string | null }
    | { screen: 'settings' }
    | { screen: 'profile' };

export type LaunchStep = {
    key: LaunchStepKey;
    done: boolean;
    required: boolean;
    /** serviceStaff: active services nobody performs; staffSchedule: active staff without a schedule. */
    missing: number;
    href: string;
    target: LaunchStepTarget;
};

export type LaunchChecklist = {
    steps: LaunchStep[];
    /** Steps 1–5 are done: a client can really book. */
    ready: boolean;
    /** The first unfinished step: a required one first, then a recommended one; null when all are done. */
    next: LaunchStepKey | null;
    scheduleModel: 'explicit' | 'legacy';
};

type BusinessLike = { owner_id?: string | null; contact_phone?: string | null; tz?: string | null };

type Named = { id: string; name: string | null };

/** One service of several branches is a row per branch; the owner sees and counts it once, by name, as /dashboard/services lists it. */
const countByName = (rows: Named[]): number => new Set(rows.map((row) => row.name ?? row.id)).size;

const hrefOf = (target: LaunchStepTarget): string => {
    switch (target.screen) {
        case 'branchNew': return '/dashboard/branches/new';
        case 'branchHours': return `/dashboard/branches/${encodeURIComponent(target.id)}`;
        case 'serviceNew': return '/dashboard/services/new';
        case 'service': return `/dashboard/services/${encodeURIComponent(target.id)}`;
        case 'staffNew': return '/dashboard/staff/new';
        case 'staffSchedule': return `/dashboard/staff/${encodeURIComponent(target.id)}/schedule`;
        case 'settings': return '/dashboard/settings';
        case 'profile': return '/cabinet/profile';
    }
};

function step(key: LaunchStepKey, done: boolean, target: LaunchStepTarget, missing = 0): LaunchStep {
    return { key, done, required: REQUIRED_LAUNCH_STEPS.includes(key), missing, href: hrefOf(target), target };
}

/** The checklist from what was read; pure, so every rule is tested without a database. */
export function buildLaunchChecklist(input: {
    branches: (Named & { hasHours: boolean; contactPhone: string | null })[];
    services: Named[];
    staff: Named[];
    /** service id -> active staff ids performing it. */
    serviceStaff: Map<string, Set<string>>;
    /** Active staff ids with a schedule (explicit: a week with working hours; legacy: a current or future rule). */
    scheduledStaff: Set<string>;
    businessPhone: string | null;
    ownerReachable: boolean;
    scheduleModel: 'explicit' | 'legacy';
}): LaunchChecklist {
    const activeStaffIds = new Set(input.staff.map((s) => s.id));
    const branchWithoutHours = input.branches.find((b) => !b.hasHours);
    const servicesWithoutStaff = input.services.filter((service) => {
        const performers = input.serviceStaff.get(service.id);
        return ![...(performers ?? [])].some((id) => activeStaffIds.has(id));
    });
    const staffWithoutSchedule = input.staff.filter((s) => !input.scheduledStaff.has(s.id));
    const hasPhone = Boolean(input.businessPhone?.trim()) || input.branches.some((b) => Boolean(b.contactPhone?.trim()));

    const steps: LaunchStep[] = [
        step(
            'branch',
            input.branches.length > 0 && !branchWithoutHours,
            branchWithoutHours ? { screen: 'branchHours', id: branchWithoutHours.id, name: branchWithoutHours.name } : { screen: 'branchNew' },
        ),
        step('services', input.services.length > 0, { screen: 'serviceNew' }),
        step('staff', input.staff.length > 0, { screen: 'staffNew' }),
        step(
            'serviceStaff',
            input.services.length > 0 && input.staff.length > 0 && servicesWithoutStaff.length === 0,
            servicesWithoutStaff[0]
                ? { screen: 'service', id: servicesWithoutStaff[0].id, name: servicesWithoutStaff[0].name }
                : input.services.length === 0 ? { screen: 'serviceNew' } : { screen: 'staffNew' },
            countByName(servicesWithoutStaff),
        ),
        step(
            'staffSchedule',
            input.staff.length > 0 && staffWithoutSchedule.length === 0,
            staffWithoutSchedule[0]
                ? { screen: 'staffSchedule', id: staffWithoutSchedule[0].id, name: staffWithoutSchedule[0].name }
                : { screen: 'staffNew' },
            staffWithoutSchedule.length,
        ),
        step('contacts', hasPhone, { screen: 'settings' }),
        step('notifications', input.ownerReachable, { screen: 'profile' }),
    ];

    const ready = steps.filter((s) => s.required).every((s) => s.done);
    const next = steps.find((s) => s.required && !s.done) ?? steps.find((s) => !s.done) ?? null;
    return { steps, ready, next: next?.key ?? null, scheduleModel: input.scheduleModel };
}

type WeekRow = { staff_id: string; effective_from?: string | null; revision?: number | null; days?: unknown };

const weekHasHours = (days: unknown): boolean =>
    Boolean(days) && typeof days === 'object' && Object.values(days as Record<string, { intervals?: unknown } | null>)
        .some((day) => Array.isArray(day?.intervals) && day.intervals.length > 0);

/**
 * Staff whose week in force or a planned week has working hours. A week without a single hour is not
 * a schedule: nobody can book (B-013). Which weeks win is decided as schedule_planned_day does
 * (winningWeeks: of the weeks that have started the last saved, 20261231340000).
 */
export function staffWithWorkingWeek(rows: WeekRow[], today: string): Set<string> {
    const byStaff = new Map<string, Array<{ effective_from: string; revision: number; days: unknown }>>();
    for (const row of rows) {
        const list = byStaff.get(row.staff_id) ?? [];
        list.push({ effective_from: row.effective_from ?? '', revision: row.revision ?? 0, days: row.days });
        byStaff.set(row.staff_id, list);
    }
    const scheduled = new Set<string>();
    for (const [staffId, weeks] of byStaff) {
        const { current, planned } = winningWeeks(weeks, today);
        if ([current, ...planned].some((week) => week && weekHasHours(week.days))) scheduled.add(staffId);
    }
    return scheduled;
}

/** The checklist and the sizes of the lists it was built from: the home shows them, so it does not count them again. */
export type LaunchState = { checklist: LaunchChecklist; staffActive: number; servicesActive: number; branchesCount: number };

type ReadResult<T> = { data: T[] | null; error: unknown };

/**
 * Reads the checklist of a business, in one round trip (the home waits for it), with the service client: branch_working_hours, schedules and the
 * owner's profile and push tokens are hidden from some managers by RLS. The caller must already have
 * checked that a manager of bizId asks (getBizContextForManagers). `null` when a read failed (FE-08):
 * an unread step must not look unfinished.
 */
export async function loadLaunchState(
    admin: DbTableClient,
    bizId: string,
    business: BusinessLike | null,
    now: Date = new Date(),
): Promise<LaunchState | null> {
    const scheduleModel = explicitSchedulingEnabled() ? 'explicit' : 'legacy';
    const ownerId = business?.owner_id ?? null;

    // The performers and schedules are limited to active services and masters by the join, not by ids read before.
    const [branches, services, staff, hours, serviceStaff, schedules, workingHours, profile, pushTokens] = (await Promise.all([
        admin.from('branches').select('id, name, contact_phone').eq('biz_id', bizId).eq('is_active', true).order('name'),
        admin.from('services').select('id, name_ru').eq('biz_id', bizId).eq('active', true).order('name_ru'),
        admin.from('staff').select('id, full_name').eq('biz_id', bizId).eq('is_active', true).order('full_name'),
        admin.from('branch_working_hours').select('branch_id').eq('biz_id', bizId),
        admin.from('service_staff').select('service_id, staff_id, service:services!service_staff_service_id_fkey!inner(id)')
            .eq('is_active', true).eq('service.biz_id', bizId).eq('service.active', true),
        scheduleModel === 'explicit'
            ? admin.from('staff_schedule_versions')
                .select('staff_id, effective_from, revision, days, master:staff!staff_schedule_versions_staff_id_fkey!inner(id)')
                .eq('biz_id', bizId).eq('kind', 'week').eq('master.is_active', true)
                .order('effective_from', { ascending: false }).order('revision', { ascending: false })
            : admin.from('staff_schedule_rules')
                .select('staff_id, kind, date_on, date_to, master:staff!staff_schedule_rules_staff_id_fkey!inner(id)')
                .eq('biz_id', bizId).eq('is_active', true).eq('master.is_active', true),
        scheduleModel === 'legacy'
            ? admin.from('working_hours').select('staff_id, master:staff!working_hours_staff_id_fkey!inner(id)')
                .eq('biz_id', bizId).eq('master.is_active', true)
            : Promise.resolve({ data: [], error: null }),
        ownerId
            ? admin.from('profiles').select('telegram_id, telegram_verified, notify_telegram').eq('id', ownerId)
            : Promise.resolve({ data: [], error: null }),
        ownerId
            ? admin.from('push_tokens').select('id').eq('user_id', ownerId).limit(1)
            : Promise.resolve({ data: [], error: null }),
    ])) as unknown as [
        ReadResult<{ id: string; name: string | null; contact_phone: string | null }>,
        ReadResult<{ id: string; name_ru: string | null }>,
        ReadResult<{ id: string; full_name: string | null }>,
        ReadResult<{ branch_id: string }>,
        ReadResult<{ service_id: string; staff_id: string }>,
        ReadResult<WeekRow & { kind?: string; date_on?: string | null; date_to?: string | null }>,
        ReadResult<{ staff_id: string }>,
        ReadResult<{ telegram_id: number | null; telegram_verified: boolean | null; notify_telegram: boolean | null }>,
        ReadResult<{ id: string }>,
    ];
    const reads = { branches, services, staff, hours, serviceStaff, schedules, workingHours, profile, pushTokens };
    for (const [name, result] of Object.entries(reads)) {
        if (result.error) {
            logError('LaunchChecklist', `Failed to read ${name}`, { bizId, error: result.error });
            return null;
        }
    }

    const today = formatInTimeZone(now, getBusinessTimezone(business?.tz), 'yyyy-MM-dd');
    const branchesWithHours = new Set((hours.data ?? []).map((row) => row.branch_id));
    const performers = new Map<string, Set<string>>();
    for (const row of serviceStaff.data ?? []) {
        if (!performers.has(row.service_id)) performers.set(row.service_id, new Set());
        performers.get(row.service_id)?.add(row.staff_id);
    }

    const scheduledStaff = scheduleModel === 'explicit' ? staffWithWorkingWeek(schedules.data ?? [], today) : new Set<string>();
    if (scheduleModel === 'legacy') {
        // A weekly or range rule still in force, or a dated rule from today on, counts.
        for (const row of schedules.data ?? []) {
            const current = row.kind === 'date'
                ? Boolean(row.date_on && row.date_on >= today)
                : !row.date_to || row.date_to >= today;
            if (current) scheduledStaff.add(row.staff_id);
        }
    }
    for (const row of workingHours.data ?? []) scheduledStaff.add(row.staff_id);

    const owner = profile.data?.[0];
    const telegramLinked = Boolean(owner?.telegram_id && owner.telegram_verified && owner.notify_telegram !== false);

    const checklist = buildLaunchChecklist({
        branches: (branches.data ?? []).map((b) => ({
            id: b.id,
            name: b.name,
            hasHours: branchesWithHours.has(b.id),
            contactPhone: b.contact_phone,
        })),
        services: (services.data ?? []).map((s) => ({ id: s.id, name: s.name_ru })),
        staff: (staff.data ?? []).map((s) => ({ id: s.id, name: s.full_name })),
        serviceStaff: performers,
        scheduledStaff,
        businessPhone: business?.contact_phone ?? null,
        ownerReachable: telegramLinked || (pushTokens.data ?? []).length > 0,
        scheduleModel,
    });
    return {
        checklist,
        staffActive: (staff.data ?? []).length,
        servicesActive: countByName((services.data ?? []).map((s) => ({ id: s.id, name: s.name_ru }))),
        branchesCount: (branches.data ?? []).length,
    };
}
