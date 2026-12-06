export type Period = 'day' | 'month' | 'year';

/** Open shifts computed as if closed now («предварительно»): never part of the totals. */
export type FinancePreliminary = {
    shifts: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalTips: number;
    totalTopup: number;
    totalLateMinutes?: number;
};

export type StaffStat = {
    staffId: string;
    staffName: string;
    isActive: boolean;
    shiftsCount: number;
    openShiftsCount: number;
    closedShiftsCount: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    totalTips?: number;
    totalTopup?: number;
    preliminary?: FinancePreliminary;
};

export type TotalStats = {
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    totalShifts: number;
    totalOpenShifts: number;
    totalClosedShifts: number;
    totalTips?: number;
    totalTopup?: number;
    preliminary?: FinancePreliminary;
};

export type BranchOption = {
    id: string;
    name: string;
};
