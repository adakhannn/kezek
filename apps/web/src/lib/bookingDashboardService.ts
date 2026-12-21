import {
    confirmBookingUseCase,
    type BookingCommandsPort,
    type CancelReason,
} from '@core-domain/booking';
import { loadMasterDaySlots, type MasterDaySlotsInput } from '@shared-client/slots';

import { postInternalBooking } from '@/lib/internalBookingClient';
import { logError } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

export type DashboardSlot = {
    staff_id: string;
    branch_id: string;
    start_at: string;
    end_at: string;
};

function createDashboardBookingCommands(): BookingCommandsPort {
    return {
        async holdSlot() {
            throw new Error('holdSlot is not supported in booking dashboard actions');
        },

        // One server call confirms and queues the client's message, as in the app (audit A7): a tab closed after a
        // browser-side RPC no longer leaves the client without the confirmation.
        async confirmBooking(bookingId: string) {
            const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/confirm`, { method: 'POST' });
            if (response.ok) return;
            const payload = await response.json().catch(() => null) as { message?: unknown } | null;
            logError('BookingDashboardService', 'confirm error', { bookingId, status: response.status });
            // An empty message lets the page show its own translated text.
            throw new Error(typeof payload?.message === 'string' ? payload.message : '');
        },

        async cancelBooking() {
            throw new Error('cancelBooking goes through POST /api/bookings/[id]/cancel');
        },
    };
}

export async function confirmBooking(bookingId: string): Promise<void> {
    await confirmBookingUseCase(
        {
            commands: createDashboardBookingCommands(),
        },
        bookingId,
    );
}

/**
 * Cancels a client's booking with the reason the client will see (docs/BOOKING_CANCELLATION.md). The server records who
 * did it and queues the messages. A refusal comes with its text in the language of the page.
 */
export async function cancelBooking(bookingId: string, reason: CancelReason): Promise<{ ok: true } | { ok: false; message: string | null }> {
    const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(reason),
    });
    const payload = await response.json().catch(() => null) as { ok?: boolean; message?: unknown } | null;
    if (response.ok && payload?.ok) return { ok: true };
    return { ok: false, message: typeof payload?.message === 'string' ? payload.message : null };
}

export type CreateInternalBookingParams = {
    /** The UI translator for client-side errors (FE-10). */
    t?: (key: string, fallback: string) => string;
    bizId: string;
    branchId: string;
    serviceId: string;
    staffId: string;
    startAtISO: string;
    minutes: number;
    clientId: string | null;
    clientName: string | null;
    clientPhone: string | null;
};

export async function createInternalBooking(params: CreateInternalBookingParams): Promise<string> {
    return postInternalBooking({ mode: 'simple', biz_id: params.bizId, branch_id: params.branchId,
        staff_id: params.staffId, service_id: params.serviceId, start_at: params.startAtISO,
        duration_min: params.minutes, client_id: params.clientId, client_name: params.clientName, client_phone: params.clientPhone }, params.t);
}

export type CreateInternalComplexBookingService = {
    serviceId: string;
    durationMin: number;
    orderIndex?: number;
};

export type CreateInternalComplexBookingParams = {
    /** The UI translator for client-side errors (FE-10). */
    t?: (key: string, fallback: string) => string;
    bizId: string;
    branchId: string;
    staffId: string;
    startAtISO: string;
    services: CreateInternalComplexBookingService[];
    clientId: string | null;
    clientName: string | null;
    clientPhone: string | null;
    clientEmail?: string | null;
};

export async function createInternalComplexBooking(params: CreateInternalComplexBookingParams): Promise<string> {
    return postInternalBooking({ mode: 'complex', biz_id: params.bizId, branch_id: params.branchId,
        staff_id: params.staffId, start_at: params.startAtISO, client_id: params.clientId,
        client_name: params.clientName, client_phone: params.clientPhone, client_email: params.clientEmail ?? null,
        services: params.services.map((service, index) => ({ service_id: service.serviceId,
            duration_min: service.durationMin, order_index: service.orderIndex ?? index })) }, params.t);
}

export type GetFreeSlotsParams = { bizId: string; serviceId: string; staffId: string; day: string };

export async function getFreeSlotsForServiceDay({ bizId, serviceId, staffId, day }: GetFreeSlotsParams): Promise<DashboardSlot[]> {
    return loadDaySlots({ bizId, staffId, day, serviceIds: [serviceId] });
}

export type GetFreeSlotsComplexParams = { bizId: string; branchId: string | null; staffId: string; day: string; totalDurationMin: number };

export async function getFreeSlotsForComplexDay({ bizId, branchId, staffId, day, totalDurationMin }: GetFreeSlotsComplexParams): Promise<DashboardSlot[]> {
    return loadDaySlots({ bizId, branchId, staffId, day, serviceIds: [], durationMin: totalDurationMin });
}

async function loadDaySlots(input: MasterDaySlotsInput): Promise<DashboardSlot[]> {
    try {
        return await loadMasterDaySlots(supabase, input);
    } catch (error) {
        logError('BookingDashboardService', 'Free slots read failed', { input, error });
        throw error;
    }
}

