import { createHash } from 'node:crypto';

import { logWarn } from '@/lib/log';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * Was the sign-in code delivered (docs/BUGS.md, B-019): a row per code given to Meta, for «Здоровье системы» of the
 * super-admin. Meta's message id contains the phone, so only its hash is kept; of the phone, the last four digits.
 * Writing it never costs the person their sign-in.
 */

export type WhatsAppCodePurpose = 'login' | 'profile';
export type WhatsAppCodeStatus = { provider_id: string; status: 'delivered' | 'failed'; error_code: string | null };

const hash = (messageId: string) => createHash('sha256').update(messageId).digest('hex');

export async function recordWhatsAppCodeSend(send: { purpose: WhatsAppCodePurpose; phone: string; answer?: unknown; error?: unknown }): Promise<void> {
    try {
        const messageId = (send.answer as { messages?: { id?: unknown }[] } | null | undefined)?.messages?.[0]?.id;
        const code = (send.error as { providerCode?: unknown } | null | undefined)?.providerCode;
        const refused = send.error !== undefined;
        const { error } = await createSupabaseAdminClient().rpc('record_whatsapp_code_send', {
            p_purpose: send.purpose,
            p_phone_tail: send.phone.replace(/\D/g, '').slice(-4),
            p_message_hash: typeof messageId === 'string' && messageId ? hash(messageId) : null,
            p_error_code: refused ? (typeof code === 'number' && Number.isSafeInteger(code) && code >= 0 ? `whatsapp_${code}` : 'whatsapp_failed') : null,
        } as never).abortSignal(AbortSignal.timeout(3000));
        if (error) throw error;
    } catch (error) {
        logWarn('WhatsAppCodeDelivery', 'The sending of a code was not recorded', { reason: error instanceof Error ? error.name : 'database' });
    }
}

/** Meta's callbacks about any message; the database keeps only those about codes. */
export async function recordWhatsAppCodeStatuses(admin: Pick<DbClient, 'rpc'>, statuses: WhatsAppCodeStatus[]): Promise<void> {
    if (!statuses.length) return;
    const { error } = await admin.rpc('record_whatsapp_code_statuses', {
        p_statuses: statuses.map(({ provider_id, status, error_code }) => ({ hash: hash(provider_id), status, error_code })),
    }).abortSignal(AbortSignal.timeout(3000));
    if (error) logWarn('WhatsAppCodeDelivery', 'Delivery statuses were not recorded', { statuses: statuses.length });
}

export type LoginCodesHealth = {
    ok: boolean;
    /** The last codes, newest first. */
    recent: { id: string; purpose: string; phoneTail: string; status: string; errorCode: string | null; createdAt: string }[];
};

/** Null = could not be read. Not ok when the last code was refused or not delivered. */
export async function readLoginCodesHealth(admin: Pick<DbClient, 'from'>): Promise<LoginCodesHealth | null> {
    const { data, error } = await admin.from('whatsapp_code_sends')
        .select('id, purpose, phone_tail, status, error_code, created_at')
        .order('created_at', { ascending: false })
        .limit(10);
    if (error || !data) return null;
    const recent = data.map((row) => ({
        id: row.id, purpose: row.purpose, phoneTail: row.phone_tail, status: row.status, errorCode: row.error_code, createdAt: row.created_at,
    }));
    return { ok: recent[0]?.status !== 'failed', recent };
}
