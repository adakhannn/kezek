import type { NavigatorScreenParams } from '@react-navigation/native';
import type { HelpAppRole } from '@shared-client/help';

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
    /** ask: what the person wrote on Home; the booking chat opens and goes on from it (docs/assistant/ASSISTANT.md §v6). */
    Business: { slug: string; previewName?: string; branch?: string; specialty?: string; day?: string; staff?: string; service?: string[]; ask?: string;
        /** 'staff': the notice «Вам ответили в чате» opens the conversation with the person (§v7). */
        chat?: string;
        /** The booking just made from this page: its services are no longer ticked. */
        booked?: string };
    /**
     * The flow entry (direction C §4.3, /b/<slug>/booking). With services it replaces itself with «Время»
     * (BookingStep5Time); without services (old links, promotions, the map, «Лучшие мастера») it
     * replaces itself with the salon page, keeping branch and staff.
     * branch: the branch (else the only one; several branches and none given → the salon page, which
     * picks the branch of the first service); staff: the master (absent = «Любой мастер»);
     * service: the services ticked on the salon page («Выбрать время»); day: the salon page's panel day.
     * «Записаться снова» (docs/REBOOK.md, the website's ?rebook=1&service=…): rebook '1' with the visit's
     * branch, services and (while they take online bookings) master opens «Время» at the master's
     * nearest free day; without a master «Любой мастер» with a notice.
     */
    Booking: { slug: string; previewName?: string; branch?: string; staff?: string; service?: string | string[]; rebook?: string; day?: string };
    /**
     * «Время» (direction C §5.3): choice chips, day ribbon with counts, strip, slots. sheet: open the
     * master or branch sheet on arrival («Изменить» on «Проверка»).
     */
    BookingStep5Time: { sheet?: 'master' | 'branch' } | undefined;
    /** «Проверка»: the summary is the confirmation; «Записаться» creates the booking. */
    BookingStep6Confirm: undefined;
    /** «Вы записаны» after a booking was created; the flow is gone from the stack under it. */
    BookingDone: { id: string; when: string; salon: string; master?: string | null };
    Shifts: undefined;
    ShiftQuick: undefined;
    /** The master's own working hours, this week and next (S3). */
    StaffSchedule: undefined;
    /**
     * «Выходные» of the master (day-off CONTRACT §5): next week's days to pick, this week read-only.
     * staffId: the card a day-off push names (kezek://days-off/<staffId>); absent = the current card.
     */
    StaffDaysOff: { staffId?: string } | undefined;
    /**
     * «Закупки» of the master (supplies CONTRACT §3, §5): the branch list to add to. staffId: the card a supplies
     * push names (kezek://supplies/<staffId>); absent = the current card.
     */
    StaffSupplies: { staffId?: string } | undefined;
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
    /** «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md). */
    ManageSections: ManageRouteParams;
    /** The manager's staff section (/dashboard/staff): list, invitation, card and its pages. */
    ManageStaff: ManageRouteParams;
    /** With staffId: invite an account to that card without one («Связать с аккаунтом»). */
    ManageStaffNew: ManageRouteParams & { staffId?: string; staffName?: string };
    ManageStaffDetail: ManageStaffRouteParams;
    ManageStaffSchedule: ManageStaffRouteParams;
    ManageStaffSlots: ManageStaffRouteParams;
    ManageStaffFinance: ManageStaffRouteParams;
    /** One master's money of a period; opened from Finance it starts on the period shown there. */
    ManageStaffFinanceStats: ManageStaffRouteParams & {
        period?: 'day' | 'month' | 'year';
        date?: string | null;
        /** «Записать выплату» of «Разделы»: the form opens with this sum; the owner still saves it himself. */
        payout?: number;
        /** The owner looks at earlier periods while «Финансы» are off (docs/BUSINESS_SECTIONS.md): read only. */
        past?: boolean;
    };
    /** The master books a client who calls or walks in (web /staff/bookings "Создать запись"). */
    StaffCreateBooking: undefined;
    /** Every active promotion of a business by branch (web /b/<slug>/promotions). */
    Promotions: { slug: string; previewName?: string };
    /** «Лучшие мастера» (the website's /top): the monthly and yearly top-10 by city and specialty. */
    TopMasters: undefined;
    /** «Избранное»: the client's saved salon branches (favorites CONTRACT §5A, the website's /cabinet/favorites). */
    Favorites: undefined;
    /** «Как прошёл визит?» of a review request (push or /r/<token>, docs/REVIEW_REQUESTS.md); no sign-in needed. */
    ReviewRequest: { token: string };
    /**
     * «Пора записаться снова?» of a return reminder (push { type: 'return_reminder', token } or /rr/<token>,
     * return reminders CONTRACT §5B); no sign-in needed. stop=1 (the «Больше не напоминать» link) opens the opt-out.
     */
    ReturnReminder: { token: string; stop?: string };
    /** A «queue_joined» or «queue_here» push (kezek://queue/<bookingId>): opens the master's queue or the salon's. */
    QueueLink: { bookingId: string };
    /** «Встать в очередь» of a salon (docs/WALK_IN_QUEUE.md §11); branchId: the branch chosen before, if one. */
    QueueJoin: { slug: string; branchId?: string | null };
    /** «Моя очередь»: the client's ticket (kezek://my-queue/<entryId> of a client queue push, «Мои записи»). */
    MyQueue: { entryId?: string } | undefined;
    /** The QR of the tablet in the salon (docs/RECEPTION_DESK.md, the website's /q/<code>); opens signed out too. */
    DeskPhone: { code: string };
    /** «Помощь» (docs/HELP.md, the website's /help): without a role the list of the guides; topic: the one to open at once. */
    Help: { role?: HelpAppRole; topic?: string } | undefined;
    /** Connect a new business to Kelchi (web /business/apply). */
    BusinessApply: undefined;
    /** Owner or staff application to an existing business (web /business/role-apply). */
    RoleApply: undefined;
    /** Web /business/owner-apply and /business/staff-apply. */
    RoleApplication: { mode: 'owner' | 'staff' };
    /** Business management: the website's /dashboard home, bookings, analytics, finance, packages, applications. */
    ManageOverview: ManageRouteParams;
    /** tab: a queue push opens «Записи» on «Очередь». */
    ManageBookings: ManageRouteParams & { tab?: 'calendar' | 'list' | 'queue' };
    ManageNewBooking: ManageRouteParams;
    /** One booking in the business cabinet: details and the owner's / manager's actions. */
    /** `move`: open «Перенести или сменить мастера» at once, when the reader may. */
    ManageBookingDetails: ManageRouteParams & { bookingId: string; move?: boolean };
    /** «Клиенты» (the website's /dashboard/clients): owner, admin and manager. */
    ManageClients: ManageRouteParams;
    /** «Сообщения» (docs/assistant/ASSISTANT.md §v7): clients who asked for a person; kezek://manage-messages/<bizId>/<threadId> of a push. */
    ManageMessages: ManageRouteParams;
    /** «Ресепшен» (the website's /dashboard/reception): the day of every master, and the tablets with the people who work on them. */
    ManageReception: ManageRouteParams;
    /** connect: open the form for a new tablet at once. */
    ManageReceptionTablets: ManageRouteParams & { connect?: boolean };
    ManageMessageThread: ManageRouteParams & { threadId: string };
    /**
     * One client's card. `clientRef` is an in-memory reference to the client key (clientsData.clientCardRef):
     * a guest's key is a phone number and never goes into navigation state. Also opened by the client's
     * master (step 2) from their own booking or shift line; bookingId: that booking, a new note is linked to it.
     */
    ManageClientCard: ManageRouteParams & { clientRef: string; bookingId?: string };
    /** «Отчёты» (the website's /dashboard/analytics, GET /api/dashboard/reports). */
    ManageAnalytics: ManageRouteParams;
    /**
     * «Итоги недели» (GET /api/dashboard/weekly-digest): last week, lapsed regulars, next week's load, the AI advice.
     * kezek://weekly-digest/<bizId> of the Monday push ({ type: 'weekly_digest', bizId }).
     */
    ManageWeeklyDigest: ManageRouteParams;
    /** past: the owner looks at earlier periods while the section is off (docs/BUSINESS_SECTIONS.md). */
    ManageFinance: ManageRouteParams & { past?: boolean };
    ManageCashReport: ManageRouteParams & { past?: boolean };
    /** One master's finance stats of the period (the website's /api/dashboard/finance/[id]/stats). */
    /** Old route: replaces itself with ManageStaffFinanceStats. */
    ManageFinanceStaff: ManageRouteParams & { staffId: string; staffName?: string | null };
    ManageVisitPackages: ManageRouteParams & { tab?: 'sold' };
    ManageGiftCertificates: ManageRouteParams;
    /** A visit package type: new without planId, else edited. */
    ManageVisitPackagePlan: ManageRouteParams & { planId?: string };
    ManageRoleApplications: ManageRouteParams;
    /** «Помощник» (the website's /dashboard/assistant): owner, admin and manager; shown only when the quota says enabled. */
    ManageAssistant: ManageRouteParams;
    /** «Тариф» (the website's /dashboard/billing): plan, usage, plans; owner and managers. */
    ManageBilling: ManageRouteParams;
    /** The owner's choice of a plan: buyer details, terms and offer, then the invoice. */
    ManageBillingChoose: ManageRouteParams & { planCode: string; cycle: 'month' | 'year' };
    ManageBillingInvoice: ManageRouteParams & { invoiceId: string };
    ManageBillingInvoices: ManageRouteParams;
    /** «Я оплатил» for an open invoice. */
    ManageBillingReport: ManageRouteParams & { invoiceId: string };
    /**
     * «Выходные команды» (day-off CONTRACT §4, the website's /dashboard/staff/days-off): the group calendar
     * W−1..W+1, conflicts, modes and quotas, settings. kezek://manage-days-off/<bizId> of a manager push.
     */
    ManageDaysOff: ManageRouteParams;
    /**
     * «График» (schedule step 5, the website's /dashboard/schedule): the week of the team, «Нужно решить», closing a
     * branch for dates. notice: what the day card saved, shown once on return.
     */
    ManageSchedule: ManageRouteParams & { notice?: string };
    /** The day card of «График»: one date of one master (works, does not work, back to the regular week). */
    ManageScheduleDay: ManageStaffRouteParams & { date: string; branchId?: string };
    /** The day-off log of one week (weekStart: a Monday; absent = the server's default, next week). */
    ManageDaysOffLog: ManageRouteParams & { weekStart?: string };
    /**
     * «Закупки» of a manager (supplies CONTRACT §3, the website's /dashboard/supplies). branchId (or branch, the
     * ?branch= of kezek://manage-supplies/<bizId> from a push): the branch to open; absent = the server's default.
     */
    ManageSupplies: ManageRouteParams & { branchId?: string; branch?: string };
    /** Finished purchases of one branch. */
    ManageSuppliesHistory: ManageRouteParams & { branchId: string; branchName?: string };
    /** One finished purchase. */
    ManageSuppliesRound: ManageRouteParams & { roundId: string; title?: string };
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
