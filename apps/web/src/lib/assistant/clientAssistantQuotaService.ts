import { logError } from '@/lib/log';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The salon side of the client booking chat (20261231100000_client_assistant.sql): the opt-in, the monthly message quota
 * and cost cap per tariff (a ledger of its own, client_assistant_usage), the owner's settings counter. Reserve before
 * the model is called, settle once afterwards, as the owner assistant (assistantQuotaService).
 */

export type ClientReserveResult =
    | { kind: 'allowed'; usageId: string }
    /**
     * disabled: the salon turned the chat off; quota / cost_cap: nothing left this month (the client sees one message);
     * client_busy: this client's previous message is still being answered (any salon); salon_busy: 3 messages of the
     * salon in flight; client_month: 30 messages of this client to this salon this month; guest_limit: no messages left for
     * a visitor without an account (their own, or all guests' share of this salon): signing in helps.
     */
    | { kind: 'refused'; reason: RefusalReason }
    | { kind: 'unavailable' };

export type RefusalReason = 'disabled' | 'quota' | 'cost_cap' | 'client_busy' | 'salon_busy' | 'client_month' | 'guest_limit';
const REASONS: readonly RefusalReason[] = ['disabled', 'quota', 'cost_cap', 'client_busy', 'salon_busy', 'client_month', 'guest_limit'];

export type ClientExhaustedReason = 'not_in_plan' | 'quota' | 'cost_cap';

export type ClientAssistantSettings = {
    enabled: boolean;
    available: boolean;
    used: number;
    quota: number;
    plan_code: string | null;
    resets_at: string | null;
    exhausted_reason: ClientExhaustedReason | null;
    /**
     * The cheapest public plan with the client chat (quota and cost cap above 0), for «Есть в тарифе «…» и выше»;
     * null when no public plan has it or the database predates 20261231110000.
     */
    required_plan: { code: string; name_ru: string; name_ky: string; name_en: string } | null;
};

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const str = (value: unknown) => (typeof value === 'string' && value ? value : null);
const isForbidden = (error: { message?: string } | null) => (error?.message ?? '').includes('CLIENT_ASSISTANT_FORBIDDEN');

/**
 * {enabled, available, guest} of a salon (guest: may a visitor without an account write now; false on a database without
 * 20261231370000, where the chat asks to sign in first); null when it could not be read (the page then stays with what it knew).
 */
export async function readClientAssistantStatus(admin: DbRpcClient, bizId: string): Promise<{ enabled: boolean; available: boolean; guest: boolean } | null> {
    try {
        const { data, error } = await admin.rpc('client_assistant_status', { p_biz: bizId });
        if (error) {
            logError('ClientAssistantQuota', 'client_assistant_status failed', { code: error.code ?? null });
            return null;
        }
        const row = (data ?? {}) as Record<string, unknown>;
        return { enabled: row.enabled === true, available: row.available === true, guest: row.guest === true };
    } catch (error) {
        logError('ClientAssistantQuota', 'client_assistant_status threw', { name: error instanceof Error ? error.name : typeof error });
        return null;
    }
}

/** Who writes to the chat: a signed-in client, or a visitor without an account (the hash of the token of their tab). */
export type ChatClient = { userId: string; guestHash: null } | { userId: null; guestHash: string };

export async function reserveClientMessage(admin: DbRpcClient, bizId: string, client: ChatClient): Promise<ClientReserveResult> {
    try {
        const { data, error } = client.userId !== null
            ? await admin.rpc('client_assistant_reserve_message', { p_biz: bizId, p_client: client.userId })
            : await admin.rpc('client_assistant_reserve_guest_message', { p_biz: bizId, p_guest_hash: client.guestHash });
        if (error) {
            logError('ClientAssistantQuota', 'client_assistant_reserve_message failed', { code: error.code ?? null });
            return { kind: 'unavailable' };
        }
        const row = (data ?? {}) as Record<string, unknown>;
        if (row.allowed === true && typeof row.usage_id === 'string') return { kind: 'allowed', usageId: row.usage_id };
        if (row.allowed === false) {
            const reason = REASONS.find((item) => item === row.reason) ?? 'quota';
            return { kind: 'refused', reason };
        }
        logError('ClientAssistantQuota', 'client_assistant_reserve_message returned an unexpected shape', { type: typeof data });
        return { kind: 'unavailable' };
    } catch (error) {
        logError('ClientAssistantQuota', 'client_assistant_reserve_message threw', { name: error instanceof Error ? error.name : typeof error });
        return { kind: 'unavailable' };
    }
}

