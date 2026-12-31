jest.mock('@/lib/senders/whatsapp', () => ({
    sendWhatsApp: jest.fn(),
}));

jest.mock('@/lib/mobileExchangeService', () => ({ ...jest.requireActual('@/lib/mobileExchangeService'), issueMobileSessionGrant: jest.fn(async () => ({ code: 'bound-grant' })) }));
import { issueMobileSessionGrant } from '@/lib/mobileExchangeService';
import { runWhatsAppMobileStartRoute } from '@/lib/whatsAppMobileStartRouteService';
import { runWhatsAppMobileVerifyRoute } from '@/lib/whatsAppMobileVerifyRouteService';
import { sendWhatsApp } from '@/lib/senders/whatsapp';
import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';

// The code as WhatsApp received it: the database keeps only its HMAC (20261201090100).
const sentCode = (): string => String((sendWhatsApp as jest.Mock).mock.calls.at(-1)?.[0]?.template?.components?.[0]?.parameters?.[0]?.text ?? '');

type AttemptRow = {
    code_challenge?: string;
    id: string;
    phone: string;
    phone_hash: string | null;
    otp_hash: string | null;
    code?: string | null;
    status: string | null;
    expires_at: string;
    used_at: string | null;
    consumed_at: string | null;
    failed_attempts: number;
    locked_until: string | null;
    phone_masked?: string | null;
};

function createInMemoryAdmin() {
    const attempts: AttemptRow[] = [];
    const profiles = new Map<string, { id: string; whatsapp_phone: string; whatsapp_verified: boolean }>();
    const users: Array<{ id: string; phone: string; phone_confirmed: boolean; user_metadata?: Record<string, unknown> }> = [];
    let seq = 1;

    const admin = {
        rpc: jest.fn(async (_name: string, args: Record<string, string>) => {
            const spellings = [args.p_phone_digits, `+${args.p_phone_digits}`];
            if (_name === 'find_accounts_by_contact') {
                return { data: users.filter(it => it.phone_confirmed && spellings.includes(it.phone)).map(it => ({ id: it.id })), error: null };
            }
            if (_name === 'release_unconfirmed_phone') {
                const claims = users.filter(it => !it.phone_confirmed && spellings.includes(it.phone));
                for (const claim of claims) claim.phone = '';
                return { data: claims.length, error: null };
            }
            const row = attempts.find(it => it.id === args.p_attempt_id);
            if (_name === 'register_whatsapp_mobile_otp_failure') {
                if (!row || row.used_at || row.status !== 'pending') return { data: 5, error: null };
                row.failed_attempts += 1;
                if (row.failed_attempts >= 5) row.status = 'failed';
                return { data: row.failed_attempts, error: null };
            }
            if (!row || row.used_at || row.otp_hash !== args.p_otp_hash || row.code_challenge !== args.p_code_challenge) return { data: false, error: null };
            row.used_at = row.consumed_at = new Date().toISOString();
            row.status = 'consumed';
            return { data: true, error: null };
        }),
        auth: {
            admin: {
                listUsers: jest.fn(async () => ({ data: { users } })),
                updateUserById: jest.fn(),
                getUserById: jest.fn(),
                createUser: jest.fn(async (payload: { phone: string; phone_confirm?: boolean; user_metadata?: Record<string, unknown> }) => {
                    // auth.users.phone is unique (users_phone_key).
                    if (users.some(it => it.phone && it.phone === payload.phone)) {
                        return { data: {}, error: { message: 'Phone number already registered by another user' } };
                    }
                    const user = {
                        id: `user-${users.length + 1}`,
                        phone: payload.phone,
                        phone_confirmed: payload.phone_confirm === true,
                        user_metadata: payload.user_metadata ?? {},
                    };
                    users.push(user);
                    return { data: { user }, error: null };
                }),
            },
        },
        from: jest.fn((table: string) => {
            if (table === 'whatsapp_otp_codes') {
                const state: { id?: string; requireUsedAtNull?: boolean } = {};
                return {
                    insert(payload: Omit<AttemptRow, 'id'>) {
                        const row: AttemptRow = {
                            id: `attempt-${seq++}`,
                            ...payload,
                        };
                        attempts.push(row);
                        return {
                            select() {
                                return {
                                    single: async () => ({
                                        data: { id: row.id, expires_at: row.expires_at },
                                        error: null,
                                    }),
                                };
                            },
                        };
                    },
                    select() {
                        return {
                            eq(field: string, value: string) {
                                if (field === 'id') state.id = value;
                                return this;
                            },
                            maybeSingle: async () => ({
                                data: attempts.find((it) => it.id === state.id) ?? null,
                                error: null,
                            }),
                        };
                    },
                    update(patch: Partial<AttemptRow>) {
                        return {
                            eq(field: string, value: string) {
                                if (field === 'id') state.id = value;
                                const row = attempts.find((it) => it.id === state.id);
                                if (row && (!state.requireUsedAtNull || row.used_at == null)) {
                                    Object.assign(row, patch);
                                }
                                return this;
                            },
                            is(field: string, value: unknown) {
                                if (field === 'used_at' && value === null) {
                                    state.requireUsedAtNull = true;
                                }
                                return this;
                            },
                        };
                    },
                };
            }

            if (table === 'profiles') {
                return {
                    select() {
                        const filters = new Map<string, unknown>();
                        const builder = {
                            eq(field: string, value: unknown) {
                                filters.set(field, value);
                                return builder;
                            },
                            limit: async (count: number) => ({
                                data: [...profiles.values()]
                                    .filter((profile) =>
                                        [...filters.entries()].every(
                                            ([field, value]) =>
                                                profile[field as keyof typeof profile] === value,
                                        ),
                                    )
                                    .slice(0, count)
                                    .map(({ id }) => ({ id })),
                                error: null,
                            }),
                        };
                        return builder;
                    },
                    upsert: async (payload: { id: string; whatsapp_phone: string; whatsapp_verified: boolean }) => {
                        profiles.set(payload.id, payload);
                        return { data: payload, error: null };
                    },
                };
            }

            throw new Error(`Unsupported table: ${table}`);
        }),
        __getAttempts() {
            return attempts;
        },
        __getProfiles() {
            return profiles;
        },
        __getUsers() {
            return users;
        },
    };

    return admin;
}

