/**
 * English texts of the work cabinets (business, staff, admin); see ru.work.ts.
 */
import type { Translations } from '../LanguageProvider';

import { adminEn } from './admin.en';
import { adminAccessEn } from './adminAccess.en';
import { adminAnalyticsEn } from './adminAnalytics.en';
import { adminBillingEn } from './adminBilling.en';
import { adminCatalogEn } from './adminCatalog.en';
import { adminOpsEn } from './adminOps.en';
import { assistantEn } from './assistant.en';
import { bookingsEn } from './bookings.en';
import { branchesEn } from './branches.en';
import { dashboardEn } from './dashboard.en';
import { dashboardDaysOffEn } from './dashboardDaysOff.en';
import { devEn } from './dev.en';
import { financeEn } from './finance.en';
import { forBusinessEn } from './forBusiness.en';
import { scheduleCycleEn } from './scheduleCycle';
import { scheduleFormEn } from './scheduleForm';
import { schedulingEn } from './scheduling';
import { sectionsEn } from './sections.en';
import { servicesEn } from './services.en';
import { shareEn } from './share.en';
import { staffEn } from './staff.en';
import { staffDaysOffEn } from './staffDaysOff.en';
import { teamScheduleEn } from './teamSchedule';
import { timeOffRequestsEn } from './timeOffRequests';

export const workEn: Translations = Object.assign(
    {},
    dashboardEn,
    assistantEn,
    staffEn,
    schedulingEn,
    scheduleFormEn,
    scheduleCycleEn,
    timeOffRequestsEn,
    teamScheduleEn,
    servicesEn,
    branchesEn,
    financeEn,
    adminEn,
    adminAccessEn,
    adminAnalyticsEn,
    adminCatalogEn,
    adminOpsEn,
    bookingsEn,
    devEn,
    sectionsEn,
    adminBillingEn,
    staffDaysOffEn,
    dashboardDaysOffEn,
    forBusinessEn,
    shareEn,
);
