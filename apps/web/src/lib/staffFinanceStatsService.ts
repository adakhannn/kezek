import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from '@core-domain/finance/defaults';
import { calculateTopupAmount } from '@core-domain/finance/guarantee';
import { isShiftPaymentMethod } from '@core-domain/finance/items';
import { sumMoney } from '@core-domain/finance/money';
import { calculateBaseShares } from '@core-domain/finance/shares';

import { publicErrorMessage } from '@/lib/apiErrorHandler';
import { readDiscountSources, withDiscountSource } from '@/lib/finance/discountSource';
import { previewOpenShift } from '@/lib/finance/openShiftPreview';
import { readFinanceReport, readFinanceReportToday, type FinanceReport, type ReportClient } from '@/lib/finance/reportSnapshot';
import type { StaffFinanceStatsPeriod, StaffFinanceStatsShiftItem } from '@/lib/finance/types';
import { logDebug, logError } from '@/lib/log';

type StaffFinanceStatsClient = ReportClient;

type StaffFinanceStatsShiftRow = {
    ledger_revision: number; timezone: string; day_start: string; day_end: string; day_hours: number;
    id: string;
    shift_date: string;
    status: 'open' | 'closed';
    opened_at: string | null;
    closed_at: string | null;
    percent_master?: number | null;
    percent_salon?: number | null;
    master_share?: number | null;
    salon_share?: number | null;
    late_minutes?: number | null;
    hours_worked?: number | null;
    hourly_rate?: number | null;
    guaranteed_amount?: number | null;
    total_amount?: number | null;
    consumables_amount?: number | null;
    topup_amount?: number | null;
    discount_amount?: number | null;
    tips_amount?: number | null;
    terms_frozen_at?: string | null;
    auto_closed?: boolean | null;
    staff?: {
        hourly_rate?: number | null;
        percent_master?: number | null;
        percent_salon?: number | null;
    } | null;
};

type StaffFinanceStatsContext = {
    req: Request;
    admin: StaffFinanceStatsClient;
    bizId: string;
    staffId: string;
    staff: {
        full_name: string | null;
    };
};

type StaffFinanceStatsFailure = {
    ok: false;
    status: 400 | 500;
    error: 'validation' | 'internal';
    message: string;
};

type StaffFinanceStatsSuccess = {
    ok: true;
    stats: Record<string, unknown>;
};

export type StaffFinanceStatsResult = StaffFinanceStatsFailure | StaffFinanceStatsSuccess;

