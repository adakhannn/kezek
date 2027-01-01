import React from 'react';
import type { createNativeStackNavigator, NativeStackNavigationOptions } from '@react-navigation/native-stack';

import BookingCancelButton from '../components/BookingCancelButton';
import type { Translate } from '../i18n';
import BookingDetailsScreen from '../screens/BookingDetailsScreen';
import BookingScreen from '../screens/BookingScreen';
import BookingStep5Time from '../screens/booking/BookingStep5Time';
import BookingStep6Confirm from '../screens/booking/BookingStep6Confirm';
import BookingDoneScreen from '../screens/booking/BookingDoneScreen';
import BusinessScreen from '../screens/business/BusinessScreen';
import BranchEditScreen from '../screens/manage/catalog/BranchEditScreen';
import BranchesScreen from '../screens/manage/catalog/BranchesScreen';
import BranchPromotionsScreen from '../screens/manage/catalog/BranchPromotionsScreen';
import BranchScheduleScreen from '../screens/manage/catalog/BranchScheduleScreen';
import BusinessSettingsScreen from '../screens/manage/catalog/BusinessSettingsScreen';
import ServiceEditScreen from '../screens/manage/catalog/ServiceEditScreen';
import ServicesScreen from '../screens/manage/catalog/ServicesScreen';
import MapScreen from '../screens/MapScreen';
import ShiftsScreen from '../screens/ShiftsScreen';
import ShiftQuickScreen from '../screens/ShiftQuickScreen';
import StaffScheduleScreen from '../screens/StaffScheduleScreen';
import StaffDaysOffScreen from '../screens/staffDaysOff/StaffDaysOffScreen';
import StaffSuppliesScreen from '../screens/supplies/StaffSuppliesScreen';
import ManageStaffDetailScreen from '../screens/manageStaff/ManageStaffDetailScreen';
import ManageStaffFinanceScreen from '../screens/manageStaff/ManageStaffFinanceScreen';
import ManageStaffFinanceStatsScreen from '../screens/manageStaff/ManageStaffFinanceStatsScreen';
import ManageStaffListScreen from '../screens/manageStaff/ManageStaffListScreen';
import ManageStaffNewScreen from '../screens/manageStaff/ManageStaffNewScreen';
import ManageStaffScheduleScreen from '../screens/manageStaff/ManageStaffScheduleScreen';
import ManageStaffSlotsScreen from '../screens/manageStaff/ManageStaffSlotsScreen';
import StaffCreateBookingScreen from '../screens/StaffCreateBookingScreen';
import BusinessApplyScreen from '../screens/apply/BusinessApplyScreen';
import RoleApplicationScreen from '../screens/apply/RoleApplicationScreen';
import RoleApplyScreen from '../screens/apply/RoleApplyScreen';
import PromotionsScreen from '../screens/business/PromotionsScreen';
import TopMastersScreen from '../screens/rankings/TopMastersScreen';
import FavoritesScreen from '../screens/favorites/FavoritesScreen';
import HelpScreen from '../screens/help/HelpScreen';
import MyQueueScreen from '../screens/queue/MyQueueScreen';
import QueueJoinScreen from '../screens/queue/QueueJoinScreen';
import QueueLinkScreen from '../screens/queue/QueueLinkScreen';
import ReviewRequestScreen from '../screens/reviewRequest/ReviewRequestScreen';
import DeskPhoneScreen from '../screens/reception/DeskPhoneScreen';
import ReturnReminderScreen from '../screens/returnReminder/ReturnReminderScreen';
import ManageReportsScreen from '../screens/manage/analytics/ManageReportsScreen';
import ManageWeeklyDigestScreen from '../screens/manage/analytics/ManageWeeklyDigestScreen';
import ManageBillingChooseScreen from '../screens/manage/billing/ManageBillingChooseScreen';
import ManageBillingInvoiceScreen from '../screens/manage/billing/ManageBillingInvoiceScreen';
import ManageBillingInvoicesScreen from '../screens/manage/billing/ManageBillingInvoicesScreen';
import ManageBillingReportScreen from '../screens/manage/billing/ManageBillingReportScreen';
import ManageAssistantScreen from '../screens/manage/assistant/ManageAssistantScreen';
import ManageSectionsScreen from '../screens/manage/sections/ManageSectionsScreen';
import { withManageSection, withStaffSection } from '../screens/manage/sections/SectionGate';
import ManageBillingScreen from '../screens/manage/billing/ManageBillingScreen';
import ManageBookingDetailsScreen from '../screens/manage/bookings/ManageBookingDetailsScreen';
import ManageBookingsScreen from '../screens/manage/bookings/ManageBookingsScreen';
import ManageNewBookingScreen from '../screens/manage/bookings/ManageNewBookingScreen';
import ManageClientCardScreen from '../screens/manage/clients/ManageClientCardScreen';
import ManageClientsScreen from '../screens/manage/clients/ManageClientsScreen';
import ManageMessageThreadScreen from '../screens/manage/messages/ManageMessageThreadScreen';
import ManageMessagesScreen from '../screens/manage/messages/ManageMessagesScreen';
import ManageReceptionScreen from '../screens/manage/reception/ManageReceptionScreen';
import ManageReceptionTabletsScreen from '../screens/manage/reception/ManageReceptionTabletsScreen';
import ManageFinanceScreen from '../screens/manage/finance/ManageFinanceScreen';
import ManageFinanceStaffScreen from '../screens/manage/finance/ManageFinanceStaffScreen';
import ManageDaysOffLogScreen from '../screens/manageDaysOff/ManageDaysOffLogScreen';
import ManageDaysOffScreen from '../screens/manageDaysOff/ManageDaysOffScreen';
import ManageScheduleDayScreen from '../screens/manageSchedule/ManageScheduleDayScreen';
import ManageScheduleScreen from '../screens/manageSchedule/ManageScheduleScreen';
import { ManageSuppliesHistoryScreen, ManageSuppliesRoundScreen } from '../screens/manageSupplies/ManageSuppliesHistoryScreen';
import ManageSuppliesScreen from '../screens/manageSupplies/ManageSuppliesScreen';
import ManageCashReportScreen from '../screens/manage/finance/ManageCashReportScreen';
import ManageOverviewScreen from '../screens/manage/overview/ManageOverviewScreen';
import ManageRoleApplicationsScreen from '../screens/manage/roleApplications/ManageRoleApplicationsScreen';
import ManageVisitPackagePlanScreen from '../screens/manage/visitPackages/ManageVisitPackagePlanScreen';
import ManageGiftCertificatesScreen from '../screens/manage/certificates/ManageGiftCertificatesScreen';
import ManageVisitPackagesScreen from '../screens/manage/visitPackages/ManageVisitPackagesScreen';
import AuthNavigator from './AuthNavigator';
import MainNavigator from './MainNavigator';
import {
    createFlowScreenOptions,
    createNavigationHeaderTitle,
    detailStackScreenOptions,
} from './mainNavigatorConfig';
import { withSessionGate } from './SessionGate';
import { withStaffRouteGuard } from './StaffRouteGuard';
import type { RootStackParamList } from './types';