export type ClientSettleParams = {
    usageId: string;
    bizId: string;
    status: 'answered' | 'failed';
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costMicroUsd: number;
    toolRounds: number;
    errorCode: string | null;
};

/** Settles a reserved message; never throws (the stale sweep frees a lost reservation after 10 minutes). */
export async function settleClientMessage(admin: DbRpcClient, params: ClientSettleParams): Promise<boolean> {
    try {
        const { data, error } = await admin.rpc('client_assistant_settle_message', {
            p_usage_id: params.usageId,
            p_biz: params.bizId,
            p_status: params.status,
            p_input_tokens: Math.round(params.inputTokens),
            p_output_tokens: Math.round(params.outputTokens),
            p_cache_read_tokens: Math.round(params.cacheReadTokens),
            p_cost_micro_usd: Math.round(params.costMicroUsd),
            p_tool_rounds: params.toolRounds,
            p_error_code: nullableArg(params.errorCode),
            p_model: params.model,
        });
        if (error) {
            logError('ClientAssistantQuota', 'client_assistant_settle_message failed', { code: error.code ?? null });
            return false;
        }
        return data === true;
    } catch (error) {
        logError('ClientAssistantQuota', 'client_assistant_settle_message threw', { name: error instanceof Error ? error.name : typeof error });
        return false;
    }
}

function planOf(value: unknown): ClientAssistantSettings['required_plan'] {
    if (!value || typeof value !== 'object') return null;
    const plan = value as Record<string, unknown>;
    const code = str(plan.code);
    const nameRu = str(plan.name_ru);
    if (!code || !nameRu) return null;
    return { code, name_ru: nameRu, name_ky: str(plan.name_ky) ?? nameRu, name_en: str(plan.name_en) ?? nameRu };
}

function settingsOf(data: unknown): ClientAssistantSettings {
    const row = (data ?? {}) as Record<string, unknown>;
    const reason = row.exhausted_reason;
    return {
        enabled: row.enabled === true,
        available: row.available === true,
        used: num(row.used),
        quota: num(row.quota),
        plan_code: str(row.plan_code),
        resets_at: str(row.resets_at),
        exhausted_reason: reason === 'not_in_plan' || reason === 'quota' || reason === 'cost_cap' ? reason : null,
        required_plan: planOf(row.required_plan),
    };
}

export type SettingsResult = { ok: true; data: ClientAssistantSettings } | { ok: false; forbidden: boolean };

/** The owner's settings card: the toggle and the month's counter. Owner or platform admin (checked in SQL too). */
export async function readClientAssistantSettings(admin: DbRpcClient, bizId: string, actorId: string): Promise<SettingsResult> {
    return settingsCall(admin, 'client_assistant_settings', { p_biz: bizId, p_actor: actorId });
}

export async function setClientAssistantEnabled(admin: DbRpcClient, bizId: string, actorId: string, enabled: boolean): Promise<SettingsResult> {
    return settingsCall(admin, 'client_assistant_set_enabled', { p_biz: bizId, p_actor: actorId, p_enabled: enabled });
}

async function settingsCall(admin: DbRpcClient, name: 'client_assistant_settings' | 'client_assistant_set_enabled', args: Record<string, unknown>): Promise<SettingsResult> {
    try {
        const { data, error } = await admin.rpc(name, args as never);
        if (error) {
            if (isForbidden(error)) return { ok: false, forbidden: true };
            logError('ClientAssistantQuota', `${name} failed`, { code: error.code ?? null });
            return { ok: false, forbidden: false };
        }
        return { ok: true, data: settingsOf(data) };
    } catch (error) {
        logError('ClientAssistantQuota', `${name} threw`, { name: error instanceof Error ? error.name : typeof error });
        return { ok: false, forbidden: false };
    }
}
