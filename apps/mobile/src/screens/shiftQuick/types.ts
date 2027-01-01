import type { ShiftPaymentMethod } from '../../lib/shiftLine';

export type ShiftItem = {
    id?: string;
    clientId?: string;
    clientName: string;
    serviceName: string;
    serviceAmount: number;
    consumablesAmount: number;
    bookingId?: string | null;
    createdAt?: string | null;
    note?: string | null;
    /** Wave 2a (absent in older payloads and caches): how the client paid, the tip, the promotion discount. */
    paymentMethod?: ShiftPaymentMethod;
    tipAmount?: number;
    /** Read-only: the server derives it from the booking's benefit; the salon pays it. */
    discountAmount?: number;
    /** Newer servers (R11): whose discount it is, 'package' (a discount card) or 'promotion'. */
    discountSource?: 'package' | 'promotion' | null;
    /** Fix pack (API_CONTRACT §7, read-only): the booking's benefit and the prepaid part of serviceAmount. */
    benefitKind?: 'prepaid' | 'discount_card' | 'promotion' | null;
    benefitName?: string | null;
    benefitNameKy?: string | null;
    benefitNameEn?: string | null;
    packageAmount?: number;
    /** Read-only: the gift certificate on the line and the part it pays (docs/GIFT_CERTIFICATES.md). */
    certificateId?: string | null;
    certificateAmount?: number;
};

export type TodayShift = {
    exists: boolean;
    status: 'open' | 'closed' | 'none';
    shift: {
        id: string;
        ledger_revision: number;
        shift_date: string;
        status: 'open' | 'closed';
        opened_at: string | null;
        closed_at?: string | null;
        total_amount: number;
        consumables_amount: number;
        master_share: number;
        salon_share: number;
        hours_worked: number | null;
        hourly_rate: number | null;
        guaranteed_amount: number;
        /** Wave 2a (absent in older payloads): terms frozen at open, the closed shift's top-up,
         * tips and discounts, and the forgotten-shift cron's mark. */
        percent_master?: number | null;
        percent_salon?: number | null;
        topup_amount?: number | null;
        tips_amount?: number | null;
        discount_amount?: number | null;
        auto_closed?: boolean | null;
    } | null;
    items: ShiftItem[];
};

export type ServiceNames = { name_ru: string; name_ky?: string | null; name_en?: string | null };

/** A booking's service in GET /api/staff/finance: its names, and (wave 2a) its id and catalog prices. */
export type BookingService = ServiceNames & { service_id?: string | null; price_from?: number | null; price_to?: number | null };

/** A booking of today from GET /api/staff/finance (not cancelled), for the form's quick pick. */
export type FinanceBooking = {
    id: string;
    client_name: string | null;
    client_phone: string | null;
    start_at: string;
    /** Wave 2a: the booking's catalog price over all its services (the server's booking_catalog_amount rule). */
    catalog_amount?: number | null;
    services: BookingService | BookingService[] | null;
};

export type FinanceData = {
    today: TodayShift;
    staffPercentMaster: number;
    staffPercentSalon: number;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    isDayOff: boolean;
    /** The day is free because the branch is closed (newer servers). */
    branchClosed?: boolean;
    /** Today's bookings of the master; older cached payloads may not have them. */
    bookings?: FinanceBooking[];
};

export type ShiftItemInput = Omit<ShiftItem, 'id' | 'createdAt'>;
export type ShiftLedgerSnapshot = {
    expectedShiftId: string;
    expectedRevision: number;
    items: ShiftItem[];
};
export type ShiftItemsCommand = ShiftLedgerSnapshot;
export type ShiftCloseCommand = ShiftLedgerSnapshot & { totalAmount: number; consumablesAmount: number };
export type ShiftItemEdit = {
    base: ShiftLedgerSnapshot;
    item: ShiftItemInput;
    itemId?: string;
    replacesQueuedAt?: string;
};
/** A new client sent to the server: shown in the list at once, kept as typed when the server refuses it. */
export type ShiftClientDraft = { clientId: string; base: ShiftLedgerSnapshot; item: ShiftItemInput; state: 'saving' | 'failed'; error?: string };
export type SavedShiftLedger = { shiftId: string; revision: number; items: ShiftItem[] };

export type ShiftQuickMetrics = {
    /** False when neither the shift nor the staff card gives the percent: the shares show «нет данных» (audit M17). */
    sharesKnown: boolean;
    totalAmount: number;
    totalConsumables: number;
    finalMasterShare: number;
    finalSalonShare: number;
    topupAmount: number;
    baseMasterShare: number;
    currentGuaranteed: number;
    /** Tips: 100% to the master, apart from the share. */
    totalTips: number;
    /** Promotion discounts the salon pays; the master's percent is taken from turnover + discount. */
    totalDiscount: number;
};