/** The root navigator these screens belong to (RootNavigator.tsx). */
type RootStack = ReturnType<typeof createNativeStackNavigator<RootStackParamList>>;

// Account screens stay registered signed out, so a deep link to them is kept: they show the
// sign-in entry until a session exists, then their content (C1). The staff guard runs after it.
const GuardedBookingDetailsScreen = withSessionGate(BookingDetailsScreen, 'booking');
const GuardedShiftsScreen = withSessionGate(withStaffRouteGuard(withStaffSection(ShiftsScreen, 'finance', { waits: false })), 'workspace');
const GuardedShiftQuickScreen = withSessionGate(withStaffRouteGuard(withStaffSection(ShiftQuickScreen, 'finance', { waits: false })), 'workspace');
const GuardedStaffScheduleScreen = withSessionGate(withStaffRouteGuard(StaffScheduleScreen), 'workspace');
const GuardedStaffDaysOffScreen = withSessionGate(withStaffRouteGuard(StaffDaysOffScreen), 'workspace');
const GuardedStaffSuppliesScreen = withSessionGate(withStaffRouteGuard(withStaffSection(StaffSuppliesScreen, 'supplies')), 'workspace');
// Business management (the website's /dashboard/services, /branches, /settings); the server checks the role.
const GuardedServicesScreen = withSessionGate(ServicesScreen, 'workspace');
const GuardedServiceEditScreen = withSessionGate(ServiceEditScreen, 'workspace');
const GuardedBranchesScreen = withSessionGate(BranchesScreen, 'workspace');
const GuardedBranchEditScreen = withSessionGate(BranchEditScreen, 'workspace');
const GuardedBranchScheduleScreen = withSessionGate(BranchScheduleScreen, 'workspace');
const GuardedBranchPromotionsScreen = withSessionGate(withManageSection(BranchPromotionsScreen, 'promotions'), 'workspace');
const GuardedBusinessSettingsScreen = withSessionGate(BusinessSettingsScreen, 'workspace');
const GuardedManageSectionsScreen = withSessionGate(ManageSectionsScreen, 'workspace');
// The business management screens (the website's /dashboard/staff/*): a session is required; the web API checks the manager role.
const GuardedManageStaffListScreen = withSessionGate(ManageStaffListScreen, 'workspace');
const GuardedManageStaffNewScreen = withSessionGate(ManageStaffNewScreen, 'workspace');
const GuardedManageStaffDetailScreen = withSessionGate(ManageStaffDetailScreen, 'workspace');
const GuardedManageStaffScheduleScreen = withSessionGate(ManageStaffScheduleScreen, 'workspace');
const GuardedManageStaffSlotsScreen = withSessionGate(ManageStaffSlotsScreen, 'workspace');
const GuardedManageStaffFinanceScreen = withSessionGate(withManageSection(ManageStaffFinanceScreen, 'finance'), 'workspace');
const GuardedManageStaffFinanceStatsScreen = withSessionGate(withManageSection(ManageStaffFinanceStatsScreen, 'finance', { past: true }), 'workspace');

