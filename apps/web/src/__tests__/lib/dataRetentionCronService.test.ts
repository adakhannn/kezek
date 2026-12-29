import { legalRu } from '@/app/_components/i18n/dictionaries/legal.ru';
import { releaseBlockedAccountDeletions } from '@/lib/accountDeletionService';
import { ANALYTICS_EVENTS_RETENTION_DAYS, PERSONAL_DATA_DAYS, runDataRetention } from '@/lib/dataRetentionCronService';
import { whatsAppAssistantRetention } from '@/lib/whatsappAssistant/privacy';

jest.mock('@/lib/accountDeletionService', () => ({ releaseBlockedAccountDeletions: jest.fn() }));
jest.mock('@/lib/whatsappAssistant/privacy', () => ({ whatsAppAssistantRetention: jest.fn() }));

type Call = { method: string; args: unknown[] };
type Result = { data?: unknown; count?: number | null; error?: unknown };

/** Table access of the code steps: each from() records its chain and resolves to resolve(table, calls). */
function tables(resolve: (table: string, calls: Call[]) => Result = () => ({ data: [], count: 0, error: null })) {
    const log: Array<{ table: string; calls: Call[] }> = [];
    const from = jest.fn((table: string) => {
        const calls: Call[] = [];
        log.push({ table, calls });
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'update', 'delete', 'eq', 'gte', 'lt', 'in']) {
            chain[method] = (...args: unknown[]) => { calls.push({ method, args }); return chain; };
        }
        chain.then = (done: (value: unknown) => unknown) => Promise.resolve(done({ data: null, count: null, error: null, ...resolve(table, calls) }));
        return chain;
    });
    return { from, log };
}

const NEW_COUNTERS = { blocked_deletions_released: 0, analytics_events_deleted: 0, whatsapp_assistant_rows_swept: 0 };

beforeEach(() => {
    jest.mocked(releaseBlockedAccountDeletions).mockReset().mockResolvedValue(0);
    jest.mocked(whatsAppAssistantRetention).mockReset().mockResolvedValue({ data: 0, error: null });
});

