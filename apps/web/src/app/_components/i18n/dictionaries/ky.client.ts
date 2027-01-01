/**
 * Бардык барактардын кыргызча тексттери (кардар бөлүгү); ru.client.ts караңыз.
 */
import type { Translations } from '../LanguageProvider';

import { administratorsKy } from './administrators.ky';
import { apiDocsKy } from './apiDocs.ky';
import { applicationHistoryKy } from './applicationHistory';
import { authKy } from './auth.ky';
import { billingKy } from './billing.ky';
import { bookingKy } from './booking.ky';
import { branchClosuresKy } from './branchClosures';
import { businessKy } from './business.ky';
import { cabinetKy } from './cabinet.ky';
import { clientAssistantKy } from './clientAssistant.ky';
import { clientQueueKy } from './clientQueue.ky';
import { clientsKy } from './clients.ky';
import { commonKy } from './common.ky';
import { datePickerKy } from './datePicker.ky';
import { favoritesKy } from './favorites.ky';
import { footerKy } from './footer.ky';
import { giftCertificatesKy } from './giftCertificates.ky';
import { headerKy } from './header.ky';
import { homeKy } from './home.ky';
import { manageSuppliesKy } from './manageSupplies.ky';
import { monthPickerKy } from './monthPicker.ky';
import { networkCheckKy } from './networkCheck.ky';
import { notificationsKy } from './notifications.ky';
import { packageSaleKy } from './packageSale.ky';
import { pricingKy } from './pricing.ky';
import { promotionKy } from './promotion.ky';
import { ratingsKy } from './ratings.ky';
import { receptionKy } from './reception.ky';
import { reportsKy } from './reports.ky';
import { returnRemindersKy } from './returnReminders.ky';
import { selectBusinessKy } from './selectBusiness.ky';
import { suppliesKy } from './supplies.ky';
import { timeRangeKy } from './timeRange.ky';
import { visitPackagesKy } from './visitPackages.ky';
import { walkInQueueKy } from './walkInQueue.ky';

export const clientKy: Translations = Object.assign(
    {},
    authKy,
    bookingKy,
    homeKy,
    businessKy,
    headerKy,
    reportsKy,
    clientAssistantKy,
    branchClosuresKy,
    visitPackagesKy,
    giftCertificatesKy,
    packageSaleKy,
    applicationHistoryKy,
    commonKy,
    datePickerKy,
    monthPickerKy,
    timeRangeKy,
    notificationsKy,
    footerKy,
    cabinetKy,
    apiDocsKy,
    selectBusinessKy,
    networkCheckKy,
    pricingKy,
    billingKy,
    ratingsKy,
    walkInQueueKy,
    clientQueueKy,
    suppliesKy,
    manageSuppliesKy,
    favoritesKy,
    clientsKy,
    promotionKy,
    returnRemindersKy,
    administratorsKy,
    receptionKy,
);
