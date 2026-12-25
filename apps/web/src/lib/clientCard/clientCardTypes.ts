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

/** ready: the salon sells packages now and the client has an account; account_needed: it does, but a package belongs to an account and this is a guest. */
export type ClientCardPackageSale = 'ready' | 'account_needed';

export type ClientCard = {
    timezone: string;
    client: {
        key: ClientKey;
        kind: ClientKind;
        name: string | null;
        phone: string | null;
        email: string | null;
        firstVisitAt: string | null;
        /** Step 3, managers only: «+996 *** 3456» (the deletion dialog names the last 4 digits). */
        maskedPhone?: string | null;
    };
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
    /** Whether a package can be sold from this card; read with the first page for managers, null otherwise. */
    packageSale?: ClientCardPackageSale | null;
    /** Step 2: who reads the card and what they may do. */
    viewer: ClientCardViewer;
    /** Step 2: not deleted; pinned first, then the newest (at most 200). */
    notes: ClientNote[];
    /** Step 3, managers only ([] for a master): the guest cards merged into this one. */
    merged: ClientMergedCard[];
    /** Step 3, managers only ([] for a master): «Возможно, тот же клиент», at most 5. */
    suggestions: ClientSuggestion[];
};

export type ClientMergedCard = { key: ClientKey; kind: 'guest'; maskedPhone: string | null; mergedAt: string; mergedByName: string | null };

/**
 * A card with the same name. Direction of «Склеить»: a guest goes into an account; of two guests the suggested card
 * goes into the open one (source = suggestion, target = open card); account + guest: source = the guest card.
 */
export type ClientSuggestion = {
    key: ClientKey;
    kind: ClientKind;
    name: string | null;
    maskedPhone: string | null;
    visits: number;
    lastVisitAt: string | null;
};

export type ClientCardViewer = {
    role: 'manager' | 'staff';
    canSeeMoney: boolean;
    canManageAllNotes: boolean;
    /** Step 3: owner. */
    canMerge: boolean;
    /** Step 3: owner and the card is a guest's. */
    canDeleteGuestData: boolean;
};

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

export type ClientAuditAction =
    | 'note_created'
    | 'note_edited'
    | 'note_deleted'
    | 'card_anonymized'
    | 'card_merged'
    | 'card_unmerged'
    | 'guest_data_deleted';
export type ClientAuditItem = {
    action: ClientAuditAction;
    at: string;
    actorName: string | null;
    beforeBody: string | null;
    afterBody: string | null;
    beforePinned: boolean | null;
    afterPinned: boolean | null;
    /** Step 3, card_merged / card_unmerged: the other card. */
    otherKind?: ClientKind | null;
    otherMaskedPhone?: string | null;
};

export type ClientMergeResult = { rootKey: ClientKey };
export type ClientUnmergeResult = { rootKey: ClientKey | null };
export type ClientDeleteGuestDataResult = { bookings: number; reviews: number; queue: number; notes: number };

/**
 * «Из базы» at the reception and the queue (step 3). isClient=false: a platform account found by its exact confirmed
 * phone/e-mail that is not a client of the business yet (key null, visits 0, no card to open).
 */
export type ClientLookupItem = {
    key: ClientKey | null;
    kind: ClientKind;
    name: string | null;
    phone: string | null;
    email: string | null;
    visits: number;
    lastVisitAt: string | null;
    accountId: string | null;
    isClient: boolean;
};
export const CLIENT_LOOKUP_LIMIT = 20;
/** The deleted-client marker the database writes into names (account deletion, a guest's data deletion, the 7-year job). */
export const DELETED_CLIENT_NAMES: readonly string[] = [
    // the database's own marker (not UI text): «Удалённый пользователь»
    '\u0423\u0434\u0430\u043b\u0451\u043d\u043d\u044b\u0439 \u043f\u043e\u043b\u044c\u0437\u043e\u0432\u0430\u0442\u0435\u043b\u044c',
    'Anonymized',
];

// The same markers in any case and spacing, «е» for «ё», and the spellings the app also recognises
// («Удаленный клиент», «Anonymised», «Deleted user/client»).
const DELETED_CLIENT_NAME = /^(удал[её]нный (пользователь|клиент)|anonymi[sz]ed|deleted (user|client))$/;

export function isDeletedClientName(name: string | null | undefined): boolean {
    if (typeof name !== 'string') return false;
    const normalized = name.trim().replace(/\s+/g, ' ').toLowerCase();
    return DELETED_CLIENT_NAMES.includes(name.trim()) || DELETED_CLIENT_NAME.test(normalized);
}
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

/** «Загрузить из файла» (20261231580000): at most this many rows a request, a name up to this length. */
export { CLIENT_IMPORT_MAX_ROWS, CLIENT_IMPORT_NAME_MAX, type ClientImportResult, type ClientImportRow } from '@shared-client/clientImport';
