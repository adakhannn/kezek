/**
 * Кыргызский словарь: грузится только для кыргызских страниц - из серверного layout или при смене языка (FE-06).
 */
import type { Translations } from '../LanguageProvider';

import { adminKy } from './admin.ky';
import { adminAccessKy } from './adminAccess.ky';
import { adminAnalyticsKy } from './adminAnalytics.ky';
import { adminBillingKy } from './adminBilling.ky';
import { adminCatalogKy } from './adminCatalog.ky';
import { adminOpsKy } from './adminOps.ky';
import { administratorsKy } from './administrators.ky';
import { apiDocsKy } from './apiDocs.ky';
import { applicationHistoryKy } from './applicationHistory';
import { assistantKy } from './assistant.ky';
import { authKy } from './auth.ky';
import { billingKy } from './billing.ky';
import { bookingKy } from './booking.ky';
import { bookingFlowKy } from './bookingFlow';
import { bookingsKy } from './bookings.ky';
import { branchClosuresKy } from './branchClosures';
import { branchesKy } from './branches.ky';
import { businessKy } from './business.ky';
import { cabinetKy } from './cabinet.ky';
import { clientAssistantKy } from './clientAssistant.ky';
import { clientQueueKy } from './clientQueue.ky';
import { clientsKy } from './clients.ky';
import { commonKy } from './common.ky';
import { dashboardKy } from './dashboard.ky';
import { dashboardDaysOffKy } from './dashboardDaysOff.ky';
import { datePickerKy } from './datePicker.ky';
import { devKy } from './dev.ky';
import { favoritesKy } from './favorites.ky';
import { financeKy } from './finance.ky';
import { footerKy } from './footer.ky';
import { headerKy } from './header.ky';
import { homeKy } from './home.ky';
import { manageSuppliesKy } from './manageSupplies.ky';
import { monthPickerKy } from './monthPicker.ky';
import { networkCheckKy } from './networkCheck.ky';
import { notificationsKy } from './notifications.ky';
import { pricingKy } from './pricing.ky';
import { promotionKy } from './promotion.ky';
import { ratingsKy } from './ratings.ky';
import { receptionKy } from './reception.ky';
import { reportsKy } from './reports.ky';
import { returnRemindersKy } from './returnReminders.ky';
import { scheduleCycleKy } from './scheduleCycle';
import { scheduleFormKy } from './scheduleForm';
import { schedulingKy } from './scheduling';
import { sectionsKy } from './sections.ky';
import { selectBusinessKy } from './selectBusiness.ky';
import { servicesKy } from './services.ky';
import { staffKy } from './staff.ky';
import { staffDaysOffKy } from './staffDaysOff.ky';
import { suppliesKy } from './supplies.ky';
import { teamScheduleKy } from './teamSchedule';
import { timeOffRequestsKy } from './timeOffRequests';
import { timeRangeKy } from './timeRange.ky';
import { visitPackagesKy } from './visitPackages.ky';
import { walkInQueueKy } from './walkInQueue.ky';

export const ky: Translations = Object.assign(
    {},
    authKy,
    bookingKy,
    bookingFlowKy,
    homeKy,
    businessKy,
    headerKy,
    dashboardKy,
    reportsKy,
    assistantKy,
    clientAssistantKy,
    staffKy,
    schedulingKy,
    scheduleFormKy,
    scheduleCycleKy,
    timeOffRequestsKy,
    teamScheduleKy,
    branchClosuresKy,
    servicesKy,
    branchesKy,
    financeKy,
    visitPackagesKy,
    adminKy,
    adminAccessKy,
    adminAnalyticsKy,
    adminCatalogKy,
    adminOpsKy,
    applicationHistoryKy,
    commonKy,
    datePickerKy,
    monthPickerKy,
    timeRangeKy,
    notificationsKy,
    bookingsKy,
    footerKy,
    cabinetKy,
    apiDocsKy,
    devKy,
    sectionsKy,
    selectBusinessKy,
    networkCheckKy,
    pricingKy,
    adminBillingKy,
    billingKy,
    ratingsKy,
    walkInQueueKy,
    clientQueueKy,
    staffDaysOffKy,
    dashboardDaysOffKy,
    suppliesKy,
    manageSuppliesKy,
    favoritesKy,
    clientsKy,
    promotionKy,
    returnRemindersKy,
    administratorsKy,
    receptionKy,
);
