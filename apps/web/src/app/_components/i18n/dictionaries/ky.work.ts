/**
 * Жумуш кабинеттеринин кыргызча тексттери (бизнес, кызматкер, админка); ru.work.ts караңыз.
 */
import type { Translations } from '../LanguageProvider';

import { adminKy } from './admin.ky';
import { adminAccessKy } from './adminAccess.ky';
import { adminAnalyticsKy } from './adminAnalytics.ky';
import { adminBillingKy } from './adminBilling.ky';
import { adminCatalogKy } from './adminCatalog.ky';
import { adminOpsKy } from './adminOps.ky';
import { assistantKy } from './assistant.ky';
import { bookingsKy } from './bookings.ky';
import { branchesKy } from './branches.ky';
import { dashboardKy } from './dashboard.ky';
import { dashboardDaysOffKy } from './dashboardDaysOff.ky';
import { devKy } from './dev.ky';
import { financeKy } from './finance.ky';
import { forBusinessKy } from './forBusiness.ky';
import { scheduleCycleKy } from './scheduleCycle';
import { scheduleFormKy } from './scheduleForm';
import { schedulingKy } from './scheduling';
import { sectionsKy } from './sections.ky';
import { servicesKy } from './services.ky';
import { shareKy } from './share.ky';
import { staffKy } from './staff.ky';
import { staffDaysOffKy } from './staffDaysOff.ky';
import { teamScheduleKy } from './teamSchedule';
import { timeOffRequestsKy } from './timeOffRequests';

export const workKy: Translations = Object.assign(
    {},
    dashboardKy,
    assistantKy,
    staffKy,
    schedulingKy,
    scheduleFormKy,
    scheduleCycleKy,
    timeOffRequestsKy,
    teamScheduleKy,
    servicesKy,
    branchesKy,
    financeKy,
    adminKy,
    adminAccessKy,
    adminAnalyticsKy,
    adminCatalogKy,
    adminOpsKy,
    bookingsKy,
    devKy,
    sectionsKy,
    adminBillingKy,
    staffDaysOffKy,
    dashboardDaysOffKy,
    forBusinessKy,
    shareKy,
);
