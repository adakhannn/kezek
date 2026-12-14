import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import type { DraftPayload } from '@/lib/assistant/assistantBookingEngine';
import { createInternalBookingRequest, isFinalBookingFailure, type BookingRequestSupabasePort } from '@/lib/bookingRequestService';
import { internalBookingSchema, type InternalBookingInput } from '@/lib/internalBookingSchema';
import { logError } from '@/lib/log';

/** The dashboard's own label for a client without a name (clients.noName). */
const UNNAMED_CLIENT = clientsRu['clients.noName'];

/**
 * Confirm and cancel of an assistant booking draft (docs/assistant/ASSISTANT.md §v2). The booking is created here and
 * only here, on the human's «Записать», through the very command of the dashboard's quick booking
 * (POST /api/bookings/internal → create_internal_booking_request) with the human's verified user id as the actor:
 * slot and schedule checks, branch rules, plan limits, notifications and created_via = 'staff' apply unchanged. The
 * draft id is the command's idempotency key, so a repeated confirm can only ever answer the same booking.
 */

type RpcError = { message?: string; code?: string } | null;
export type DraftRpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: RpcError }> };

/** A new client's contact typed by the human on the card (never seen by the model): the phone and the full name to book. */
export type DraftContact = { phone: string; name?: string | null };

export type ConfirmResult =
    | { kind: 'confirmed'; bookingId: string; already: boolean }
    | { kind: 'not_found' | 'expired' | 'cancelled' | 'busy' | 'phone_required' | 'name_required' | 'slot_taken' | 'unavailable' }
    /** The booking command answered another error (validation, forbidden, limits): passed through as is. */
    | { kind: 'booking_error'; response: Response };

export type CancelResult = { kind: 'cancelled' | 'confirmed' | 'busy' | 'expired' | 'not_found' | 'unavailable'; bookingId?: string | null };

const E164 = /^\+[1-9]\d{7,14}$/;

/** A phone the booking can carry: E.164 after removing spaces, dashes and brackets; a local 0XXX XXX XXX is Kyrgyz. */
export function normalizeContactPhone(raw: string): string | null {
    let phone = raw.trim().replace(/[\s()-]/g, '');
    if (/^0\d{9}$/.test(phone)) phone = `+996${phone.slice(1)}`;
    else if (/^996\d{9}$/.test(phone)) phone = `+${phone}`;
    return E164.test(phone) ? phone : null;
}

