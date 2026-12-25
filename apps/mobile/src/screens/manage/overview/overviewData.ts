import type { MobileI18nKey } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { bizHeaders } from '../assistant/assistantApi';

/*
 * The business dashboard home of the website (/dashboard): GET /api/dashboard/overview gives the
 * same numbers and the same launch checklist the page renders (lib/dashboardHomeData.ts,
 * lib/launchChecklist.ts); the cards and the focus are chosen here by the website's rules
 * (dashboardHomeViewModel).
 */

export type LaunchStepKey = 'branch' | 'services' | 'staff' | 'serviceStaff' | 'staffSchedule' | 'contacts' | 'notifications';

/** The screen that fixes a step (the server's LaunchStepTarget). */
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
    missing: number;
    href: string;
    target: LaunchStepTarget;
};

export type LaunchChecklist = {
    steps: LaunchStep[];
    /** Steps 1–5 are done: a client can really book. */
    ready: boolean;
    /** Somebody can be booked already, though a new master or a second branch may still have steps left. */
    bookable: boolean;
    next: LaunchStepKey | null;
};

/** «Kezek в этом месяце» (audit P18): online bookings, clients who came for the first time and reviews since the 1st (`from`). */
export type KezekMonthStats = { from: string; onlineBookings: number; newClients: number; reviews: number };

export type DashboardOverview = {
    staffApplications: { pending: number | null } | null;
    bizName: string | null;
    bizCity: string | null;
    formattedDate: string;
    timezone: string;
    bookingsToday: number;
    staffActive: number;
    servicesActive: number;
    branchesCount: number;
    launchChecklist: LaunchChecklist;
    needOnboarding: boolean;
    /** The owner has no active staff card: «Я сам работаю мастером» is offered. */
    canAddSelfAsStaff?: boolean;
    /** The public booking link to share (package 3); missing on an older server, null without a slug. */
    bookingLink?: string | null;
    /** Review requests of the last 30 days (docs/REVIEW_REQUESTS.md); null when unread, missing on an older server. */
    reviewRequests?: { asked: number; answered: number; days: number } | null;
    /** Distinct clients with any branch in favorites (favorites CONTRACT §3A); null when off or unread, missing on an older server. */
    favoritesTotal?: number | null;
    /** null when the server could not read it, missing on an older server: no card. */
    kezekMonth?: KezekMonthStats | null;
    ratingScore: number | null;
    ratingConfigScope: 'biz' | 'global' | null;
    ratingWeights: { reviews: number; productivity: number; loyalty: number; discipline: number; windowDays: number } | null;
    /** Audit P2: «Индекс работы» shows only when true; missing on an older server = hidden. */
    workIndexOpen?: boolean;
};

/** A website section the home links to; the app opens its screen, or the website without one. */
export type DashboardSection =
    | 'bookings'
    | 'staff'
    | 'staffNew'
    | 'services'
    | 'servicesNew'
    | 'branches'
    | 'branchesNew'
    | 'roleApplications';

/** The call names the business on screen: with another one current on the server the answer is 409 business_mismatch, not its numbers. */
export async function fetchOverview(bizId: string): Promise<DashboardOverview> {
    const response = await apiRequest<{ ok?: boolean; data?: DashboardOverview }>('/api/dashboard/overview', { headers: bizHeaders(bizId) });
    if (!response?.ok || !response.data || typeof response.data.bookingsToday !== 'number') {
        throw new Error('Unexpected overview response');
    }
    const { launchChecklist, needOnboarding } = response.data;
    // A server from before the launch checklist: no steps are shown, the focus keeps its general text.
    if (!Array.isArray(launchChecklist?.steps)) {
        return { ...response.data, launchChecklist: { steps: [], ready: !needOnboarding, bookable: !needOnboarding, next: null } };
    }
    // A server from before `bookable`: only a finished setup counts.
    return { ...response.data, launchChecklist: { ...launchChecklist, bookable: launchChecklist.bookable ?? launchChecklist.ready } };
}

export const LAUNCH_STEP_TITLE: Record<LaunchStepKey, MobileI18nKey> = {
    branch: 'ops.home.launch.step.branch.title',
    services: 'ops.home.launch.step.services.title',
    staff: 'ops.home.launch.step.staff.title',
    serviceStaff: 'ops.home.launch.step.serviceStaff.title',
    staffSchedule: 'ops.home.launch.step.staffSchedule.title',
    contacts: 'ops.home.launch.step.contacts.title',
    notifications: 'ops.home.launch.step.notifications.title',
};

export type LaunchText = { key: MobileI18nKey; params?: Record<string, string | number> };

