import { logError } from '@/lib/log';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The monthly question quota of «Помощник» (20261230090000_assistant_quota.sql): reserve before the model is called,
 * settle once afterwards. A failed question (an error before any answer text) is settled as 'failed' and does not count.
 */

export type ReserveResult =
    | { kind: 'allowed'; usageId: string; used: number; quota: number; planCode: string | null }
    | { kind: 'exhausted'; reason: ExhaustedReason; used: number; quota: number; planCode: string | null; requiredPlan: string | null }
    | { kind: 'forbidden' }
    | { kind: 'unavailable' };

/** 'quota': the questions of the month are used up; 'cost_cap': the month's model spend reached the hard ceiling. */
export type ExhaustedReason = 'quota' | 'cost_cap';

/** The counter of the page. The spend itself (micro-USD) stays on the server; only the reason it stopped is shown. */
export type QuotaState = {
    enabled: boolean; used: number; quota: number; plan_code: string | null; resets_at: string | null;
    exhausted_reason: ExhaustedReason | null;
};

const reasonOf = (value: unknown): ExhaustedReason | null => (value === 'quota' || value === 'cost_cap' ? value : null);

const isForbidden = (error: { message?: string } | null) => (error?.message ?? '').includes('ASSISTANT_FORBIDDEN');

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

export async function reserveAssistantQuestion(admin: DbRpcClient, bizId: string, userId: string): Promise<ReserveResult> {
    try {
        const { data, error } = await admin.rpc('assistant_reserve_question', { p_biz: bizId, p_actor: userId });
        if (error) {
            if (isForbidden(error)) return { kind: 'forbidden' };
            logError('AssistantQuota', 'assistant_reserve_question failed', error);
            return { kind: 'unavailable' };
        }
        const row = (data ?? {}) as Record<string, unknown>;
        if (row.allowed === true && typeof row.usage_id === 'string') {
            return { kind: 'allowed', usageId: row.usage_id, used: num(row.used), quota: num(row.quota), planCode: text(row.plan_code) };
        }
        if (row.allowed === false) {
            return { kind: 'exhausted', reason: reasonOf(row.reason) ?? 'quota', used: num(row.used), quota: num(row.quota), planCode: text(row.plan_code), requiredPlan: text(row.required_plan) };
        }
        logError('AssistantQuota', 'assistant_reserve_question returned an unexpected shape', { type: typeof data });
        return { kind: 'unavailable' };
    } catch (error) {
        logError('AssistantQuota', 'assistant_reserve_question threw', error);
        return { kind: 'unavailable' };
    }
}

export type SettleParams = {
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

/** Settles a reserved question; never throws (a failure is logged, the stale sweep frees the slot after 10 minutes). */
export async function settleAssistantQuestion(admin: DbRpcClient, params: SettleParams): Promise<boolean> {
    try {
        const { data, error } = await admin.rpc('assistant_settle_question', {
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
            logError('AssistantQuota', 'assistant_settle_question failed', error);
            return false;
        }
        return data === true;
    } catch (error) {
        logError('AssistantQuota', 'assistant_settle_question threw', error);
        return false;
    }
}

export async function readAssistantQuota(admin: DbRpcClient, bizId: string, userId: string):
    Promise<{ ok: true; data: QuotaState } | { ok: false; forbidden: boolean }> {
    try {
        const { data, error } = await admin.rpc('assistant_quota', { p_biz: bizId, p_actor: userId });
        if (error) {
            if (isForbidden(error)) return { ok: false, forbidden: true };
            logError('AssistantQuota', 'assistant_quota failed', error);
            return { ok: false, forbidden: false };
        }
        const row = (data ?? {}) as Record<string, unknown>;
        return {
            ok: true,
            data: { enabled: row.enabled === true, used: num(row.used), quota: num(row.quota), plan_code: text(row.plan_code), resets_at: text(row.resets_at),
                exhausted_reason: reasonOf(row.exhausted_reason) },
        };
    } catch (error) {
        logError('AssistantQuota', 'assistant_quota threw', error);
        return { ok: false, forbidden: false };
    }
}