const NAME = /^\p{L}[\p{L}\p{M}' \u2019-]*$/u;

/** A client's full name as typed on the card: letters, spaces, hyphen and apostrophe, at most 60; null when invalid. */
export function normalizeClientName(raw: string): string | null {
    const name = raw.trim().replace(/\s+/g, ' ');
    return name.length >= 1 && name.length <= 60 && NAME.test(name) ? name : null;
}

/** A guest card name that is really a phone or an e-mail (or empty) is never booked as the name. */
export function guestBookingName(name: string | null | undefined): string {
    const trimmed = name?.trim() ?? '';
    return trimmed && !/[0-9@]/.test(trimmed) ? trimmed.slice(0, 100) : UNNAMED_CLIENT;
}

/** The dashboard booking command's input from a draft: one service is 'simple', several are 'complex'. Exported for tests. */
export function bookingInputOf(bizId: string, payload: DraftPayload, contact: DraftContact | null): InternalBookingInput | null {
    let clientId: string | null = null;
    let clientName: string | null = null;
    let clientPhone: string | null = null;
    if (payload.client.kind === 'account') clientId = payload.client.account_id;
    else if (payload.client.kind === 'guest') {
        clientName = guestBookingName(payload.client.name);
        clientPhone = payload.client.phone;
    } else {
        // A new client: the full name and the phone the human confirmed on the card (as the quick desk's «Новый»); the
        // model's text is only the card's starting value.
        if (!contact?.phone || !contact.name) return null;
        clientName = contact.name;
        clientPhone = contact.phone;
    }
    const common = {
        biz_id: bizId, branch_id: payload.branch_id, staff_id: payload.staff_id, start_at: payload.start_at,
        client_id: clientId, client_name: clientName, client_phone: clientPhone,
    };
    const input = payload.services.length === 1
        ? { ...common, mode: 'simple' as const, service_id: payload.services[0].service_id, duration_min: payload.services[0].duration_min }
        : { ...common, mode: 'complex' as const, services: payload.services.map((s, index) => ({ service_id: s.service_id, duration_min: s.duration_min, order_index: index })) };
    const parsed = internalBookingSchema.safeParse(input);
    return parsed.success ? parsed.data : null;
}

function isPayload(value: unknown): value is DraftPayload {
    const p = value as Partial<DraftPayload> | null;
    return !!p && p.v === 1 && typeof p.branch_id === 'string' && typeof p.staff_id === 'string' && typeof p.start_at === 'string'
        && Array.isArray(p.services) && p.services.length > 0 && !!p.client && typeof p.client === 'object';
}

async function finish(admin: DraftRpc, scope: Scope, bookingId: string | null) {
    const { error } = await admin.rpc('assistant_finish_booking_draft', {
        p_id: scope.draftId, p_biz: scope.bizId, p_actor: scope.userId, p_booking_id: bookingId,
    });
    if (error) logError('AssistantDraft', 'assistant_finish_booking_draft failed', { code: error.code ?? null, booked: bookingId !== null });
}

type Scope = { draftId: string; bizId: string; userId: string };

export async function confirmAssistantDraft(params: Scope & {
    /** Service client: the draft functions and, as POST /api/bookings/internal, the booking command with p_actor_id. */
    admin: DraftRpc & BookingRequestSupabasePort;
    contact: DraftContact | null;
}): Promise<ConfirmResult> {
    const scope: Scope = { draftId: params.draftId, bizId: params.bizId, userId: params.userId };
    const claim = await params.admin.rpc('assistant_claim_booking_draft', {
        p_id: scope.draftId, p_biz: scope.bizId, p_actor: scope.userId, p_contact: params.contact,
    });
    if (claim.error) {
        logError('AssistantDraft', 'assistant_claim_booking_draft failed', { code: claim.error.code ?? null });
        return { kind: 'unavailable' };
    }
    const claimed = claim.data as { outcome?: string; booking_id?: unknown; payload?: unknown; contact?: unknown } | null;
    switch (claimed?.outcome) {
        case 'confirmed':
            return typeof claimed.booking_id === 'string' ? { kind: 'confirmed', bookingId: claimed.booking_id, already: true } : { kind: 'not_found' };
        case 'not_found': case 'expired': case 'cancelled': case 'busy':
            return { kind: claimed.outcome };
        case 'claimed':
            break;
        default:
            return { kind: 'unavailable' };
    }
    if (!isPayload(claimed.payload)) {
        await finish(params.admin, scope, null);
        return { kind: 'unavailable' };
    }
    const contact = (claimed.contact && typeof claimed.contact === 'object' ? claimed.contact : null) as DraftContact | null;
    const input = bookingInputOf(scope.bizId, claimed.payload, contact);
    if (!input) {
        await finish(params.admin, scope, null);
        if (claimed.payload.client.kind !== 'new') return { kind: 'unavailable' };
        return contact?.phone ? { kind: 'name_required' } : { kind: 'phone_required' };
    }

    const result = await createInternalBookingRequest(params.admin, { requestId: scope.draftId }, input, scope.userId);
    if (result instanceof Response) {
        // 503 with an unknown outcome (timeout, no result): the draft stays claimed and a later confirm repeats the same
        // request (the data-retention sweep settles it from the booking receipt otherwise). A final failure (PostgreSQL
        // answered an error, nothing was booked) releases it so the human can retry or edit.
        if (result.status === 503) {
            if (isFinalBookingFailure(result)) await finish(params.admin, scope, null);
            return { kind: 'unavailable' };
        }
        await finish(params.admin, scope, null);
        const body = await result.clone().json().catch(() => null) as { error?: string } | null;
        if (result.status === 409 && body?.error === 'booking_slot_unavailable') return { kind: 'slot_taken' };
        return { kind: 'booking_error', response: result };
    }
    await finish(params.admin, scope, result.bookingId);
    return { kind: 'confirmed', bookingId: result.bookingId, already: false };
}

export async function cancelAssistantDraft(params: Scope & { admin: DraftRpc }): Promise<CancelResult> {
    const { data, error } = await params.admin.rpc('assistant_cancel_booking_draft', {
        p_id: params.draftId, p_biz: params.bizId, p_actor: params.userId,
    });
    if (error) {
        logError('AssistantDraft', 'assistant_cancel_booking_draft failed', { code: error.code ?? null });
        return { kind: 'unavailable' };
    }
    const outcome = (data as { outcome?: string; booking_id?: unknown } | null);
    switch (outcome?.outcome) {
        case 'cancelled': case 'busy': case 'expired': case 'not_found':
            return { kind: outcome.outcome };
        case 'confirmed':
            return { kind: 'confirmed', bookingId: typeof outcome.booking_id === 'string' ? outcome.booking_id : null };
        default:
            return { kind: 'unavailable' };
    }
}