const GuardedStaffCreateBookingScreen = withSessionGate(withStaffRouteGuard(StaffCreateBookingScreen), 'workspace');
const GuardedQueueLinkScreen = withSessionGate(QueueLinkScreen, 'workspace');
// The client's live queue: the app asks for the sign-in first (owner, 4 December 2026), then comes back here.
const GuardedQueueJoinScreen = withSessionGate(QueueJoinScreen, 'queue');
const GuardedMyQueueScreen = withSessionGate(MyQueueScreen, 'queue');
// «Избранное» (favorites CONTRACT §5A): the client's saved branches; the sign-in entry without a session.
const GuardedFavoritesScreen = withSessionGate(FavoritesScreen, 'cabinet');

/**
 * Screens of the website brought into the app: promotions, the business and role applications and
 * the master's own booking of a client. Signed out, the applications show their sign-in gate.
 */
function ParityStackScreens(Stack: RootStack, t: Translate) {
    const detail = (title: string, eyebrow: string): NativeStackNavigationOptions => ({
        ...detailStackScreenOptions,
        title,
        headerTitle: createNavigationHeaderTitle(title, eyebrow),
    });
    // Client screens carry a plain title, no overline above it (client design §4).
    const clientDetail = (title: string): NativeStackNavigationOptions => ({
        ...detailStackScreenOptions,
        title,
        headerTitle: createNavigationHeaderTitle(title),
    });
    return (
        <>
            <Stack.Screen
                name="Promotions"
                component={PromotionsScreen}
                options={clientDetail(t('parity.nav.promotions'))}
            />
            <Stack.Screen
                name="TopMasters"
                component={TopMastersScreen}
                options={detail(t('ratings.top.title'), t('nav.eyebrow.discovery'))}
            />
            <Stack.Screen
                name="Favorites"
                component={GuardedFavoritesScreen}
                options={clientDetail(t('favorites.title'))}
            />
            <Stack.Screen
                name="ReviewRequest"
                component={ReviewRequestScreen}
                options={detail(t('ratings.reviewRequest.metaTitle'), t('nav.eyebrow.booking'))}
            />
            <Stack.Screen
                name="ReturnReminder"
                component={ReturnReminderScreen}
                options={clientDetail(t('returnReminders.page.title'))}
            />
            <Stack.Screen
                name="QueueLink"
                component={GuardedQueueLinkScreen}
                options={detail(t('queue.title'), t('nav.eyebrow.workspace'))}
            />
            <Stack.Screen
                name="QueueJoin"
                component={GuardedQueueJoinScreen}
                options={detail(t('queue.client.join'), t('nav.eyebrow.booking'))}
            />
            <Stack.Screen
                name="MyQueue"
                component={GuardedMyQueueScreen}
                options={detail(t('queue.client.ticket.title'), t('nav.eyebrow.booking'))}
            />
            <Stack.Screen
                name="DeskPhone"
                component={DeskPhoneScreen}
                options={clientDetail(t('queue.client.join'))}
            />
            <Stack.Screen
                name="Help"
                component={HelpScreen}
                options={clientDetail(t('help.title'))}
            />
            <Stack.Screen
                name="BusinessApply"
                component={BusinessApplyScreen}
                options={detail(t('parity.nav.businessApply'), t('parity.nav.eyebrowBusiness'))}
            />
            <Stack.Screen
                name="RoleApply"
                component={RoleApplyScreen}
                options={detail(t('parity.nav.roleApply'), t('parity.nav.eyebrowBusiness'))}
            />
            <Stack.Screen
                name="RoleApplication"
                component={RoleApplicationScreen}
                options={({ route }) => detail(
                    t(route.params.mode === 'owner' ? 'parity.nav.roleApplicationOwner' : 'parity.nav.roleApplicationStaff'),
                    t('parity.nav.eyebrowBusiness'),
                )}
            />
            <Stack.Screen
                name="StaffCreateBooking"
                component={GuardedStaffCreateBookingScreen}
                options={detail(t('parity.staffBooking.title'), t('nav.eyebrow.workspace'))}
            />
        </>
    );
}

