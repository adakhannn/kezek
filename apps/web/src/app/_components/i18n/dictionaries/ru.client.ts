/**
 * Русский словарь для всех страниц: клиентские тексты и общие части. Входит в бандл каждой страницы и служит запасным
 * для отсутствующих ключей (FE-06). Что здесь должно быть, проверяет scripts/check-i18n-client.mjs.
 */
import type { Translations } from '../LanguageProvider';

import { administratorsRu } from './administrators.ru';
import { apiDocsRu } from './apiDocs.ru';
import { applicationHistoryRu } from './applicationHistory';
import { authRu } from './auth.ru';
import { billingRu } from './billing.ru';
import { bookingRu } from './booking.ru';
import { branchClosuresRu } from './branchClosures';
import { businessRu } from './business.ru';
import { cabinetRu } from './cabinet.ru';
import { clientAssistantRu } from './clientAssistant.ru';
import { clientQueueRu } from './clientQueue.ru';
import { clientsRu } from './clients.ru';
import { commonRu } from './common.ru';
import { datePickerRu } from './datePicker.ru';
import { favoritesRu } from './favorites.ru';
import { footerRu } from './footer.ru';
import { giftCertificatesRu } from './giftCertificates.ru';
import { headerRu } from './header.ru';
import { homeRu } from './home.ru';
import { manageSuppliesRu } from './manageSupplies.ru';
import { monthPickerRu } from './monthPicker.ru';
import { networkCheckRu } from './networkCheck.ru';
import { notificationsRu } from './notifications.ru';
import { packageSaleRu } from './packageSale.ru';
import { pricingRu } from './pricing.ru';
import { promotionRu } from './promotion.ru';
import { ratingsRu } from './ratings.ru';
import { receptionRu } from './reception.ru';
import { reportsRu } from './reports.ru';
import { returnRemindersRu } from './returnReminders.ru';
import { selectBusinessRu } from './selectBusiness.ru';
import { suppliesRu } from './supplies.ru';
import { timeRangeRu } from './timeRange.ru';
import { visitPackagesRu } from './visitPackages.ru';
import { walkInQueueRu } from './walkInQueue.ru';

export const clientRu: Translations = Object.assign(
    {},
    authRu,
    bookingRu,
    homeRu,
    businessRu,
    headerRu,
    reportsRu,
    clientAssistantRu,
    branchClosuresRu,
    visitPackagesRu,
    giftCertificatesRu,
    packageSaleRu,
    applicationHistoryRu,
    commonRu,
    datePickerRu,
    monthPickerRu,
    timeRangeRu,
    notificationsRu,
    footerRu,
    cabinetRu,
    apiDocsRu,
    selectBusinessRu,
    networkCheckRu,
    pricingRu,
    billingRu,
    ratingsRu,
    walkInQueueRu,
    clientQueueRu,
    suppliesRu,
    manageSuppliesRu,
    favoritesRu,
    clientsRu,
    promotionRu,
    returnRemindersRu,
    administratorsRu,
    receptionRu,
);
