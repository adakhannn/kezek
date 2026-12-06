import type { PreliminaryFigures } from '../../components/PreliminaryStatsBlock';

export type ShiftItem = {
    id: string;
    client_name: string;
    service_name: string;
    service_amount: number;
    consumables_amount: number;
    note: string | null;
    booking_id: string | null;
    created_at: string | null;
    /** Wave 2a (absent in older payloads). */
    discount_amount?: number | null;
    tip_amount?: number | null;
    payment_method?: string | null;
};

export type Shift = {
    id: string;
    shift_date: string;
    status: 'open' | 'closed';
    opened_at: string | null;
    closed_at: string | null;
    total_amount: number;
    consumables_amount: number;
    base_master_share: number;
    base_salon_share: number;
    master_share: number;
    salon_share: number;
    late_minutes: number;
    hours_worked: number | null;
    hourly_rate: number | null;
    guaranteed_amount: number;
    /** Wave 2a (absent in older payloads): the salon's top-up to the minimum, tips, discounts, the cron's mark. */
    topup_amount?: number | null;
    tips_amount?: number | null;
    discount_amount?: number | null;
    auto_closed?: boolean | null;
    items: ShiftItem[];
};

export type ShiftStats = {
    period: 'day' | 'month' | 'year';
    dateFrom: string;
    dateTo: string;
    staffName: string;
    shiftsCount: number;
    openShiftsCount: number;
    closedShiftsCount: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    totalClients: number;
    totalBaseMasterShare?: number;
    totalBaseSalonShare?: number;
    totalGuaranteedAmount?: number;
    hasGuaranteedPayment?: boolean;
    /** Wave 2a (absent from an older server): totals count closed shifts only; open ones come apart. */
    totalTips?: number;
    totalTopupAmount?: number;
    preliminary?: PreliminaryFigures | null;
    shifts: Shift[];
};

export type StaffInfo = {
    id: string;
    full_name: string;
    business?: { tz?: string | null } | null;
};
