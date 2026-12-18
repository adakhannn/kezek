/**
 * Русский словарь: входит в клиентский бандл каждой страницы и служит запасным для отсутствующих ключей (FE-06).
 */
import type { Translations } from '../LanguageProvider';

import { adminRu } from './admin.ru';
import { adminAccessRu } from './adminAccess.ru';
import { adminAnalyticsRu } from './adminAnalytics.ru';
import { adminBillingRu } from './adminBilling.ru';
import { adminCatalogRu } from './adminCatalog.ru';
import { adminOpsRu } from './adminOps.ru';
import { administratorsRu } from './administrators.ru';
import { apiDocsRu } from './apiDocs.ru';
import { applicationHistoryRu } from './applicationHistory';
import { assistantRu } from './assistant.ru';
import { authRu } from './auth.ru';
import { billingRu } from './billing.ru';
import { bookingRu } from './booking.ru';
import { bookingFlowRu } from './bookingFlow';
import { bookingsRu } from './bookings.ru';
import { branchClosuresRu } from './branchClosures';
import { branchesRu } from './branches.ru';
import { businessRu } from './business.ru';
import { cabinetRu } from './cabinet.ru';
import { clientAssistantRu } from './clientAssistant.ru';
import { clientQueueRu } from './clientQueue.ru';
import { clientsRu } from './clients.ru';
import { commonRu } from './common.ru';
import { dashboardRu } from './dashboard.ru';
import { dashboardDaysOffRu } from './dashboardDaysOff.ru';
import { datePickerRu } from './datePicker.ru';
import { devRu } from './dev.ru';
import { favoritesRu } from './favorites.ru';
import { financeRu } from './finance.ru';
import { footerRu } from './footer.ru';
import { headerRu } from './header.ru';
import { homeRu } from './home.ru';
import { manageSuppliesRu } from './manageSupplies.ru';
import { monthPickerRu } from './monthPicker.ru';
import { networkCheckRu } from './networkCheck.ru';
import { notificationsRu } from './notifications.ru';
import { pricingRu } from './pricing.ru';
import { promotionRu } from './promotion.ru';
import { ratingsRu } from './ratings.ru';
import { receptionRu } from './reception.ru';
import { reportsRu } from './reports.ru';
import { returnRemindersRu } from './returnReminders.ru';
import { scheduleCycleRu } from './scheduleCycle';
import { scheduleFormRu } from './scheduleForm';
import { schedulingRu } from './scheduling';
import { sectionsRu } from './sections.ru';
import { selectBusinessRu } from './selectBusiness.ru';
import { servicesRu } from './services.ru';
import { staffRu } from './staff.ru';
import { staffDaysOffRu } from './staffDaysOff.ru';
import { suppliesRu } from './supplies.ru';
import { teamScheduleRu } from './teamSchedule';
import { timeOffRequestsRu } from './timeOffRequests';
import { timeRangeRu } from './timeRange.ru';
import { visitPackagesRu } from './visitPackages.ru';
import { walkInQueueRu } from './walkInQueue.ru';

export const ru: Translations = Object.assign(
    {},
    authRu,
    bookingRu,
    bookingFlowRu,
    homeRu,
    businessRu,
    headerRu,
    dashboardRu,
    reportsRu,
    assistantRu,
    clientAssistantRu,
    staffRu,
    schedulingRu,
    scheduleFormRu,
    scheduleCycleRu,
    timeOffRequestsRu,
    teamScheduleRu,
    branchClosuresRu,
    servicesRu,
    branchesRu,
    financeRu,
    visitPackagesRu,
    adminRu,
    adminAccessRu,
    adminAnalyticsRu,
    adminCatalogRu,
    adminOpsRu,
    applicationHistoryRu,
    commonRu,
    datePickerRu,
    monthPickerRu,
    timeRangeRu,
    notificationsRu,
    bookingsRu,
    footerRu,
    cabinetRu,
    apiDocsRu,
    devRu,
    sectionsRu,
    selectBusinessRu,
    networkCheckRu,
    pricingRu,
    adminBillingRu,
    billingRu,
    ratingsRu,
    walkInQueueRu,
    clientQueueRu,
    staffDaysOffRu,
    dashboardDaysOffRu,
    suppliesRu,
    manageSuppliesRu,
    favoritesRu,
    clientsRu,
    promotionRu,
    returnRemindersRu,
    administratorsRu,
    receptionRu,
);
