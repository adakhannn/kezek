import type { QueueToldBy } from '@shared-client/queueBoard';
import type { DeskScreen } from '@shared-client/reception';

export type { DeskScreen, PhonePerson, PhoneState } from '@shared-client/reception';

/**
 * What the tablet of the reception and the phone of whoever stands at it are told (docs/RECEPTION_DESK.md): the phone says who has come, everything
 * else is done on the tablet. For the pages and the routes; no server code here.
 */

/** The secret of the page that shows the QR, in its memory only: what a phone opens is given to that page and to nobody else. */
export const PAGE_HEADER = 'x-desk-page';
/** The number of the client's screen. */
export const VISIT_HEADER = 'x-desk-visit';

export type DeskLocale = 'ru' | 'ky' | 'en';

/** The code in the QR, and the number next to it for the team. */
export type DoorCode = { code: string; number: number };
/** A screen somebody has opened from a phone. Of a client's name the first word only: the hall sees it. */
export type DoorOpening = { as: DeskScreen; id: string; name: string | null; locale: DeskLocale | null };
/**
 * POST /api/reception/door. `moved`: another window of this tablet shows the QR now. `over`: what the page shows has been closed elsewhere. `renew`: a new code
 * is due at once. `seen`: how many seconds ago a phone looked at the code; null: none has.
 */
export type DoorAnswer = { moved: true } | { moved: false; opened: DoorOpening | null; over: boolean; renew: boolean; seen: number | null; code: DoorCode | null };

/** GET /api/reception/visit: what the client chooses from. The prices are those of the public page of the business. */
export type VisitService = {
    id: string; name_ru: string; name_ky: string | null; name_en: string | null; duration_min: number; price_from: number | null; price_to: number | null;
};
export type VisitMaster = { id: string; name: string; service_ids: string[] };
export type DeskVisit = { name: string | null; services: VisitService[]; masters: VisitMaster[]; last_service_ids: string[] };
/** POST /api/reception/visit/join: the place, without anything about the person: the next one reads the same screen. */
export type VisitPlace = { staff_name: string | null; status: string; eta_start: string | null; people_ahead: number; booked_ahead: number; told_by: QueueToldBy | null };