describe('dataRetentionCronService', () => {
    test('returns aggregated counters for successful cleanup run', async () => {
        const rpc = jest
            .fn()
            .mockResolvedValueOnce({ data: 10, error: null })
            .mockResolvedValueOnce({ data: 20, error: null })
            .mockResolvedValueOnce({ data: 30, error: null })
            .mockResolvedValueOnce({ data: 40, error: null })
            .mockResolvedValueOnce({ data: 50, error: null })
            .mockResolvedValueOnce({ data: 60, error: null })
            .mockResolvedValueOnce({ data: 2, error: null })
            .mockResolvedValueOnce({ data: 3, error: null })
            .mockResolvedValueOnce({ data: 4, error: null })
            .mockResolvedValueOnce({ data: 5, error: null })
            .mockResolvedValueOnce({ data: 8, error: null })
            .mockResolvedValueOnce({ data: 11, error: null })
            .mockResolvedValueOnce({ data: 12, error: null })
            .mockResolvedValueOnce({ data: 13, error: null })
            .mockResolvedValueOnce({ data: 14, error: null })
            .mockResolvedValueOnce({ data: 6, error: null });

        const result = await runDataRetention({
            supabase: { rpc, from: tables().from } as never,
        });

        expect(result).toEqual({
            ok: true,
            data: {
                message: 'Data retention run completed',
                api_metrics_deleted: 10,
                finance_logs_deleted: 20,
                funnel_events_deleted: 30,
                bookings_pii_anonymized: 40,
                profiles_pii_anonymized: 50,
                telegram_mobile_attempts_deleted: 60,
                accounts_deleted: 2,
                booking_notification_payloads_pruned: 3,
                whatsapp_inbox_payloads_pruned: 4,
                assistant_booking_drafts_swept: 5,
                client_chats_swept: 8,
                client_traces_forgotten: 11,
                service_rows_deleted: 12,
                old_journals_forgotten: 13,
                sign_in_records_deleted: 14,
                weekly_digest_names_cleared: 6,
                ...NEW_COUNTERS,
            },
        });
        expect(rpc).toHaveBeenCalledWith('prune_booking_notifications', { p_limit: 100 });
        expect(rpc).toHaveBeenCalledWith('prune_whatsapp_inbox', { p_limit: 100 });
        // The global sweep of assistant booking drafts runs in this existing daily job (no own cron).
        expect(rpc).toHaveBeenCalledWith('assistant_sweep_booking_drafts', { p_limit: 500 });
        // Weekly digests: names of overdue regulars kept 30 days, emptied for clients deleting the account.
        expect(rpc).toHaveBeenCalledWith('weekly_digest_retention', { p_lapsed_days: 30 });
    });

    // Section 7 of the live privacy page. A period changed here changes the page in three languages (LegalPagesFacts.test.tsx reads them all).
    test('the privacy page names the periods the job uses', async () => {
        const params: Record<string, Record<string, number>> = {};
        const rpc = jest.fn(async (name: string, args: Record<string, number>) => { params[name] = args; return { data: 0, error: null }; });
        await runDataRetention({ supabase: { rpc, from: tables().from } as never });
        const page = (id: 'account' | 'visits' | 'guest' | 'notes' | 'messages' | 'application' | 'logs') => legalRu[`legal.privacy.periods.${id}.text`];
        const year = 365;
        expect(page('account')).toContain(`${params.anonymize_inactive_profiles_pii.p_inactive_days / year} года не входили`);
        expect(page('visits')).toContain(`${params.anonymize_old_bookings_pii.p_older_than_days / year} лет после визита`);
        expect(page('guest')).toContain(`идентификатор этого чата — ${params.forget_client_traces.p_contact_days} дней после визита`);
        expect(page('logs')).toContain(`шаги записи на сайте — ${params.cleanup_old_funnel_events.p_keep_days} дней`);
        for (const days of [params.forget_old_journals.p_days, params.prune_auth_records.p_days, params.cleanup_old_finance_logs.p_keep_days, ANALYTICS_EVENTS_RETENTION_DAYS]) expect(days).toBe(year);
        for (const id of ['notes', 'application', 'logs'] as const) expect(page(id)).toContain('1 год');
    });

    test('the periods of personal data are the ones in the privacy policy, and run after accounts are deleted', async () => {
        const called: string[] = [];
        const rpc = jest.fn(async (name: string) => { called.push(name); return { data: 0, error: null }; });
        expect(await runDataRetention({ supabase: { rpc, from: tables().from } as never })).toMatchObject({ ok: true });
        expect(PERSONAL_DATA_DAYS).toEqual({ guestContacts: 30, receipts: 90, serviceRows: 30, journals: 365, signIns: 365 });
        expect(rpc).toHaveBeenCalledWith('forget_client_traces', { p_contact_days: 30, p_receipt_days: 90 });
        expect(rpc).toHaveBeenCalledWith('prune_service_rows', { p_days: 30 });
        expect(rpc).toHaveBeenCalledWith('forget_old_journals', { p_days: 365 });
        expect(rpc).toHaveBeenCalledWith('prune_auth_records', { p_days: 365 });
        // The statistics and the sign-in journal lose an account deleted in this run in the same run.
        for (const name of ['forget_client_traces', 'prune_auth_records']) expect(called.indexOf(name)).toBeGreaterThan(called.indexOf('finalize_due_account_deletions'));
    });

    test.each([
        ['a table of the sign-in service that Supabase changed', 'prune_auth_records', 'sign_in_records_error', { code: '42P01', message: 'relation "auth.flow_state" does not exist' }],
        ['a function the database does not know', 'forget_client_traces', 'client_traces_error', { code: 'PGRST202', message: 'no function' }],
        ['a function the database does not know', 'anonymize_old_bookings_pii', 'bookings_pii_error', { code: 'PGRST202', message: 'no function' }],
    ])('%s fails the step %s and not the others', async (_what, step, field, error) => {
        const result = await runDataRetention({ supabase: {
            rpc: jest.fn(async (name: string) => (name === step ? { data: null, error } : { data: 3, error: null })),
            from: tables().from,
        } as never });
        expect(result).toMatchObject({ ok: false, details: { [field]: error.message, service_rows_deleted: 3, weekly_digest_names_cleared: 3 } });
    });

    test('«Запись через WhatsApp» retention is its own step: counted, and a failure is reported without stopping the others', async () => {
        const supabase = { rpc: jest.fn(async () => ({ data: 0, error: null })), from: tables().from } as never;
        jest.mocked(whatsAppAssistantRetention).mockResolvedValueOnce({ data: 7, error: null });
        expect(await runDataRetention({ supabase })).toMatchObject({ ok: true, data: { whatsapp_assistant_rows_swept: 7, weekly_digest_names_cleared: 0 } });
        expect(whatsAppAssistantRetention).toHaveBeenCalledWith(supabase);
        jest.mocked(whatsAppAssistantRetention).mockResolvedValueOnce({ data: null, error: { message: 'wa sweep fail' } });
        expect(await runDataRetention({ supabase })).toMatchObject({ ok: false, details: { whatsapp_assistant_retention_error: 'wa sweep fail', weekly_digest_names_cleared: 0 } });
    });

    test('weekly digest retention: a database without the digest counts 0, any other error is reported', async () => {
        const run = (error: unknown) => runDataRetention({ supabase: {
            rpc: jest.fn(async (name: string) => (name === 'weekly_digest_retention' ? { data: null, error } : { data: 0, error: null })),
            from: tables().from,
        } as never });
        const missing = await run({ code: 'PGRST202', message: 'not found' });
        expect(missing).toMatchObject({ ok: true, data: { weekly_digest_names_cleared: 0 } });
        const failed = await run({ code: '42501', message: 'digest fail' });
        expect(failed).toMatchObject({ ok: false, details: { weekly_digest_retention_error: 'digest fail' } });
    });

    test('preserves partial counters and fails when RPC returns error objects', async () => {
        const rpc = jest
            .fn()
            .mockResolvedValueOnce({ data: null, error: { message: 'api fail' } })
            .mockResolvedValueOnce({ data: 20, error: null })
            .mockResolvedValueOnce({ data: null, error: { message: 'funnel fail' } })
            .mockResolvedValueOnce({ data: 40, error: null })
            .mockResolvedValueOnce({ data: null, error: { message: 'profiles fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'telegram attempts fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'account deletion fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'outbox prune fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'inbox prune fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'drafts sweep fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'chats sweep fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'traces fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'service rows fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'journals fail' } })
            .mockResolvedValueOnce({ data: null, error: { message: 'sign-ins fail' } })
            .mockResolvedValueOnce({ data: 1, error: null });

        const result = await runDataRetention({
            supabase: { rpc, from: tables().from } as never,
        });

        expect(result).toEqual({
            ok: false,
            error: 'internal',
            message: 'Some data retention steps failed',
            status: 500,
            details: {
                api_metrics_error: 'api fail',
                finance_logs_deleted: 20,
                funnel_events_error: 'funnel fail',
                bookings_pii_anonymized: 40,
                profiles_pii_error: 'profiles fail',
                telegram_mobile_attempts_error: 'telegram attempts fail',
                account_deletions_error: 'account deletion fail',
                booking_notification_retention_error: 'outbox prune fail',
                whatsapp_inbox_retention_error: 'inbox prune fail',
                assistant_booking_drafts_error: 'drafts sweep fail',
                client_chats_error: 'chats sweep fail',
                client_traces_error: 'traces fail',
                service_rows_error: 'service rows fail',
                old_journals_error: 'journals fail',
                sign_in_records_error: 'sign-ins fail',
                weekly_digest_names_cleared: 1,
                ...NEW_COUNTERS,
            },
        });
    });

    test('returns internal error when unexpected exception is thrown', async () => {
        const result = await runDataRetention({
            supabase: {
                rpc: jest.fn().mockRejectedValue(new Error('boom')),
            } as never,
        });

        expect(result).toEqual({
            ok: false,
            error: 'internal',
            message: 'Data retention outcome is unconfirmed',
            status: 500,
            details: { api_metrics_error: 'Cleanup outcome is unconfirmed' },
        });
    });

    test.each([null, undefined, -1, 1.2, '10', Number.NaN])('does not invent a zero count for %s', async value => {
        const rpc = jest.fn().mockResolvedValue({ data: 0, error: null })
            .mockResolvedValueOnce({ data: value, error: null });
        const result = await runDataRetention({ supabase: { rpc, from: tables().from } as never });
        expect(result).toMatchObject({ ok: false, status: 500, details: { api_metrics_error: 'Cleanup count is unconfirmed', accounts_deleted: 0 } });
    });

    test('retains committed counters and stops after an uncertain transport failure without replay', async () => {
        const rpc = jest.fn().mockResolvedValueOnce({ data: 4, error: null }).mockRejectedValueOnce(new Error('lost response'));
        const result = await runDataRetention({ supabase: { rpc, from: tables().from } as never });
        expect(result).toMatchObject({ ok: false, details: { api_metrics_deleted: 4, finance_logs_error: 'Cleanup outcome is unconfirmed' } });
        expect(rpc).toHaveBeenCalledTimes(2);
    });

    test('deletes analytics events older than one year', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: 0, error: null });
        const { from, log } = tables((table, calls) => table === 'analytics_events' && calls.some(c => c.method === 'lt') ? { count: 7 } : { data: [], count: 0 });
        const before = Date.now();
        const result = await runDataRetention({ supabase: { rpc, from } as never });
        expect(result).toMatchObject({ ok: true, data: { analytics_events_deleted: 7 } });
        const cleanup = log.find(entry => entry.calls.some(c => c.method === 'lt'))!;
        expect(cleanup.table).toBe('analytics_events');
        expect(cleanup.calls[0]).toEqual({ method: 'delete', args: [{ count: 'exact' }] });
        expect(cleanup.calls[1].args[0]).toBe('created_at');
        const cutoff = Date.parse(cleanup.calls[1].args[1] as string);
        expect(ANALYTICS_EVENTS_RETENTION_DAYS).toBe(365);
        expect(before - cutoff).toBeGreaterThanOrEqual(365 * 86_400_000 - 1000);
        expect(before - cutoff).toBeLessThan(366 * 86_400_000);
    });

    test('a failed analytics write is reported and the other steps keep their results', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: 1, error: null });
        const { from } = tables((table) => table === 'analytics_events' ? { error: { code: '57014', message: 'statement timeout' } } : { count: 3 });
        jest.mocked(releaseBlockedAccountDeletions).mockResolvedValue(2);
        const result = await runDataRetention({ supabase: { rpc, from } as never });
        expect(result).toMatchObject({ ok: false, status: 500, details: {
            accounts_deleted: 1, blocked_deletions_released: 2,
            client_traces_forgotten: 1, analytics_events_error: 'statement timeout',
        } });
    });

    test('blocked deletion requests are released after finalize, and a release failure does not stop the run', async () => {
        const order: string[] = [];
        const rpc = jest.fn(async (name: string) => { order.push(name); return { data: 0, error: null }; });
        jest.mocked(releaseBlockedAccountDeletions).mockImplementation(async () => { order.push('release'); throw new Error('auth down'); });
        const supabase = { rpc, from: tables().from };
        const result = await runDataRetention({ supabase: supabase as never });
        expect(order.indexOf('release')).toBeGreaterThan(order.indexOf('finalize_due_account_deletions'));
        expect(releaseBlockedAccountDeletions).toHaveBeenCalledWith(supabase);
        expect(result).toMatchObject({ ok: false, details: {
            blocked_deletions_error: 'Blocked account deletions were not released', analytics_events_deleted: 0,
        } });
    });
});
