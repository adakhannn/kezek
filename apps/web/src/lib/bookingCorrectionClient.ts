import type { BookingCorrectionRequestDto, BookingCorrectionResultDto } from '@shared-client/types';

export type BookingCorrectionOutcome = { ok: true; data: BookingCorrectionResultDto } | { ok: false; error: string; message: string | null; retry: boolean };

/**
 * «Исправить статус» for the browser (docs/FINANCE_RULES.md): what would change, or the correction itself with `apply`. No request
 * key: the same correction sent twice finds the status already there and changes nothing.
 */
export async function postBookingCorrection(bookingId: string, body: BookingCorrectionRequestDto, signal?: AbortSignal): Promise<BookingCorrectionOutcome> {
    const response = await fetch(`/api/bookings/${bookingId}/correct-status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    const json = await response.json().catch(() => null) as { ok?: boolean; data?: BookingCorrectionResultDto; error?: string; message?: string } | null;
    if (response.ok && json?.ok && json.data) return { ok: true, data: json.data };
    // A refusal stays one however often it is asked; a busy or silent server may answer the next time.
    return { ok: false, error: json?.error ?? 'unknown', message: json?.message ?? null, retry: response.status >= 500 || response.status === 429 };
}
