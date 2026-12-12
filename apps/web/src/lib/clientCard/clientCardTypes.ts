/**
 * Client card: the shapes of POST /api/dashboard/clients, /card (step 1) and the notes routes (step 2)
 * (docs/api/BUSINESS_WORKFLOWS.md «Клиенты бизнеса»). The website and the app read the same JSON; SQL builds it
 * (20261228090000_business_client_card.sql) and the routes pass it through.
 */

export type ClientKind = 'account' | 'guest';
export type ClientSort = 'lastVisit' | 'visits' | 'spent';
export type CardBookingStatus = 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';

export const CLIENT_SORTS: readonly ClientSort[] = ['lastVisit', 'visits', 'spent'];
export const CLIENTS_PAGE_SIZE = 30;
export const CLIENT_CARD_HISTORY_PAGE = 50;

/** «a:<user id>» for an account, «p:<E.164>» for a guest. Never put it in a URL or a log: it can hold a phone. */
export type ClientKey = string;

export type ClientListItem = {
    key: ClientKey;
    kind: ClientKind;
    name: string | null;
    phone: string | null;
    email: string | null;
    firstVisitAt: string | null;
    lastVisitAt: string | null;
    visits: number;
    noShows: number;
    cancellations: number;
    spent: number;
    activePackages: number;
};

export type ClientsPage = { total: number; items: ClientListItem[] };

export type CardBooking = {
    bookingId: string;
    startAt: string;
    endAt: string;
    status: CardBookingStatus;
    branchName: string | null;
    staffName: string | null;
    services: string[];
    /** Null without a shift line, and for a master on another master's visit (step 2: hide it, no «—»). */
    amount: number | null;
    paidByPackage: boolean;
    rating: number | null;
    shiftNote: string | null;
};

export type ClientCardPackage = {
    id: string;
    planName: string | null;
    remaining: number;
    total: number | null;
    validUntil: string | null;
};

export type ClientCard = {
    timezone: string;
    client: { key: ClientKey; kind: ClientKind; name: string | null; phone: string | null; email: string | null; firstVisitAt: string | null };
    summary: {
        lastVisitAt: string | null;
        visits: number;
        noShows: number;
        cancellations: number;
        /** Null for a master: the business's money is the owner's (step 2). */
        spent: number | null;
        favoriteStaffName: string | null;
        favoriteServiceName: string | null;
    };
    upcoming: CardBooking[];
    history: CardBooking[];
    historyTotal: number;
    packages: ClientCardPackage[];
    /** Step 2: who reads the card and what they may do. */
    viewer: ClientCardViewer;
    /** Step 2: not deleted; pinned first, then the newest (at most 200). */
    notes: ClientNote[];
};

export type ClientCardViewer = { role: 'manager' | 'staff'; canSeeMoney: boolean; canManageAllNotes: boolean };

/** A note about a client (client card step 2). Its text never goes to logs, Sentry or analytics. */
export type ClientNote = {
    id: string;
    body: string;
    pinned: boolean;
    bookingId: string | null;
    createdAt: string;
    updatedAt: string;
    edited: boolean;
    author: { name: string | null; isMe: boolean };
    canEdit: boolean;
    canDelete: boolean;
};

/** Trimmed note text: 1..1000 characters. */
export const CLIENT_NOTE_MAX_LENGTH = 1000;
/** At most this many bookings per POST /api/dashboard/clients/pinned. */
export const CLIENT_PINNED_MAX_BOOKINGS = 200;
export const CLIENT_AUDIT_PAGE = 50;

export type ClientPinnedItem = { bookingId: string; notes: { id: string; body: string }[] };

export type ClientAuditAction = 'note_created' | 'note_edited' | 'note_deleted' | 'card_anonymized';
export type ClientAuditItem = {
    action: ClientAuditAction;
    at: string;
    actorName: string | null;
    beforeBody: string | null;
    afterBody: string | null;
    beforePinned: boolean | null;
    afterPinned: boolean | null;
};
export type ClientAuditPage = { total: number; items: ClientAuditItem[] };

const ACCOUNT_KEY = /^a:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUEST_KEY = /^p:\+[1-9][0-9]{7,14}$/;

/** The shape of a client key (the server also checks that a guest phone is normalized). */
export function isClientKey(value: unknown): value is ClientKey {
    return typeof value === 'string' && (ACCOUNT_KEY.test(value) || GUEST_KEY.test(value));
}

/** The key of a booking's client, or null for a guest without a usable phone (no card). */
export function clientKeyForBooking(
    booking: { client_id?: string | null; client_phone?: string | null },
    normalizePhone: (phone: string | null | undefined) => string | null,
): ClientKey | null {
    if (booking.client_id) return `a:${booking.client_id}`;
    const phone = normalizePhone(booking.client_phone);
    return phone ? `p:${phone}` : null;
}