/** The business management screens (owner, admin, manager; the server checks the role). */
const MANAGE_OPS_SCREENS = [
    { name: 'ManageOverview', component: withSessionGate(ManageOverviewScreen, 'workspace'), title: 'ops.menu.overview' },
    { name: 'ManageBookings', component: withSessionGate(ManageBookingsScreen, 'workspace'), title: 'ops.menu.bookings' },
    { name: 'ManageNewBooking', component: withSessionGate(ManageNewBookingScreen, 'workspace'), title: 'ops.bookings.new' },
    { name: 'ManageBookingDetails', component: withSessionGate(ManageBookingDetailsScreen, 'workspace'), title: 'ops.bookings.details.title' },
    { name: 'ManageClients', component: withSessionGate(ManageClientsScreen, 'workspace'), title: 'clientCard.menu' },
    { name: 'ManageClientCard', component: withSessionGate(ManageClientCardScreen, 'workspace'), title: 'clientCard.title' },
    // «Сообщения»: an administrator gets here from the push as well; the server checks who may answer.
    { name: 'ManageMessages', component: withSessionGate(ManageMessagesScreen, 'workspace'), title: 'clientChat.staff.title' },
    { name: 'ManageMessageThread', component: withSessionGate(ManageMessageThreadScreen, 'workspace'), title: 'clientChat.staff.title' },
    { name: 'ManageAnalytics', component: withSessionGate(withManageSection(ManageReportsScreen, 'reports'), 'workspace'), title: 'ops.menu.reports' },
    // «Итоги недели»: the same people as «Отчёты»; the server checks the role.
    { name: 'ManageWeeklyDigest', component: withSessionGate(ManageWeeklyDigestScreen, 'workspace'), title: 'reports.digest.title' },
    { name: 'ManageFinance', component: withSessionGate(withManageSection(ManageFinanceScreen, 'finance', { past: true }), 'workspace'), title: 'ops.menu.finance' },
    { name: 'ManageCashReport', component: withSessionGate(withManageSection(ManageCashReportScreen, 'finance', { past: true }), 'workspace'), title: 'finance.cash.title' },
    { name: 'ManageFinanceStaff', component: withSessionGate(ManageFinanceStaffScreen, 'workspace'), title: 'ops.menu.financeStaff' },
    { name: 'ManageGiftCertificates', component: withSessionGate(withManageSection(ManageGiftCertificatesScreen, 'gift_certificates'), 'workspace'), title: 'certificates.title' },
    { name: 'ManageVisitPackages', component: withSessionGate(withManageSection(ManageVisitPackagesScreen, 'visit_packages'), 'workspace'), title: 'ops.menu.visitPackages' },
    { name: 'ManageVisitPackagePlan', component: withSessionGate(withManageSection(ManageVisitPackagePlanScreen, 'visit_packages', { createsNew: true }), 'workspace'), title: 'ops.menu.visitPackagePlan' },
    { name: 'ManageRoleApplications', component: withSessionGate(ManageRoleApplicationsScreen, 'workspace'), title: 'ops.menu.roleApplications' },
    // «Помощник» (AI): the server checks the role and the quota again on every call.
    { name: 'ManageAssistant', component: withSessionGate(withManageSection(ManageAssistantScreen, 'assistant'), 'workspace'), title: 'assistant.title' },
    // «Тариф»: the server checks the role (owner commands are refused to managers); never super-admin screens.
    { name: 'ManageBilling', component: withSessionGate(ManageBillingScreen, 'workspace'), title: 'billing.menu' },
    { name: 'ManageBillingChoose', component: withSessionGate(ManageBillingChooseScreen, 'workspace'), title: 'billing.nav.choose' },
    { name: 'ManageBillingInvoice', component: withSessionGate(ManageBillingInvoiceScreen, 'workspace'), title: 'billing.nav.invoice' },
    { name: 'ManageBillingInvoices', component: withSessionGate(ManageBillingInvoicesScreen, 'workspace'), title: 'billing.nav.invoices' },
    { name: 'ManageBillingReport', component: withSessionGate(ManageBillingReportScreen, 'workspace'), title: 'billing.nav.report' },
    // «Выходные команды» (day-off CONTRACT §4): the server checks the manager role; the board answers 503 while the feature is off.
    { name: 'ManageDaysOff', component: withSessionGate(ManageDaysOffScreen, 'workspace'), title: 'manageDaysOff.title' },
    { name: 'ManageDaysOffLog', component: withSessionGate(ManageDaysOffLogScreen, 'workspace'), title: 'manageDaysOff.log' },
    // «График» (schedule step 5): the server checks the role on every read and write; 503 while the model is off.
    { name: 'ManageSchedule', component: withSessionGate(ManageScheduleScreen, 'workspace'), title: 'teamSchedule.title' },
    { name: 'ManageScheduleDay', component: withSessionGate(ManageScheduleDayScreen, 'workspace'), title: 'teamSchedule.dayTitle' },
    // «Ресепшен» (docs/RECEPTION_DESK.md): the server answers «off» to everybody but the owner of a business that has it.
    { name: 'ManageReception', component: withSessionGate(ManageReceptionScreen, 'workspace'), title: 'receptionOwner.title' },
    { name: 'ManageReceptionTablets', component: withSessionGate(ManageReceptionTabletsScreen, 'workspace'), title: 'receptionOwner.settings' },
    // «Закупки» (supplies CONTRACT §3): the server checks the manager role; every route answers 503 while the feature is off.
    { name: 'ManageSupplies', component: withSessionGate(withManageSection(ManageSuppliesScreen, 'supplies'), 'workspace'), title: 'manageSupplies.title' },
    { name: 'ManageSuppliesHistory', component: withSessionGate(withManageSection(ManageSuppliesHistoryScreen, 'supplies'), 'workspace'), title: 'manageSupplies.history' },
    { name: 'ManageSuppliesRound', component: withSessionGate(withManageSection(ManageSuppliesRoundScreen, 'supplies'), 'workspace'), title: 'manageSupplies.roundScreen' },
] as const;

