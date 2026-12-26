/**
 * The shift-close letter through shift_notification_outbox (20261217090000, FINANCE_RULES «Закрытие смены»).
 *
 * The close (any path: the master, a manager, the forgotten-shift cron) enqueues the row in its own
 * transaction. The website then sends it right after the response (scheduleShiftCloseNotification),
 * and the booking-notifications cron retries whatever is still due (runShiftNotificationWorker).
 * Each recipient gets the letter once, in their own profiles.preferred_locale.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';

import { notificationLocale } from './notificationText';
import { buildShiftCloseEmail, readNotificationLocales, type ShiftCloseNotificationData } from './shiftNotifications';

import { getEmailFrom, getResendApiKey } from '@/lib/env';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

export type ShiftOutboxRow = {
    id: string;
    shift_id: string;
    biz_id: string;
    event: 'shift_closed';
    recipient_user_ids: string[];
    sent_user_ids: string[];
    lease_token: string;
    attempts: number;
};

export type ShiftOutboxOutcome = 'sent' | 'skipped' | 'retry' | 'failed';

export type ShiftNotificationWorkerResult = {
    claimed: number;
    sent: number;
    skipped: number;
    retried: number;
    failed: number;
    errors: number;
    /** The outbox functions are not in this database yet (migration not applied): nothing was claimed. */
    unavailable?: boolean;
};

type Client = Pick<SupabaseClient, 'from' | 'rpc' | 'auth'>;
type SendEmail = (message: { to: string; subject: string; html: string; text: string }) => Promise<{ ok: boolean; status: number }>;

type ShiftLetterRow = {
    id: string; staff_id: string; biz_id: string; shift_date: string; status: string;
    total_amount: number | null; master_share: number | null; salon_share: number | null;
    hours_worked: number | null; guaranteed_amount: number | null; topup_amount: number | null;
};

const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883', '42P01']);