const originalEnv = { NODE_ENV: process.env.NODE_ENV, WHATSAPP_OTP_HASH_SECRET: process.env.WHATSAPP_OTP_HASH_SECRET };

describe('whatsApp mobile auth integration', () => {
    afterEach(() => {
        for (const [key, value] of Object.entries(originalEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    test('both steps answer 503 in production without a configured OTP hash secret', async () => {
        const admin = createInMemoryAdmin();
        Object.assign(process.env, { NODE_ENV: 'production' });
        delete process.env.WHATSAPP_OTP_HASH_SECRET;

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start).toMatchObject({ ok: false, status: 503, details: { code: 'otp_secret_not_configured' } });
        expect(sendWhatsApp).not.toHaveBeenCalled();
        expect(admin.__getAttempts()).toHaveLength(0);

        const verify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: '00000000-0000-4000-8000-000000000001',
            code: '123456',
            phone: '+996500574029',
        });
        expect(verify).toMatchObject({ ok: false, status: 503, details: { code: 'otp_secret_not_configured' } });
        expect(admin.rpc).not.toHaveBeenCalled();
        expect(issueMobileSessionGrant).not.toHaveBeenCalled();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        __resetSharedCountersForTests();

        process.env.WHATSAPP_OTP_TEMPLATE_NAME = 'kezek_test';
        process.env.WHATSAPP_OTP_TEMPLATE_LANG = 'ru';
        process.env.WHATSAPP_OTP_TEMPLATE_TYPE = 'utility';
        delete process.env.WHATSAPP_OTP_TEMPLATE_COMPONENTS_JSON;

        (sendWhatsApp as jest.Mock).mockResolvedValue(undefined);
    });

    test('happy-path: start -> verify -> mobile exchange session', async () => {
        const admin = createInMemoryAdmin();

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start.ok).toBe(true);
        if (!start.ok) {
            return;
        }

        const attempt = admin.__getAttempts()[0];
        // Only the HMAC is stored: the plain code is never written (20261201090100).
        expect(attempt).not.toHaveProperty('code');
        expect(attempt.otp_hash).toMatch(/^[a-f0-9]{64}$/);
        const verify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: start.payload.attemptId,
            code: sentCode(),
            phone: '+996500574029',
        });
        expect(verify.ok).toBe(true);
        if (!verify.ok) {
            return;
        }

        expect(verify.payload.exchangeCode).toBe('bound-grant');
        expect(issueMobileSessionGrant).toHaveBeenCalledWith({ userId: verify.payload.userId, codeChallenge: 'a'.repeat(64) });
    });

    test('signs in to the existing account linked through a verified profile', async () => {
        const admin = createInMemoryAdmin();
        admin.__getProfiles().set('existing-user', {
            id: 'existing-user',
            whatsapp_phone: '+996500574029',
            whatsapp_verified: true,
        });

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start.ok).toBe(true);
        if (!start.ok) return;

        const attempt = admin.__getAttempts()[0];
        const verify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: start.payload.attemptId,
            code: sentCode(),
            phone: '+996500574029',
        });

        expect(verify.ok).toBe(true);
        if (!verify.ok) return;
        expect(verify.payload.userId).toBe('existing-user');
        expect(verify.payload.linkage).toBe('existing');
        expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
        expect(issueMobileSessionGrant).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'existing-user' }),
        );
    });

    test('a number claimed in advance without confirmation neither captures nor blocks the sign-in (API-03)', async () => {
        const admin = createInMemoryAdmin();
        // Another account wrote the number into its unconfirmed Auth phone and its metadata.
        admin.__getUsers().push({ id: 'squatter', phone: '+996500574029', phone_confirmed: false, user_metadata: { phone: '+996500574029' } });

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start.ok).toBe(true);
        if (!start.ok) return;

        const verify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: start.payload.attemptId,
            code: sentCode(),
            phone: '+996500574029',
        });

        expect(verify.ok).toBe(true);
        if (!verify.ok) return;
        expect(verify.payload.userId).not.toBe('squatter');
        expect(verify.payload.linkage).toBe('created');
        expect(admin.rpc).toHaveBeenCalledWith('release_unconfirmed_phone', { p_phone_digits: '996500574029' });
        expect(admin.__getUsers().find(it => it.id === 'squatter')?.phone).toBe('');
        expect(issueMobileSessionGrant).toHaveBeenCalledWith(expect.objectContaining({ userId: verify.payload.userId }));
    });

    test('signs in to the account whose phone is confirmed', async () => {
        const admin = createInMemoryAdmin();
        admin.__getUsers().push({ id: 'confirmed-user', phone: '996500574029', phone_confirmed: true });

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start.ok).toBe(true);
        if (!start.ok) return;

        const verify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: start.payload.attemptId,
            code: sentCode(),
            phone: '+996500574029',
        });

        expect(verify.ok).toBe(true);
        if (!verify.ok) return;
        expect(verify.payload.userId).toBe('confirmed-user');
        expect(verify.payload.linkage).toBe('existing');
        expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
    });

    test('wrong code then success', async () => {
        const admin = createInMemoryAdmin();

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start.ok).toBe(true);
        if (!start.ok) {
            return;
        }

        const badVerify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: start.payload.attemptId,
            code: '000000',
            phone: '+996500574029',
        });
        expect(badVerify.ok).toBe(false);
        if (badVerify.ok) {
            return;
        }
        expect(badVerify.status).toBe(400);

        const goodCode = sentCode();
        const okVerify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: start.payload.attemptId,
            code: goodCode,
            phone: '+996500574029',
        });
        expect(okVerify.ok).toBe(true);
    });

    test('expired otp is rejected', async () => {
        const admin = createInMemoryAdmin();
        const now = Date.now();
        const expiredIso = new Date(now - 60_000).toISOString();
        admin.__getAttempts().push({
            id: 'attempt-expired',
            phone: '+996500574029',
            phone_hash: null,
            otp_hash: null,
            code: '123456',
            status: 'pending',
            expires_at: expiredIso,
            used_at: null,
            consumed_at: null,
            failed_attempts: 0,
            locked_until: null,
        });

        const verify = await runWhatsAppMobileVerifyRoute({
            admin: admin as never,
            attemptId: 'attempt-expired',
            code: '123456',
            phone: '+996500574029',
        });
        expect(verify.ok).toBe(false);
        if (verify.ok) {
            return;
        }
        expect(verify.status).toBe(410);
    });

    test('provider temporary failure on start then retry success', async () => {
        const admin = createInMemoryAdmin();
        (sendWhatsApp as jest.Mock)
            .mockRejectedValueOnce(new Error('timeout'))
            .mockResolvedValueOnce(undefined);

        const first = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(first.ok).toBe(false);

        const second = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(second.ok).toBe(true);
    });

    test('supports configurable template components with OTP placeholder replacement', async () => {
        const admin = createInMemoryAdmin();
        process.env.WHATSAPP_OTP_TEMPLATE_TYPE = 'authentication';
        process.env.WHATSAPP_OTP_TEMPLATE_COMPONENTS_JSON = JSON.stringify([
            {
                type: 'body',
                parameters: [{ type: 'text', text: '{{OTP_CODE}}' }],
            },
            {
                type: 'button',
                sub_type: 'url',
                index: '0',
                parameters: [{ type: 'text', text: '{{OTP_CODE}}' }],
            },
        ]);

        const start = await runWhatsAppMobileStartRoute({
            admin: admin as never,
            codeChallenge: 'a'.repeat(64),
            phone: '+996500574029',
        });
        expect(start.ok).toBe(true);

        const sendArgs = (sendWhatsApp as jest.Mock).mock.calls.at(-1)?.[0];
        expect(sendArgs?.template?.components?.[0]?.parameters?.[0]?.text).toMatch(/^\d{6}$/);
        expect(sendArgs?.template?.components?.[1]?.parameters?.[0]?.text).toMatch(/^\d{6}$/);
    });
    test('two concurrent valid OTP verifications issue only one grant', async () => {
        const admin = createInMemoryAdmin();
        const start = await runWhatsAppMobileStartRoute({ admin: admin as never, phone: '+996500574029', codeChallenge: 'a'.repeat(64) });
        if (!start.ok) throw new Error('start failed');
        const input = { admin: admin as never, attemptId: start.payload.attemptId, code: sentCode(), phone: '+996500574029' };
        const results = await Promise.all([runWhatsAppMobileVerifyRoute(input), runWhatsAppMobileVerifyRoute(input)]);
        expect(results.filter(result => result.ok)).toHaveLength(1);
        expect(issueMobileSessionGrant).toHaveBeenCalledTimes(1);
        expect(admin.auth.admin.createUser).toHaveBeenCalledTimes(1);
    });
    test('failed atomic consume prevents user mutation and grant issuance', async () => {
        const admin = createInMemoryAdmin();
        const start = await runWhatsAppMobileStartRoute({ admin: admin as never, phone: '+996500574029', codeChallenge: 'a'.repeat(64) });
        if (!start.ok) throw new Error('start failed');
        admin.rpc.mockResolvedValueOnce({ data: false, error: null });
        const result = await runWhatsAppMobileVerifyRoute({ admin: admin as never, attemptId: start.payload.attemptId, code: sentCode() });
        expect(result).toMatchObject({ ok: false, status: 409 });
        expect(issueMobileSessionGrant).not.toHaveBeenCalled();
        expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
    });

    // Security package 1: country allowlist, shared send limits and the wrong-code block.
    test('refuses numbers outside the allowed countries before any write or send', async () => {
        const admin = createInMemoryAdmin();
        const start = await runWhatsAppMobileStartRoute({ admin: admin as never, codeChallenge: 'a'.repeat(64), phone: '+77011234567' });
        expect(start).toMatchObject({ ok: false, status: 400, details: { code: 'country_not_supported' } });
        expect(admin.__getAttempts()).toHaveLength(0);
        expect(sendWhatsApp).not.toHaveBeenCalled();
    });

    test('a fourth start for one phone in 15 minutes is refused with no attempt and no send', async () => {
        const admin = createInMemoryAdmin();
        for (let i = 0; i < 3; i += 1) {
            expect((await runWhatsAppMobileStartRoute({ admin: admin as never, codeChallenge: 'a'.repeat(64), phone: '+996500574029' })).ok).toBe(true);
        }
        const fourth = await runWhatsAppMobileStartRoute({ admin: admin as never, codeChallenge: 'a'.repeat(64), phone: '0500 574 029' });
        expect(fourth).toMatchObject({ ok: false, status: 429, error: 'rate_limit', details: { code: 'phone_rate_limit' } });
        expect(admin.__getAttempts()).toHaveLength(3);
        expect(sendWhatsApp).toHaveBeenCalledTimes(3);
    });

    test('the twenty-first code of an address in a day is refused with no attempt and no send', async () => {
        const admin = createInMemoryAdmin();
        const start = (i: number, address: string) => runWhatsAppMobileStartRoute({
            admin: admin as never, codeChallenge: 'a'.repeat(64), phone: `+9965005740${10 + i}`, address,
        });
        for (let i = 0; i < 20; i += 1) expect((await start(i, '203.0.113.7')).ok).toBe(true);
        expect(await start(20, '203.0.113.7')).toMatchObject({ ok: false, status: 429, error: 'rate_limit', details: { code: 'address_daily_limit' } });
        expect(admin.__getAttempts()).toHaveLength(20);
        expect(sendWhatsApp).toHaveBeenCalledTimes(20);
        expect((await start(20, '203.0.113.8')).ok).toBe(true);
    });

    test('15 wrong codes for a phone block both verify and start for 24 hours', async () => {
        const admin = createInMemoryAdmin();
        const phone = '+996500574029';
        let attemptId = '';
        for (let wrong = 1; wrong <= 15; wrong += 1) {
            if (wrong % 5 === 1) {
                const start = await runWhatsAppMobileStartRoute({ admin: admin as never, codeChallenge: 'a'.repeat(64), phone });
                if (!start.ok) throw new Error('start ' + JSON.stringify(start));
                attemptId = start.payload.attemptId;
            }
            const code = sentCode() === '000000' ? '111111' : '000000';
            const result = await runWhatsAppMobileVerifyRoute({ admin: admin as never, attemptId, code, phone });
            expect(result.ok).toBe(false);
            if (wrong === 15) expect(result).toMatchObject({ status: 429, details: { code: 'phone_blocked' } });
        }
        // The right code is refused too (this attempt is also locked after its 5 failures).
        const blocked = await runWhatsAppMobileVerifyRoute({ admin: admin as never, attemptId, code: sentCode(), phone });
        expect(blocked).toMatchObject({ ok: false, status: 429 });
        expect(issueMobileSessionGrant).not.toHaveBeenCalled();
        const sends = (sendWhatsApp as jest.Mock).mock.calls.length;
        expect(await runWhatsAppMobileStartRoute({ admin: admin as never, codeChallenge: 'a'.repeat(64), phone })).toMatchObject({ ok: false, details: { code: 'phone_blocked' } });
        expect(sendWhatsApp).toHaveBeenCalledTimes(sends);
    });
});
