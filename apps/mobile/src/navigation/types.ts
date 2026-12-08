import type { NavigatorScreenParams } from '@react-navigation/native';

import type { ManageRouteParams } from '../screens/manage/manageMenu';

/** A staff card of the managed business (the website's /dashboard/staff/[id]/*). */
export type ManageStaffRouteParams = ManageRouteParams & { staffId: string; staffName?: string };

export type RootStackParamList = {
    /** Signed out only: the sign-in flow, opened over the screen that asked for it (C1). */
    Auth: NavigatorScreenParams<AuthStackParamList> | undefined;
    Main: NavigatorScreenParams<MainTabParamList>;
    Map: undefined;
    BookingDetails: { id: string };
    /** The public business page (/b/<slug>), before the booking steps. */
    /**
     * The salon page (direction C §4.3). From a home row: branch = the branch of its nearest free time,
     * specialty = the chosen tile (its service group first), day = the chosen home day (YYYY-MM-DD,
     * Asia/Bishkek). staff = a master filter, service = preticked services. Read by the M3 salon page.
     */
    Business: { slug: string; previewName?: string; branch?: string; specialty?: string; day?: string; staff?: string; service?: string[] };
    /**
     * branch: the branch to start with (the website's /b/<slug>/booking?branch=<id>, the map card);
     * staff: the master to book with (?staff=<id>, «Лучшие мастера»), kept while they do the chosen services.
     * «Записаться снова» (docs/REBOOK.md, the website's ?rebook=1&service=…): rebook '1' with the visit's
     * branch, services and (while they take online bookings) master opens the time step at the master's
     * nearest free day, or the master step when there is no master.
     * service without rebook: the services ticked on the salon page («Выбрать время»), preselected on «Услуга».
     * day: the salon page's panel day (direction C §4.3); the time step reads it from M4 on.
     */
    Booking: { slug: string; previewName?: string; branch?: string; staff?: string; service?: string | string[]; rebook?: string; day?: string };
    BookingStep1Branch: { slug: string };
    BookingStep2Service: undefined;
    /** skipIfChosen: a master chosen before (the salon page) who does the services moves straight on to «Время». */
    BookingStep3Staff: { skipIfChosen?: boolean } | undefined;
    /** «Время»: the day strip and the free times on one screen (client design D1). */
    BookingStep5Time: undefined;
    /** «Проверка»: the summary is the confirmation; «Записаться» creates the booking. */
    BookingStep6Confirm: undefined;
    /** «Вы записаны» after a booking was created; the flow is gone from the stack under it. */
    BookingDone: { id: string; when: string; salon: string; master?: string | null };
    Shifts: undefined;
    ShiftQuick: undefined;
    /** The master's own working hours, this week and next (S3). */
    StaffSchedule: undefined;
    /** Business management (screens/manage/catalog): the website's /dashboard/services, /branches, /settings. */
    ManageServices: ManageRouteParams;
    /** No serviceId: a new service. */
    ManageServiceEdit: ManageRouteParams & { serviceId?: string };
    ManageBranches: ManageRouteParams;
    /** No branchId: a new branch. */
    ManageBranchEdit: ManageRouteParams & { branchId?: string };
    ManageBranchSchedule: ManageRouteParams & { branchId: string; branchName?: string };
    ManageBranchPromotions: ManageRouteParams & { branchId: string; branchName?: string; bizSlug?: string | null };
    ManageSettings: ManageRouteParams;
    /** The manager's staff section (/dashboard/staff): list, invitation, card and its pages. */
    ManageStaff: ManageRouteParams;
    /** With staffId: invite an account to that card without one («Связать с аккаунтом»). */
    ManageStaffNew: ManageRouteParams & { staffId?: string; staffName?: string };
    ManageStaffDetail: ManageStaffRouteParams;
    ManageStaffSchedule: ManageStaffRouteParams;
    ManageStaffSlots: ManageStaffRouteParams;
    ManageStaffFinance: ManageStaffRouteParams;
    /** One master's money of a period; opened from Finance it starts on the period shown there. */
    ManageStaffFinanceStats: ManageStaffRouteParams & { period?: 'day' | 'month' | 'year'; date?: string | null };
    /** The master books a client who calls or walks in (web /staff/bookings "Создать запись"). */
    StaffCreateBooking: undefined;
    /** Every active promotion of a business by branch (web /b/<slug>/promotions). */
    Promotions: { slug: string; previewName?: string };
    /** «Лучшие мастера» (the website's /top): the monthly and yearly top-10 by city and specialty. */
    TopMasters: undefined;
    /** «Как прошёл визит?» of a review request (push or /r/<token>, docs/REVIEW_REQUESTS.md); no sign-in needed. */
    ReviewRequest: { token: string };
    /** A «queue_joined» push (kezek://queue/<bookingId>): opens the master's queue or the reception's. */
    QueueLink: { bookingId: string };
    /** «Встать в очередь» of a salon (docs/WALK_IN_QUEUE.md §11); branchId: the branch chosen before, if one. */
    QueueJoin: { slug: string; branchId?: string | null };
    /** «Моя очередь»: the client's ticket (kezek://my-queue/<entryId> of a client queue push, «Мои записи»). */
    MyQueue: { entryId?: string } | undefined;
    /** Connect a new business to Kezek (web /business/apply). */
    BusinessApply: undefined;
    /** Owner or staff application to an existing business (web /business/role-apply). */
    RoleApply: undefined;
    /** Web /business/owner-apply and /business/staff-apply. */
    RoleApplication: { mode: 'owner' | 'staff' };
    /** Business management: the website's /dashboard home, bookings, analytics, finance, packages, applications. */
    ManageOverview: ManageRouteParams;
    /** tab/deskView: a queue push opens «Ресепшен» on its live queue. */
    ManageBookings: ManageRouteParams & { tab?: 'calendar' | 'list' | 'desk'; deskView?: 'booking' | 'queue' };
    /** One booking in the business cabinet: details and the owner's / manager's actions. */
    ManageBookingDetails: ManageRouteParams & { bookingId: string };
    ManageAnalytics: ManageRouteParams;
    ManageFinance: ManageRouteParams;
    ManageCashReport: ManageRouteParams;
    /** One master's finance stats of the period (the website's /api/dashboard/finance/[id]/stats). */
    /** Old route: replaces itself with ManageStaffFinanceStats. */
    ManageFinanceStaff: ManageRouteParams & { staffId: string; staffName?: string | null };
    ManageVisitPackages: ManageRouteParams;
    /** A visit package type: new without planId, else edited. */
    ManageVisitPackagePlan: ManageRouteParams & { planId?: string };
    ManageRoleApplications: ManageRouteParams;
    /** «Тариф» (the website's /dashboard/billing): plan, usage, plans; owner and managers. */
    ManageBilling: ManageRouteParams;
    /** The owner's choice of a plan: buyer details, terms and offer, then the invoice. */
    ManageBillingChoose: ManageRouteParams & { planCode: string; cycle: 'month' | 'year' };
    ManageBillingInvoice: ManageRouteParams & { invoiceId: string };
    ManageBillingInvoices: ManageRouteParams;
    /** «Я оплатил» for an open invoice. */
    ManageBillingReport: ManageRouteParams & { invoiceId: string };
};

export type MainTabParamList = {
    Home: undefined;
    Cabinet: NavigatorScreenParams<CabinetStackParamList>;
    Dashboard: undefined;
    Staff: undefined;
};

export type CabinetStackParamList = {
    CabinetMain: undefined;
    Profile: undefined;
};

export type AuthStackParamList = {
    SignIn: undefined;
    Verify: { phone?: string; email?: string };
    WhatsApp: undefined;
};