/** What is left in a step (the website's launchStepHint); «Сделано» for a done one. */
export function launchStepHint(step: LaunchStep, checklist: LaunchChecklist): LaunchText {
    if (step.done) return { key: 'ops.home.launch.stepDone' };
    const isDone = (key: LaunchStepKey) => checklist.steps.find((s) => s.key === key)?.done ?? false;
    switch (step.key) {
        case 'branch':
            return step.target.screen === 'branchHours'
                ? { key: 'ops.home.launch.step.branch.noHours', params: { name: step.target.name ?? '' } }
                : { key: 'ops.home.launch.step.branch.noBranch' };
        case 'services': return { key: 'ops.home.launch.step.services.todo' };
        case 'staff': return { key: 'ops.home.launch.step.staff.todo' };
        case 'serviceStaff':
            return isDone('services') && isDone('staff')
                ? { key: 'ops.home.launch.step.serviceStaff.todo', params: { count: step.missing } }
                : { key: 'ops.home.launch.step.serviceStaff.blocked' };
        case 'staffSchedule':
            return isDone('staff')
                ? { key: 'ops.home.launch.step.staffSchedule.todo', params: { count: step.missing } }
                : { key: 'ops.home.launch.step.staffSchedule.blocked' };
        case 'contacts': return { key: 'ops.home.launch.step.contacts.todo' };
        case 'notifications': return { key: 'ops.home.launch.step.notifications.todo' };
    }
}

/** The next unfinished step of the checklist, or null when everything is done. */
export function nextLaunchStep(checklist: LaunchChecklist): LaunchStep | null {
    return checklist.steps.find((step) => step.key === checklist.next) ?? null;
}

export type HomeFocus = {
    kind: 'applications' | 'setup' | 'today' | 'growth';
    titleKey: MobileI18nKey;
    description: LaunchText;
    ctaKey: MobileI18nKey;
    section: DashboardSection;
    /** setup: the screen of the next checklist step (it wins over `section`). */
    step?: LaunchStepTarget;
    tone: 'warning' | 'info' | 'success';
    /** Pending applications, shown with the title. */
    count?: number;
};

/** The main focus of the day (the website's primaryFocus). */
export function homeFocus(data: DashboardOverview): HomeFocus {
    const pending = data.staffApplications?.pending;
    if (pending != null && pending > 0) {
        return {
            kind: 'applications', titleKey: 'ops.home.applications.title', description: { key: 'ops.home.applications.pending' },
            ctaKey: 'ops.home.applications.review', section: 'roleApplications', tone: 'info', count: pending,
        };
    }
    if (data.needOnboarding) {
        const next = nextLaunchStep(data.launchChecklist);
        return {
            kind: 'setup',
            titleKey: 'ops.home.focus.setupTitle',
            description: next ? launchStepHint(next, data.launchChecklist) : { key: 'ops.home.focus.setupDesc' },
            ctaKey: 'ops.home.focus.setupCta',
            section: 'bookings',
            step: next?.target,
            tone: 'warning',
        };
    }
    if (data.bookingsToday > 0) {
        return {
            kind: 'today', titleKey: 'ops.home.focus.todayTitle', description: { key: 'ops.home.focus.todayDesc' },
            ctaKey: 'ops.home.focus.todayCta', section: 'bookings', tone: 'info',
        };
    }
    return {
        kind: 'growth', titleKey: 'ops.home.focus.growthTitle', description: { key: 'ops.home.focus.growthDesc' },
        ctaKey: 'ops.home.focus.growthCta', section: 'services', tone: 'success',
    };
}

export type QuickAction = { key: string; title: MobileI18nKey; hint: MobileI18nKey; section: DashboardSection; icon: string };

/** The website's quick actions in its order. */
export const QUICK_ACTIONS: QuickAction[] = [
    { key: 'openCalendar', title: 'ops.home.quick.openCalendar', hint: 'ops.home.quick.openCalendarHint', section: 'bookings', icon: 'calendar-outline' },
    { key: 'addStaff', title: 'ops.home.quick.addStaff', hint: 'ops.home.quick.addStaffHint', section: 'staffNew', icon: 'person-add-outline' },
    { key: 'addService', title: 'ops.home.quick.addService', hint: 'ops.home.quick.addServiceHint', section: 'servicesNew', icon: 'add-circle-outline' },
    { key: 'assignServices', title: 'ops.home.quick.assignServices', hint: 'ops.home.quick.assignServicesHint', section: 'staff', icon: 'git-network-outline' },
];

/**
 * Nobody can be booked yet: the launch steps stand first and replace the shortcuts to the same screens, as on
 * the website. An older server sends no steps; the page then keeps its usual order.
 */
export function launchStepsFirst(checklist: LaunchChecklist): boolean {
    return !checklist.bookable && checklist.steps.length > 0;
}

/** The website path of a section, for the sections the app has no screen of yet. */
export const SECTION_WEB_PATH: Record<DashboardSection, string> = {
    bookings: '/dashboard/bookings',
    staff: '/dashboard/staff',
    staffNew: '/dashboard/staff/new',
    services: '/dashboard/services',
    servicesNew: '/dashboard/services/new',
    branches: '/dashboard/branches',
    branchesNew: '/dashboard/branches/new',
    roleApplications: '/dashboard/role-applications',
};