export const rootStackScreenOptions: NativeStackNavigationOptions =
    detailStackScreenOptions;

/** A booking step (client design §4.4): back, the step's title (no «1 / 6» overline) and «×». */
const bookingStepOptions = (title: string): NativeStackNavigationOptions =>
    createFlowScreenOptions(title, undefined, {
        headerRight: () => <BookingCancelButton />,
    });

/**
 * Registered only while nobody is signed in: opened over the screen that asked for it, and removed
 * from the stack by the sign-in itself, which returns the user to that screen.
 */
export function AuthStackScreen(Stack: RootStack) {
    return (
        <Stack.Screen
            name="Auth"
            component={AuthNavigator}
            options={{ headerShown: false, presentation: 'modal' }}
        />
    );
}

/**
 * Every screen of the app, with or without a session (Apple 5.1.1: browsing needs no account).
 * `t` comes from RootNavigator, so the titles follow the app language.
 */
export function AppStackScreens(Stack: RootStack, t: Translate) {
    return (
        <>
            <Stack.Screen
                name="Main"
                component={MainNavigator}
                options={{ headerShown: false }}
            />
            <Stack.Screen
                name="BookingDetails"
                component={GuardedBookingDetailsScreen}
                options={{
                    ...detailStackScreenOptions,
                    // Client design §4.5: «Запись», no overline.
                    title: t('cabinet.details.title'),
                    headerTitle: createNavigationHeaderTitle(t('cabinet.details.title')),
                }}
            />
            <Stack.Screen
                name="Map"
                component={MapScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('nav.map'),
                    headerTitle: createNavigationHeaderTitle(t('nav.map'), t('nav.eyebrow.discovery')),
                }}
            />
            <Stack.Screen
                name="Business"
                component={BusinessScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('nav.businessPage'),
                    // Client design §4.2: no overline; the screen sets the salon's name as the title.
                    headerTitle: createNavigationHeaderTitle(t('nav.businessPage')),
                }}
            />
            <Stack.Screen
                name="Booking"
                component={BookingScreen}
                // The flow entry: it loads the salon and replaces itself with «Время» (or the salon
                // page without services); while it loads it shows the «Время» frame.
                options={bookingStepOptions(t('booking.step.time'))}
            />
            <Stack.Screen
                name="BookingStep5Time"
                component={BookingStep5Time}
                options={bookingStepOptions(t('booking.step.time'))}
            />
            <Stack.Screen
                name="BookingStep6Confirm"
                component={BookingStep6Confirm}
                options={bookingStepOptions(t('booking.step.review'))}
            />
            <Stack.Screen
                name="BookingDone"
                component={BookingDoneScreen}
                // «Вы записаны»: no back arrow and no swipe back into the emptied flow.
                options={{ ...detailStackScreenOptions, title: '', headerBackVisible: false, gestureEnabled: false }}
            />
            <Stack.Screen
                name="Shifts"
                component={GuardedShiftsScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('nav.shifts'),
                    headerTitle: createNavigationHeaderTitle(t('nav.shifts'), t('nav.eyebrow.workspace')),
                }}
            />
            <Stack.Screen
                name="ShiftQuick"
                component={GuardedShiftQuickScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('nav.shiftQuick'),
                    headerTitle: createNavigationHeaderTitle(t('nav.shiftQuick'), t('nav.eyebrow.workspace')),
                }}
            />
            <Stack.Screen
                name="StaffSchedule"
                component={GuardedStaffScheduleScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('staff.schedule.title'),
                    headerTitle: createNavigationHeaderTitle(t('staff.schedule.title'), t('nav.eyebrow.workspace')),
                }}
            />
            <Stack.Screen
                name="StaffDaysOff"
                component={GuardedStaffDaysOffScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('staffDaysOff.title'),
                    headerTitle: createNavigationHeaderTitle(t('staffDaysOff.title'), t('nav.eyebrow.workspace')),
                }}
            />
            <Stack.Screen
                name="StaffSupplies"
                component={GuardedStaffSuppliesScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('supplies.title'),
                    headerTitle: createNavigationHeaderTitle(t('supplies.title'), t('nav.eyebrow.workspace')),
                }}
            />
            <Stack.Screen
                name="ManageServices"
                component={GuardedServicesScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('catalog.dashboard.nav.services'),
                    headerTitle: createNavigationHeaderTitle(t('catalog.dashboard.nav.services'), t('ops.menu.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageServiceEdit"
                component={GuardedServiceEditScreen}
                options={({ route }) => ({
                    ...detailStackScreenOptions,
                    title: t(route.params.serviceId ? 'catalog.services.edit.title' : 'catalog.services.form.titleNew'),
                    headerTitle: createNavigationHeaderTitle(t(route.params.serviceId ? 'catalog.services.edit.title' : 'catalog.services.form.titleNew'), t('ops.menu.eyebrow')),
                })}
            />
            <Stack.Screen
                name="ManageBranches"
                component={GuardedBranchesScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('catalog.dashboard.nav.branches'),
                    headerTitle: createNavigationHeaderTitle(t('catalog.dashboard.nav.branches'), t('ops.menu.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageBranchEdit"
                component={GuardedBranchEditScreen}
                options={({ route }) => ({
                    ...detailStackScreenOptions,
                    title: t(route.params.branchId ? 'catalog.branches.edit.title' : 'catalog.branches.new.title'),
                    headerTitle: createNavigationHeaderTitle(t(route.params.branchId ? 'catalog.branches.edit.title' : 'catalog.branches.new.title'), t('ops.menu.eyebrow')),
                })}
            />
            <Stack.Screen
                name="ManageBranchSchedule"
                component={GuardedBranchScheduleScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('catalog.branches.schedule.title'),
                    headerTitle: createNavigationHeaderTitle(t('catalog.branches.schedule.title'), t('ops.menu.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageBranchPromotions"
                component={GuardedBranchPromotionsScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('catalog.branches.promotions.title'),
                    headerTitle: createNavigationHeaderTitle(t('catalog.branches.promotions.title'), t('ops.menu.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageSettings"
                component={GuardedBusinessSettingsScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('catalog.dashboard.nav.settings'),
                    headerTitle: createNavigationHeaderTitle(t('catalog.dashboard.nav.settings'), t('ops.menu.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageSections"
                component={GuardedManageSectionsScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('sections.title'),
                    headerTitle: createNavigationHeaderTitle(t('sections.title'), t('ops.menu.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaff"
                component={GuardedManageStaffListScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.list'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.list'), t('manageStaff.nav.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaffNew"
                component={GuardedManageStaffNewScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.new'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.new'), t('manageStaff.nav.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaffDetail"
                component={GuardedManageStaffDetailScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.detail'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.detail'), t('manageStaff.nav.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaffSchedule"
                component={GuardedManageStaffScheduleScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.schedule'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.schedule'), t('manageStaff.nav.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaffSlots"
                component={GuardedManageStaffSlotsScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.slots'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.slots'), t('manageStaff.nav.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaffFinance"
                component={GuardedManageStaffFinanceScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.finance'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.finance'), t('manageStaff.nav.eyebrow')),
                }}
            />
            <Stack.Screen
                name="ManageStaffFinanceStats"
                component={GuardedManageStaffFinanceStatsScreen}
                options={{
                    ...detailStackScreenOptions,
                    title: t('manageStaff.nav.financeStats'),
                    headerTitle: createNavigationHeaderTitle(t('manageStaff.nav.financeStats'), t('manageStaff.nav.eyebrow')),
                }}
            />
            {ParityStackScreens(Stack, t)}
            {MANAGE_OPS_SCREENS.map((screen) => (
                <Stack.Screen
                    key={screen.name}
                    name={screen.name}
                    component={screen.component}
                    options={{
                        ...detailStackScreenOptions,
                        title: t(screen.title),
                        headerTitle: createNavigationHeaderTitle(t(screen.title), t('ops.menu.eyebrow')),
                    }}
                />
            ))}
        </>
    );
}
