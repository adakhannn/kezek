import type { NextResponse } from 'next/server';

import type { ChatClient } from '@/lib/assistant/clientAssistantQuotaService';
import { isFinalBookingFailure } from '@/lib/bookingRequestService';
import { logError } from '@/lib/log';
import { createSignedInQuickHold, type QuickHoldRequestBody } from '@/lib/quickHoldHttpService';
import { quickHoldSchema } from '@/lib/validation/bookingSchemas';

/**
 * Confirm and cancel of a client booking chat draft (docs/assistant/ASSISTANT.md §v3). The booking is created here and
 * only here, on the client's «Записаться», through the salon page's own signed-in booking command
 * (createSignedInQuickHold = POST /api/quick-hold after its HTTP checks → create_confirmed_booking with the client's
 * verified id): the horizon, the limits, notifications, created_via = 'online' and the server-side booking_success
 * (under the request's funnel session header) apply unchanged, with no second booking insert. The draft id is the
 * command's idempotency key, so a repeated confirm can only answer the same booking.
 */

type RpcError = { message?: string; code?: string } | null;
export type ClientDraftRpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: RpcError }> };

export type ClientConfirmResult =
    | { kind: 'confirmed'; bookingId: string; already: boolean }
    | { kind: 'not_found' | 'expired' | 'cancelled' | 'busy' | 'slot_taken' | 'unavailable' }
    /** The booking command answered another error (limits, horizon, validation): passed through as is. */
    | { kind: 'booking_error'; response: NextResponse };

export type ClientCancelResult = { kind: 'cancelled' | 'expired' | 'confirmed' | 'busy' | 'not_found' | 'unavailable'; bookingId?: string | null };

type Scope = { draftId: string; bizId: string; clientId: string };

type ClientPayload = {
    v: 1; kind: 'client'; branch_id: string; staff_id: string; start_at: string;
    /** The client chose no master: staff_id is the one the card names. */
    any_staff?: boolean;
    services: Array<{ service_id: string; duration_min: number }>;
    /** The booking is for someone else. */
    visitor_name?: string;
};

function isClientPayload(value: unknown): value is ClientPayload {
    const p = value as Partial<ClientPayload> | null;
    return !!p && p.v === 1 && p.kind === 'client' && typeof p.branch_id === 'string' && typeof p.staff_id === 'string'
        && typeof p.start_at === 'string' && Array.isArray(p.services) && p.services.length > 0;
}

/** The public booking command's body from a draft (as useBookingCreation sends it). Exported for tests. */
export function quickHoldInputOf(bizId: string, payload: ClientPayload): QuickHoldRequestBody | null {
    const common = {
        biz_id: bizId, branch_id: payload.branch_id, staff_id: payload.staff_id, start_at: payload.start_at,
        ...(payload.any_staff === true ? { any_staff: true } : {}),
        ...(payload.visitor_name ? { visitor_name: payload.visitor_name } : {}),
    };
    const body = payload.services.length === 1
        ? { ...common, service_id: payload.services[0].service_id }
        : {
            ...common,
            services: payload.services.map((service, index) => ({ service_id: service.service_id, duration_min: service.duration_min, order_index: index })),
        };
    const parsed = quickHoldSchema.safeParse(body);
    return parsed.success ? (parsed.data as QuickHoldRequestBody) : null;
}

async function finish(admin: ClientDraftRpc, scope: Scope, bookingId: string | null) {
    const { error } = await admin.rpc('client_assistant_finish_booking_draft', {
        p_id: scope.draftId, p_biz: scope.bizId, p_client: scope.clientId, p_booking_id: bookingId,
    });
    if (error) logError('ClientAssistantDraft', 'client_assistant_finish_booking_draft failed', { code: error.code ?? null, booked: bookingId !== null });
}

/**
 * A draft prepared before signing in becomes the client's own (20261231370000), once and only with the token of the tab
 * that prepared it. Nothing to adopt is not an error: the claim that follows answers for the draft.
 */
export async function adoptGuestDraft(params: Scope & { admin: ClientDraftRpc; guestHash: string }): Promise<void> {
    const { error } = await params.admin.rpc('client_assistant_adopt_guest_draft', {
        p_id: params.draftId, p_biz: params.bizId, p_client: params.clientId, p_guest_hash: params.guestHash,
    });
    if (error) logError('ClientAssistantDraft', 'client_assistant_adopt_guest_draft failed', { code: error.code ?? null });
}

export async function confirmClientDraft(params: Scope & {
    admin: ClientDraftRpc;
    /** The confirm request: its funnel session header goes with booking_success, as on the booking page. */
    req: Request;
    /** The number the client typed on the card after client_phone_required: the account has none. */
    clientPhone?: string;
    /** Injected in tests; the real one is the salon page's booking command. */
    book?: typeof createSignedInQuickHold;
}): Promise<ClientConfirmResult> {
    const scope: Scope = { draftId: params.draftId, bizId: params.bizId, clientId: params.clientId };
    const claim = await params.admin.rpc('client_assistant_claim_booking_draft', { p_id: scope.draftId, p_biz: scope.bizId, p_client: scope.clientId });
    if (claim.error) {
        logError('ClientAssistantDraft', 'client_assistant_claim_booking_draft failed', { code: claim.error.code ?? null });
        return { kind: 'unavailable' };
    }
    const claimed = claim.data as { outcome?: string; booking_id?: unknown; payload?: unknown } | null;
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
    const input = isClientPayload(claimed.payload) ? quickHoldInputOf(scope.bizId, claimed.payload) : null;
    if (!input) {
        await finish(params.admin, scope, null);
        return { kind: 'unavailable' };
    }

    const result = await (params.book ?? createSignedInQuickHold)(params.req, { actorId: scope.clientId, identity: { requestId: scope.draftId } },
        params.clientPhone ? { ...input, client_phone: params.clientPhone } : input);
    if (result instanceof Response) {
        // 503: a command that certainly rolled back (a SQL error) releases the draft; an unknown outcome (timeout, missing
        // result) keeps it claimed, and a later confirm repeats the same request.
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

export async function cancelClientDraft(params: Omit<Scope, 'clientId'> & { admin: ClientDraftRpc; client: ChatClient }): Promise<ClientCancelResult> {
    const { data, error } = params.client.userId !== null
        ? await params.admin.rpc('client_assistant_cancel_booking_draft', { p_id: params.draftId, p_biz: params.bizId, p_client: params.client.userId })
        : await params.admin.rpc('client_assistant_cancel_guest_draft', { p_id: params.draftId, p_biz: params.bizId, p_guest_hash: params.client.guestHash });
    if (error) {
        logError('ClientAssistantDraft', 'The booking draft could not be cancelled', { code: error.code ?? null });
        return { kind: 'unavailable' };
    }
    const outcome = data as { outcome?: string; booking_id?: unknown } | null;
    switch (outcome?.outcome) {
        case 'cancelled': case 'busy': case 'expired': case 'not_found':
            return { kind: outcome.outcome };
        case 'confirmed':
            return { kind: 'confirmed', bookingId: typeof outcome.booking_id === 'string' ? outcome.booking_id : null };
        default:
            return { kind: 'unavailable' };
    }
}
