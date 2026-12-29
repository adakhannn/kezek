/**
 * Русские тексты рабочих кабинетов (бизнес, сотрудник, админка): приходят только с их страницами, через WorkTexts.
 */
import type { Translations } from '../LanguageProvider';

import { adminRu } from './admin.ru';
import { adminAccessRu } from './adminAccess.ru';
import { adminAnalyticsRu } from './adminAnalytics.ru';
import { adminBillingRu } from './adminBilling.ru';
import { adminCatalogRu } from './adminCatalog.ru';
import { adminOpsRu } from './adminOps.ru';
import { assistantRu } from './assistant.ru';
import { bookingsRu } from './bookings.ru';
import { branchesRu } from './branches.ru';
import { dashboardRu } from './dashboard.ru';
import { dashboardDaysOffRu } from './dashboardDaysOff.ru';
import { devRu } from './dev.ru';
import { financeRu } from './finance.ru';
import { forBusinessRu } from './forBusiness.ru';
import { scheduleCycleRu } from './scheduleCycle';
import { scheduleFormRu } from './scheduleForm';
import { schedulingRu } from './scheduling';
import { sectionsRu } from './sections.ru';
import { servicesRu } from './services.ru';
import { shareRu } from './share.ru';
import { staffRu } from './staff.ru';
import { staffDaysOffRu } from './staffDaysOff.ru';
import { teamScheduleRu } from './teamSchedule';
import { timeOffRequestsRu } from './timeOffRequests';

export const workRu: Translations = Object.assign(
    {},
    dashboardRu,
    assistantRu,
    staffRu,
    schedulingRu,
    scheduleFormRu,
    scheduleCycleRu,
    timeOffRequestsRu,
    teamScheduleRu,
    servicesRu,
    branchesRu,
    financeRu,
    adminRu,
    adminAccessRu,
    adminAnalyticsRu,
    adminCatalogRu,
    adminOpsRu,
    bookingsRu,
    devRu,
    sectionsRu,
    adminBillingRu,
    staffDaysOffRu,
    dashboardDaysOffRu,
    forBusinessRu,
    shareRu,
);