/** Resend over fetch, the provider of every Kelchi e-mail. */
export const resendEmail: SendEmail = async ({ to, subject, html, text }) => {
    const from = getEmailFrom();
    if (!from) return { ok: false, status: 0 };
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getResendApiKey()}` },
        body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    return { ok: response.ok, status: response.status };
};

async function readLetterData(admin: Client, row: ShiftOutboxRow): Promise<{ data: Omit<ShiftCloseNotificationData, 'staffEmail'>; staffUserId: string | null } | null> {
    const { data: shift, error } = await admin.from('staff_shifts')
        .select('id,staff_id,biz_id,shift_date,status,total_amount,master_share,salon_share,hours_worked,guaranteed_amount,topup_amount')
        .eq('id', row.shift_id).eq('biz_id', row.biz_id).maybeSingle();
    if (error) throw new Error('shift_read_failed');
    const value = shift as ShiftLetterRow | null;
    if (!value || value.status !== 'closed') return null;
    const { data: staff, error: staffError } = await admin.from('staff').select('full_name,user_id')
        .eq('id', value.staff_id).eq('biz_id', row.biz_id).maybeSingle();
    if (staffError) throw new Error('staff_read_failed');
    const { count, error: countError } = await admin.from('staff_shift_items').select('id', { count: 'exact', head: true }).eq('shift_id', value.id);
    if (countError) throw new Error('items_read_failed');
    const staffRow = staff as { full_name: string | null; user_id: string | null } | null;
    return {
        staffUserId: staffRow?.user_id ?? null,
        data: {
            staffName: staffRow?.full_name ?? null,
            shiftDate: value.shift_date,
            totalAmount: Number(value.total_amount ?? 0),
            masterShare: Number(value.master_share ?? 0),
            salonShare: Number(value.salon_share ?? 0),
            itemsCount: count ?? 0,
            hoursWorked: value.hours_worked === null ? null : Number(value.hours_worked),
            guaranteedAmount: value.guaranteed_amount === null ? null : Number(value.guaranteed_amount),
            topupAmount: value.topup_amount === null ? null : Number(value.topup_amount),
        },
    };
}

async function emailOf(admin: Client, userId: string): Promise<string | null> {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error) throw new Error('recipient_read_failed');
    return data?.user?.email || null;
}

/**
 * Sends one claimed row. Never throws: a read or provider failure is a retry, a recipient the provider
 * refuses for good (4xx other than 429) is dropped, a closed shift without the master's e-mail is
 * skipped (the letter always went to the master first, as before the outbox).
 */
export async function deliverShiftNotification(admin: Client, row: ShiftOutboxRow, send: SendEmail = resendEmail): Promise<{ outcome: ShiftOutboxOutcome; sentUserIds: string[]; error?: string }> {
    const sentUserIds: string[] = [];
    try {
        if (!getEmailFrom()) return { outcome: 'retry', sentUserIds, error: 'email_not_configured' };
        const letter = await readLetterData(admin, row);
        if (!letter) return { outcome: 'skipped', sentUserIds, error: 'shift_not_closed' };
        const staffEmail = letter.staffUserId ? await emailOf(admin, letter.staffUserId) : null;
        if (!staffEmail) return { outcome: 'skipped', sentUserIds, error: 'no_staff_email' };
        const pending = row.recipient_user_ids.filter((id) => !row.sent_user_ids.includes(id));
        const locales = await readNotificationLocales(admin, pending);
        let retry = false;
        let refused = 0;
        for (const userId of pending) {
            const email = userId === letter.staffUserId ? staffEmail : await emailOf(admin, userId);
            if (!email) { refused += 1; continue; }
            const message = buildShiftCloseEmail({ ...letter.data, staffEmail }, locales.get(userId) ?? notificationLocale(null));
            try {
                const result = await send({ to: email, ...message });
                if (result.ok) sentUserIds.push(userId);
                else if (result.status === 429 || result.status >= 500 || result.status === 0) retry = true;
                else refused += 1;
            } catch {
                retry = true;
            }
        }
        if (retry) return { outcome: 'retry', sentUserIds, error: 'provider_unavailable' };
        if (refused > 0 && sentUserIds.length === 0 && row.sent_user_ids.length === 0) return { outcome: 'failed', sentUserIds, error: 'provider_refused' };
        return { outcome: 'sent', sentUserIds };
    } catch (error) {
        return { outcome: 'retry', sentUserIds, error: error instanceof Error ? error.message : 'delivery_failed' };
    }
}

/** Claims due rows (or one shift's row) and sends them. Never throws. */
export async function runShiftNotificationWorker(params: { admin?: Client; shiftId?: string | null; limit?: number; send?: SendEmail } = {}): Promise<ShiftNotificationWorkerResult> {
    const result: ShiftNotificationWorkerResult = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, errors: 0 };
    let admin: Client;
    try { admin = params.admin ?? getServiceClient({ timeoutMs: 5000 }); }
    catch (error) {
        logError('ShiftNotificationOutbox', 'Service client unavailable', error);
        return { ...result, errors: 1 };
    }
    const { data, error } = await admin.rpc('claim_shift_notifications', {
        p_limit: params.limit ?? 20, p_lease_seconds: 90, p_shift_id: params.shiftId ?? null,
    });
    if (error) {
        const code = (error as { code?: string }).code ?? '';
        if (MISSING_FUNCTION_CODES.has(code)) return { ...result, unavailable: true };
        logError('ShiftNotificationOutbox', 'Claim failed', error);
        return { ...result, errors: 1 };
    }
    const rows = (Array.isArray(data) ? data : []) as ShiftOutboxRow[];
    result.claimed = rows.length;
    for (const row of rows) {
        const delivery = await deliverShiftNotification(admin, row, params.send);
        const { data: status, error: finishError } = await admin.rpc('finish_shift_notification', {
            p_id: row.id, p_lease_token: row.lease_token, p_outcome: delivery.outcome,
            p_error: delivery.error ?? null, p_sent_user_ids: delivery.sentUserIds,
        });
        if (finishError) {
            result.errors += 1;
            logError('ShiftNotificationOutbox', 'Finish failed', { outboxId: row.id, error: finishError });
            continue;
        }
        const final = String(status ?? delivery.outcome);
        if (final === 'sent') result.sent += 1;
        else if (final === 'skipped') result.skipped += 1;
        else if (final === 'failed') {
            result.failed += 1;
            // A letter that will never go out is a Sentry issue; the row keeps the cause.
            logError('ShiftNotificationOutbox', 'Shift-close letter failed for good', { outboxId: row.id, shiftId: row.shift_id, cause: delivery.error });
        } else result.retried += 1;
    }
    return result;
}

/**
 * After a committed close: send the shift's letter once the response went out (Next `after`). When the
 * outbox is not in the database yet, `legacy` sends the letter directly, as before 20261217090000.
 * Whatever fails here the cron sends later. Outside a request scope the send runs detached.
 */
export async function scheduleShiftCloseNotification(admin: Client, shiftId: string, legacy: () => Promise<void>): Promise<void> {
    const send = async () => {
        try {
            const result = await runShiftNotificationWorker({ admin, shiftId, limit: 1 });
            if (result.unavailable) await legacy();
        } catch (error) {
            logError('ShiftNotificationOutbox', 'Immediate shift-close letter failed; the cron retries it', { shiftId, error });
        }
    };
    try {
        after(send);
    } catch {
        void send();
    }
}
