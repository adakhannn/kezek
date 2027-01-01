import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import type { ShiftFinancials } from '@/lib/financeDomain/shift';
import { certificateFailure } from '@/lib/giftCertificates';
import { sectionOffFailure } from '@/lib/sections/sectionOff';
import { isConflictSqlState } from '@/lib/sqlConflict';

export type FinanceCommandClient = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{
        data: unknown;
        error: { code?: string; message?: string } | null;
    }>;
};

export function financeCommandFailure(error: { code?: string; message?: string }) {
    // The owner keeps «Финансы» off: no new or reopened shift (docs/BUSINESS_SECTIONS.md).
    const off = sectionOffFailure(error, 'finance');
    if (off) return { ok: false as const, statusCode: off.status, errorType: off.error, message: off.message, details: off.details };
    // A line paid with a certificate that was refunded since keeps its part: it cannot be deleted.
    const certificate = error.message?.startsWith('CERTIFICATE_') ? certificateFailure(error) : null;
    if (certificate) return { ok: false as const, statusCode: certificate.status, errorType: 'validation' as const, message: certificate.message };
    // A saved booking row cannot be removed or relinked (20261216090000).
    if (error.message?.includes('SHIFT_BOOKING_ROW_LOCKED')) {
        return { ok: false as const, statusCode: 409, errorType: 'validation' as const,
            message: serverStaffRu['server.staff.shiftBookingRowLocked'] };
    }
    if (error.code === '42501') {
        return { ok: false as const, statusCode: 403, errorType: 'forbidden' as const,
            message: 'Нет доступа к смене или связанным записям.' };
    }
    if (isConflictSqlState(error.code)) {
        return { ok: false as const, statusCode: 409, errorType: 'validation' as const,
            message: 'Смена изменилась. Черновик не сохранён. Сверьте его с актуальными данными перед повторной записью.' };
    }
    if (error.code === '22023' || error.code === '22P02' || error.code === '23514') {
        return { ok: false as const, statusCode: 400, errorType: 'validation' as const,
            message: 'Неверные данные смены или смена не открыта. Проверьте позиции и дату.' };
    }
    // Shift commands run with lock_timeout and statement_timeout (close: 2 s / 10 s): another command
    // holds the shift. Nothing was written, so the same request can simply be sent again.
    if (error.code === '55P03' || error.code === '57014') {
        return { ok: false as const, statusCode: 503, errorType: 'service_unavailable' as const,
            message: 'Смена сейчас занята другой операцией. Изменения не сохранены — повторите через несколько секунд.' };
    }
    return { ok: false as const, statusCode: 500, errorType: 'internal' as const,
        message: 'Не удалось сохранить финансовую операцию. Изменения не подтверждены.' };
}

export function commitShiftClose(params: {
    client: FinanceCommandClient;
    shiftId: string;
    actorId: string | null;
    revision: number;
    staff: { percent_master: number | null; percent_salon: number | null; hourly_rate: number | null };
    financials: ShiftFinancials;
    hoursWorked: number | null;
    closedAt: string;
}) {
    const { client, shiftId, actorId, revision, staff, financials, hoursWorked, closedAt } = params;
    return client.rpc('close_staff_shift_command', {
        p_shift_id: shiftId,
        p_actor_id: actorId,
        p_expected_revision: revision,
        p_expected_settings: {
            percent_master: staff.percent_master ?? null,
            percent_salon: staff.percent_salon ?? null,
            hourly_rate: staff.hourly_rate ?? null,
        },
        p_calculation: { ...financials, hoursWorked, hourlyRate: staff.hourly_rate ?? null, closedAt },
    });
}