export async function runStaffFinanceStats({
    req,
    admin,
    bizId,
    staffId,
    staff,
}: StaffFinanceStatsContext): Promise<StaffFinanceStatsResult> {
    let defaultDate: string | undefined;
    if (!new URL(req.url).searchParams.get('date')) {
        try { defaultDate = await readFinanceReportToday(admin, bizId); }
        catch (error) {
            logError('StaffFinanceStats', 'Failed to read the finance report calendar', error);
            return { ok: false, status: 500, error: 'internal', message: 'Не удалось получить бизнес-календарь отчёта' };
        }
    }
    const parsed = parseStatsRequest(req, defaultDate);
    if (!parsed.ok) {
        return parsed;
    }

    const { period, date, dateFrom, dateTo } = parsed;

    logDebug('StaffFinanceStats', 'Loading shifts', {
        staffId,
        bizId,
        dateFrom,
        dateTo,
        period,
        date,
    });

    let report: FinanceReport;
    try {
        report = await readFinanceReport(admin, { bizId, staffId, dateFrom, dateTo });
        if (report.shifts.some(row => !Number.isSafeInteger(row.ledger_revision) || typeof row.timezone !== 'string' ||
            !Number.isFinite(row.day_hours) || !Number.isFinite(Date.parse(row.day_start ?? '')) || !Number.isFinite(Date.parse(row.day_end ?? '')))) throw new Error('Неполная версия или календарь финансовой смены');
    }
    catch (error) {
        logError('StaffFinanceStats', 'Failed to read complete shift snapshot', error);
        return { ok: false, status: 500, error: 'internal', message: publicErrorMessage(error, 'Не удалось получить финансовую статистику') };
    }
    const finalShifts = report.shifts;
    // R11: a discounted line says whose discount it is (discount_source, optional).
    const discountSources = await readDiscountSources(admin, bizId, finalShifts.flatMap((shift) => shift.items));
    const shiftItemsMap: Record<string, StaffFinanceStatsShiftItem[]> = Object.fromEntries(finalShifts.map(shift => [shift.id, withDiscountSource(shift.items, discountSources)]));

    const mappedShifts = finalShifts.map((shift) => mapShiftForStats({ shift, shiftItemsMap }));

    const stats = {
        period,
        dateFrom,
        dateTo,
        staffName: staff.full_name,
        shiftsCount: finalShifts.length,
        openShiftsCount: finalShifts.filter((shift) => shift.status === 'open').length,
        closedShiftsCount: finalShifts.filter((shift) => shift.status === 'closed').length,
        totalAmount: 0,
        totalMaster: 0,
        totalSalon: 0,
        totalConsumables: 0,
        totalLateMinutes: 0,
        totalClients: Object.values(shiftItemsMap).reduce((sum, items) => sum + items.length, 0),
        totalBaseMasterShare: 0,
        totalBaseSalonShare: 0,
        totalGuaranteedAmount: 0,
        totalTopupAmount: 0,
        totalTips: 0,
        preliminary: { shifts: 0, totalAmount: 0, totalMaster: 0, totalSalon: 0, totalConsumables: 0, totalTips: 0, totalTopup: 0 },
        hasGuaranteedPayment: false,
        shifts: mappedShifts,
    };

    // Money is summed in tyiyn: float sums left 1898.1999999999998 on the page. The totals are the closed
    // shifts; open ones are «предварительно» (FINANCE_RULES), summed apart in stats.preliminary.
    const closed = mappedShifts.filter((shift) => shift.status === 'closed');
    const open = mappedShifts.filter((shift) => shift.status === 'open');
    stats.totalAmount = sumMoney(closed.map((shift) => shift.total_amount));
    stats.totalMaster = sumMoney(closed.map((shift) => shift.master_share));
    stats.totalSalon = sumMoney(closed.map((shift) => shift.salon_share));
    stats.totalConsumables = sumMoney(closed.map((shift) => shift.consumables_amount));
    stats.totalTips = sumMoney(closed.map((shift) => shift.tips_amount));
    stats.totalBaseMasterShare = sumMoney(closed.map((shift) => shift.base_master_share));
    stats.totalBaseSalonShare = sumMoney(closed.map((shift) => shift.base_salon_share));
    stats.totalGuaranteedAmount = sumMoney(closed.map((shift) => shift.guaranteed_amount));
    stats.totalTopupAmount = sumMoney(closed.map((shift) => shift.topup_amount));
    for (const shift of closed) {
        stats.totalLateMinutes += shift.late_minutes;
        stats.hasGuaranteedPayment ||= shift.topup_amount > 0;
    }
    stats.preliminary = {
        shifts: open.length,
        totalAmount: sumMoney(open.map((shift) => shift.total_amount)),
        totalMaster: sumMoney(open.map((shift) => shift.master_share)),
        totalSalon: sumMoney(open.map((shift) => shift.salon_share)),
        totalConsumables: sumMoney(open.map((shift) => shift.consumables_amount)),
        totalTips: sumMoney(open.map((shift) => shift.tips_amount)),
        totalTopup: sumMoney(open.map((shift) => shift.topup_amount)),
    };

    return {
        ok: true,
        stats,
    };
}

function parseStatsRequest(req: Request, defaultDate?: string):
    | (StaffFinanceStatsFailure & { ok: false })
    | {
          ok: true;
          period: StaffFinanceStatsPeriod;
          date: string;
          dateFrom: string;
          dateTo: string;
      } {
    const { searchParams } = new URL(req.url);
    const period = normalizePeriod(searchParams.get('period'));
    const dateParam = searchParams.get('date');
    const date = dateParam ? validatePeriodDate(period, dateParam) : defaultDate ?? validationFailure('Нет даты бизнес-календаря');

    if (typeof date !== 'string') {
        return date;
    }

    if (period === 'day') {
        return { ok: true, period, date, dateFrom: date, dateTo: date };
    }

    if (period === 'month') {
        const [year, month] = date.split('-');
        const lastDay = new Date(Number(year), Number(month), 0).getDate();
        return {
            ok: true,
            period,
            date,
            dateFrom: `${year}-${month}-01`,
            dateTo: `${year}-${month}-${String(lastDay).padStart(2, '0')}`,
        };
    }

    const year = date.split('-')[0];
    return {
        ok: true,
        period,
        date,
        dateFrom: `${year}-01-01`,
        dateTo: `${year}-12-31`,
    };
}

function normalizePeriod(value: string | null): StaffFinanceStatsPeriod {
    return value === 'month' || value === 'year' ? value : 'day';
}

function validatePeriodDate(
    period: StaffFinanceStatsPeriod,
    dateParam: string,
): string | StaffFinanceStatsFailure {
    if (period === 'day') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
            return validationFailure('Неверный формат даты. Ожидается YYYY-MM-DD для периода "день"');
        }

        const [year, month, day] = dateParam.split('-').map(Number);
        if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
            return validationFailure('Неверные значения даты');
        }

        if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
            return validationFailure('Дата вне допустимого диапазона');
        }

        const testDate = new Date(year, month - 1, day);
        if (
            testDate.getFullYear() !== year ||
            testDate.getMonth() !== month - 1 ||
            testDate.getDate() !== day
        ) {
            return validationFailure('Неверная дата (например, 30 февраля)');
        }

        return dateParam;
    }

    if (period === 'month') {
        if (!/^\d{4}-\d{2}$/.test(dateParam)) {
            return validationFailure('Неверный формат даты. Ожидается YYYY-MM для периода "месяц"');
        }

        const [year, month] = dateParam.split('-').map(Number);
        if (!Number.isFinite(year) || !Number.isFinite(month)) {
            return validationFailure('Неверные значения месяца');
        }

        if (year < 1900 || year > 2100 || month < 1 || month > 12) {
            return validationFailure('Месяц вне допустимого диапазона');
        }

        return dateParam;
    }

    if (!/^\d{4}$/.test(dateParam)) {
        return validationFailure('Неверный формат даты. Ожидается YYYY для периода "год"');
    }

    const year = Number(dateParam);
    if (!Number.isFinite(year)) {
        return validationFailure('Неверное значение года');
    }

    if (year < 1900 || year > 2100) {
        return validationFailure('Год вне допустимого диапазона');
    }

    return dateParam;
}

