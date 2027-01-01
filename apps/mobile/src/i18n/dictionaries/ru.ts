/**
 * The Russian dictionary: the source of the key type and the fallback for a key missing elsewhere.
 * A new group is added here, in ky.ts and in en.ts.
 */
import { authRu } from './auth.ru';
import { staffRu } from './staff.ru';
import { cabinetRu } from './cabinet.ru';
import { bookingRu } from './booking.ru';
import { commonRu } from './common.ru';
import { navRu } from './nav.ru';
import { pushRu } from './push.ru';
import { discoveryRu } from './discovery.ru';
import { managerRu } from './manager.ru';
import { manageCatalogRu } from './manageCatalog.ru';
import { manageStaffRu } from './manageStaff.ru';
import { parityRu } from './parity.ru';
import { manageOpsRu } from './manageOps.ru';
import { uiRu } from './ui.ru';
import { billingRu } from './billing.ru';
import { ratingsRu } from './ratings.ru';
import { queueRu } from './queue.ru';
import { financeRu } from './finance.ru';
import { financeLedgerRu } from './financeLedger.ru';
import { staffDaysOffRu } from './staffDaysOff.ru';
import { manageDaysOffRu } from './manageDaysOff.ru';
import { suppliesRu } from './supplies.ru';
import { manageSuppliesRu } from './manageSupplies.ru';
import { favoritesRu } from './favorites.ru';
import { promotionRu } from './promotion.ru';
import { returnRemindersRu } from './returnReminders.ru';
import { visitPackagesRu } from './visitPackages.ru';
import { giftCertificatesRu } from './giftCertificates.ru';
import { clientCardRu } from './clientCard.ru';
import { reportsRu } from './reports.ru';
import { assistantRu } from './assistant.ru';
import { clientAssistantRu } from './clientAssistant.ru';
import { shareRu } from './share.ru';
import { supportRu } from './support.ru';
import { helpRu } from './help.ru';
import { sectionsRu } from './sections.ru';
import { homeRu } from './home.ru';
import { bookingHistoryRu } from './bookingHistory.ru';
import { branchClosuresRu } from './branchClosures.ru';
import { teamScheduleRu } from './teamSchedule.ru';
import { timeOffRequestsRu } from './timeOffRequests.ru';
import { receptionRu } from './reception.ru';

export const ru = {
    ...authRu,
    ...staffRu,
    ...cabinetRu,
    ...bookingRu,
    ...commonRu,
    ...navRu,
    ...pushRu,
    ...discoveryRu,
    ...managerRu,
    ...manageCatalogRu,
    ...manageStaffRu,
    ...parityRu,
    ...manageOpsRu,
    ...uiRu,
    ...billingRu,
    ...ratingsRu,
    ...queueRu,
    ...financeRu,
    ...financeLedgerRu,
    ...staffDaysOffRu,
    ...manageDaysOffRu,
    ...suppliesRu,
    ...manageSuppliesRu,
    ...favoritesRu,
    ...promotionRu,
    ...returnRemindersRu,
    ...visitPackagesRu,
    ...giftCertificatesRu,
    ...clientCardRu,
    ...reportsRu,
    ...assistantRu,
    ...clientAssistantRu,
    ...shareRu,
    ...supportRu,
    ...helpRu,
    ...bookingHistoryRu,
    ...branchClosuresRu,
    ...teamScheduleRu,
    ...timeOffRequestsRu,
    ...receptionRu,
    ...sectionsRu,
    ...homeRu,
} as const;

/** Every mobile dictionary key; t() accepts only these. */
export type MobileI18nKey = keyof typeof ru;

export type Dictionary = Readonly<Record<MobileI18nKey, string>>;
