import type { LaunchStepKey } from '@shared-client/launchSteps';

import type { MobileI18nKey } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { bizHeaders } from '../assistant/assistantApi';

/*
 * The business dashboard home of the website (/dashboard): GET /api/dashboard/overview gives the
 * same numbers and the same launch checklist the page renders (lib/dashboardHomeData.ts,
 * lib/launchChecklist.ts); which steps are shown is one rule for both (@shared-client/launchSteps), the
 * cards and the focus are chosen here by the website's rules (dashboardHomeViewModel).
 */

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
};

/** «Kelchi в этом месяце» (audit P18): online bookings, clients who came for the first time and reviews since the 1st (`from`). */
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
    /** Somebody has booked here or stood in the live queue, ever; missing on an older server, then the home keeps its numbers. */
    hadClients?: boolean;
    /** The owner has no active staff card: «Я тоже работаю мастером» is offered. */
    canAddSelfAsStaff?: boolean;
    /** The public booking link to share (package 3); missing on an older server, null without a slug. */
    bookingLink?: string | null;
    /** false: the place is not in the catalogue and opens only by its link; missing on an older server. */
    inCatalog?: boolean;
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

/**
 * Businesses that could not be booked when last looked at: their owner is led from step to step (useLaunchGuide) until the first answer
 * that says otherwise is told, by the guide or by the home.
 */
const launching = new Set<string>();
export const isLaunching = (bizId: string) => launching.has(bizId);
export const launchTold = (bizId: string) => { launching.delete(bizId); };

/** The call names the business on screen: with another one current on the server the answer is 409 business_mismatch, not its numbers. */
export async function fetchOverview(bizId: string): Promise<DashboardOverview> {
    const response = await apiRequest<{ ok?: boolean; data?: DashboardOverview }>('/api/dashboard/overview', { headers: bizHeaders(bizId) });
    if (!response?.ok || !response.data || typeof response.data.bookingsToday !== 'number') {
        throw new Error('Unexpected overview response');
    }
    const { launchChecklist, needOnboarding } = response.data;
    // A server from before the launch checklist: no steps are shown.
    if (!Array.isArray(launchChecklist?.steps)) {
        return { ...response.data, launchChecklist: { steps: [], ready: !needOnboarding, bookable: !needOnboarding } };
    }
    // A server from before `bookable`: only a finished setup counts.
    const bookable = launchChecklist.bookable ?? launchChecklist.ready;
    if (!bookable) launching.add(bizId);
    return { ...response.data, launchChecklist: { ...launchChecklist, bookable } };
}

export type LaunchText = { key: MobileI18nKey; params?: Record<string, string | number> };

/** A launch step in words: its name, what is left to do there and the button that opens the place (the website's launchStepText). */
export function launchStepText({ key, target, missing }: LaunchStep): { title: MobileI18nKey; hint: LaunchText; action: MobileI18nKey } {
    if (key === 'branch') {
        // A branch without hours is there already: only the hours are missing.
        return target.screen === 'branchHours'
            ? {
                title: 'ops.home.launch.step.branch.title',
                hint: { key: 'ops.home.launch.step.branch.noHours', params: { name: target.name ?? '' } },
                action: 'ops.home.launch.step.branch.hoursAction',
            }
            : { title: 'ops.home.launch.step.branch.title', hint: { key: 'ops.home.launch.step.branch.noBranch' }, action: 'ops.home.launch.step.branch.action' };
    }
    return {
        title: `ops.home.launch.step.${key}.title`,
        hint: { key: `ops.home.launch.step.${key}.todo`, params: { count: missing } },
        action: `ops.home.launch.step.${key}.action`,
    };
}

export type HomeFocus = {
    kind: 'applications' | 'today' | 'growth';
    titleKey: MobileI18nKey;
    description: LaunchText;
    ctaKey: MobileI18nKey;
    section: DashboardSection;
    tone: 'info' | 'success';
    /** Pending applications, shown with the title. */
    count?: number;
};

/**
 * The main focus of the day (the website's primaryFocus). None while nobody can be booked, the launch steps say it all, and none before the
 * first client: there is no day to talk about.
 */
export function homeFocus(data: DashboardOverview): HomeFocus | null {
    const pending = data.staffApplications?.pending;
    if (pending != null && pending > 0) {
        return {
            kind: 'applications', titleKey: 'ops.home.applications.title', description: { key: 'ops.home.applications.pending' },
            ctaKey: 'ops.home.applications.review', section: 'roleApplications', tone: 'info', count: pending,
        };
    }
    if (!data.launchChecklist.bookable || data.hadClients === false) return null;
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

/** The website's quick actions in its order; none while nobody can be booked, the launch steps lead to the same screens. */
export const QUICK_ACTIONS: QuickAction[] = [
    { key: 'openCalendar', title: 'ops.home.quick.openCalendar', hint: 'ops.home.quick.openCalendarHint', section: 'bookings', icon: 'calendar-outline' },
    { key: 'addStaff', title: 'ops.home.quick.addStaff', hint: 'ops.home.quick.addStaffHint', section: 'staffNew', icon: 'person-add-outline' },
    { key: 'addService', title: 'ops.home.quick.addService', hint: 'ops.home.quick.addServiceHint', section: 'servicesNew', icon: 'add-circle-outline' },
    { key: 'assignServices', title: 'ops.home.quick.assignServices', hint: 'ops.home.quick.assignServicesHint', section: 'staff', icon: 'git-network-outline' },
];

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
