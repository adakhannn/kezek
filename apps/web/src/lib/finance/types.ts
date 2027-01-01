/**
 * Shared types for staff finance statistics (dashboard).
 *
 * These types intentionally mirror the API payload shape (snake_case),
 * because the stats endpoints return raw DB-like fields to the client.
 */

export type StaffFinanceStatsPeriod = 'day' | 'month' | 'year';

export type StaffFinanceStatsShiftItem = {
    id: string;
    client_name: string;
    service_name: string;
    service_amount: number;
    consumables_amount: number;
    note: string | null;
    booking_id: string | null;
    created_at: string | null;
    /** 20261216090000: promotion/package benefit, tip (100% to the master) and payment method. */
    discount_amount?: number | null;
    tip_amount?: number | null;
    payment_method?: string | null;
    /** Promotions fix pack R11: whose discount it is; present only on discounted lines whose booking was read. */
    discount_source?: 'package' | 'promotion';
    /** Visit packages fix pack: the booking's benefit for the line label (absent without one). */
    benefit_kind?: 'prepaid' | 'discount_card' | 'promotion';
    benefit_name?: string | null;
    benefit_name_ky?: string | null;
    benefit_name_en?: string | null;
    /** The prepaid part of service_amount (paid from a package); 0 otherwise. */
    package_amount?: number;
    /** The part a gift certificate paid. */
    certificate_amount?: number | null;
};

export type StaffFinanceStatsShift = {
    ledger_revision: number; timezone: string; day_hours: number;
    id: string;
    shift_date: string;
    status: 'open' | 'closed';
    opened_at: string | null;
    closed_at: string | null;
    total_amount: number;
    consumables_amount: number;
    master_share: number;
    salon_share: number;
    base_master_share?: number;
    base_salon_share?: number;
    late_minutes: number;
    hours_worked: number | null;
    hourly_rate: number | null;
    guaranteed_amount: number;
    topup_amount?: number;
    /** Tips of the lines: 100% to the master, apart from master_share. */
    tips_amount?: number;
    discount_amount?: number;
    /** Closed by the forgotten-shift cron: «Закрыта автоматически — проверьте часы». */
    auto_closed?: boolean;
    items: StaffFinanceStatsShiftItem[];
};

export type StaffFinanceStatsPayload = {
    period: StaffFinanceStatsPeriod;
    dateFrom: string;
    dateTo: string;
    staffName: string | null;
    shiftsCount: number;
    openShiftsCount: number;
    closedShiftsCount: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    totalClients: number;
    totalBaseMasterShare: number;
    totalBaseSalonShare: number;
    totalGuaranteedAmount: number;
    totalTopupAmount?: number;
    /** Tips of the closed shifts: 100% to the master, outside the turnover. */
    totalTips?: number;
    /** Open shifts computed as if closed now («предварительно»): not in the totals above. */
    preliminary?: {
        shifts: number; totalAmount: number; totalMaster: number; totalSalon: number;
        totalConsumables: number; totalTips: number; totalTopup: number;
    };
    hasGuaranteedPayment: boolean;
    shifts: StaffFinanceStatsShift[];
};

export type StaffFinanceStatsResponse =
    | { ok: true; stats: StaffFinanceStatsPayload }
    | { ok: false; error: string };