function validationFailure(message: string): StaffFinanceStatsFailure {
    return {
        ok: false,
        status: 400,
        error: 'validation',
        message,
    };
}

function mapShiftForStats({
    shift,
    shiftItemsMap,
}: {
    shift: StaffFinanceStatsShiftRow;
    shiftItemsMap: Record<string, StaffFinanceStatsShiftItem[]>;
}) {
    const shiftItems = shiftItemsMap[shift.id] || [];
    const isOpen = shift.status === 'open';
    // An open shift is computed as if closed now, with the same core-domain formula as the close and the
    // shift's own terms (frozen at open); a closed shift shows what the close stored.
    const preview = isOpen ? previewOpenShift({ ...shift, items: shiftItems }, shift.staff) : null;
    const totalAmount = preview ? preview.totalAmount : Number(shift.total_amount ?? sumMoney(shiftItems.map((item) => item.service_amount)));
    const consumables = preview ? preview.totalConsumables : Number(shift.consumables_amount ?? sumMoney(shiftItems.map((item) => item.consumables_amount)));
    const discount = preview ? preview.totalDiscount : Number(shift.discount_amount ?? sumMoney(shiftItems.map((item) => item.discount_amount)));
    const base = preview
        ? { masterShare: preview.baseMasterShare, salonShare: preview.baseSalonShare }
        : calculateBaseShares(totalAmount, consumables, Number(shift.percent_master ?? DEFAULT_PERCENT_MASTER), Number(shift.percent_salon ?? DEFAULT_PERCENT_SALON), discount);
    const hourlyRate = shift.hourly_rate == null ? (preview && shift.staff?.hourly_rate != null && !shift.terms_frozen_at ? Number(shift.staff.hourly_rate) : null) : Number(shift.hourly_rate);

    return {
        id: shift.id,
        ledger_revision: shift.ledger_revision, timezone: shift.timezone, day_hours: shift.day_hours,
        shift_date: shift.shift_date,
        status: shift.status,
        opened_at: shift.opened_at,
        closed_at: shift.closed_at,
        total_amount: totalAmount,
        consumables_amount: consumables,
        discount_amount: discount,
        tips_amount: preview ? preview.totalTips : Number(shift.tips_amount ?? sumMoney(shiftItems.map((item) => item.tip_amount))),
        base_master_share: base.masterShare,
        base_salon_share: base.salonShare,
        master_share: preview ? preview.finalMasterShare : Number(shift.master_share ?? 0),
        salon_share: preview ? preview.finalSalonShare : Number(shift.salon_share ?? 0),
        late_minutes: Number(shift.late_minutes ?? 0),
        hours_worked: preview ? preview.hoursWorked : shift.hours_worked == null ? null : Number(shift.hours_worked),
        hourly_rate: hourlyRate,
        guaranteed_amount: preview ? preview.guaranteedAmount : Number(shift.guaranteed_amount ?? 0),
        // An old closed shift without a stored top-up: the guarantee above the base share.
        topup_amount: preview ? preview.topupAmount : shift.topup_amount != null ? Number(shift.topup_amount)
            : calculateTopupAmount(Number(shift.guaranteed_amount ?? 0), base.masterShare),
        auto_closed: shift.auto_closed === true,
        items: shiftItems.map((item) => ({
            id: item.id,
            client_name: item.client_name || '',
            service_name: item.service_name || '',
            service_amount: item.service_amount,
            consumables_amount: item.consumables_amount,
            discount_amount: Number(item.discount_amount ?? 0),
            ...(item.discount_source ? { discount_source: item.discount_source } : {}),
            ...(item.benefit_kind
                ? { benefit_kind: item.benefit_kind, benefit_name: item.benefit_name ?? null, benefit_name_ky: item.benefit_name_ky ?? null, benefit_name_en: item.benefit_name_en ?? null }
                : {}),
            package_amount: Number(item.package_amount ?? 0),
            certificate_amount: Number(item.certificate_amount ?? 0),
            tip_amount: Number(item.tip_amount ?? 0),
            payment_method: isShiftPaymentMethod(item.payment_method) ? item.payment_method : 'cash',
            note: item.note || null,
            booking_id: item.booking_id || null,
            created_at: item.created_at ?? null,
        })),
    };
}
