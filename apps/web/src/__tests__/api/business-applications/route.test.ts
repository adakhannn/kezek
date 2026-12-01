import { GET, POST } from '@/app/api/business-applications/route';
import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

// The language of the request (serverMessages.requestLocale reads the X-Kezek-Locale header).
let mockLocale: string | undefined;
jest.mock('next/headers', () => ({
    headers: jest.fn(async () => new Headers(mockLocale ? { 'x-kezek-locale': mockLocale } : {})),
    cookies: jest.fn(async () => ({ get: () => undefined })),
}));

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseAdminClient: jest.fn(),
    createSupabaseServerClient: jest.fn(),
}));

function signedIn(userId: string | null) {
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({
        auth: {
            getUser: jest.fn().mockResolvedValue({ data: { user: userId ? { id: userId } : null }, error: null }),
        },
    });
}

/** Service client over application rows; eq filters apply as in PostgREST. */
function serviceClient(rows: Array<Record<string, unknown>>, error: unknown = null) {
    const eqCalls: Array<[string, unknown]> = [];
    const client = {
        from: jest.fn(() => {
            const own: Array<[string, unknown]> = [];
            const query = {
                select: () => query,
                eq: (key: string, value: unknown) => { own.push([key, value]); eqCalls.push([key, value]); return query; },
                order: () => query,
                limit: () => query,
                maybeSingle: async () => ({
                    data: error ? null : rows.find((row) => own.every(([key, value]) => row[key] === value)) ?? null,
                    error,
                }),
            };
            return query;
        }),
    };
    (createSupabaseAdminClient as jest.Mock).mockReturnValue(client);
    return { eqCalls };
}

describe('GET /api/business-applications', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('answers 401 without a session', async () => {
        signedIn(null);
        const response = await GET();
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ ok: false, error: 'auth' });
        expect(createSupabaseAdminClient).not.toHaveBeenCalled();
    });

    it('returns only the caller\'s own application', async () => {
        signedIn('user-1');
        const { eqCalls } = serviceClient([
            { id: 'foreign', applicant_user_id: 'user-2', status: 'new', created_at: '2026-11-28T00:00:00Z', business_name: 'Foreign' },
        ]);

        const response = await GET();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, application: null });
        expect(eqCalls).toContainEqual(['applicant_user_id', 'user-1']);
    });

    it('returns the status, reason and dates of the caller\'s application', async () => {
        signedIn('user-1');
        serviceClient([
            {
                id: 'mine',
                applicant_user_id: 'user-1',
                status: 'rejected',
                created_at: '2026-11-20T00:00:00Z',
                reviewed_at: '2026-11-21T00:00:00Z',
                business_name: 'Salon',
                category: 'barbershop',
                review_note: 'Нет ссылки на салон',
                created_business_id: null,
            },
        ]);

        const payload = await (await GET()).json();
        expect(payload).toEqual({
            ok: true,
            application: {
                id: 'mine',
                status: 'rejected',
                created_at: '2026-11-20T00:00:00Z',
                reviewed_at: '2026-11-21T00:00:00Z',
                business_name: 'Salon',
                category: 'barbershop',
                rejection_reason: 'Нет ссылки на салон',
                business: null,
            },
        });
    });

    it('never returns raw database error text', async () => {
        signedIn('user-1');
        serviceClient([], { code: '42P01', message: 'relation "business_registration_applications" does not exist', details: null, hint: null });

        const response = await GET();
        const payload = await response.json();
        expect(response.status).toBe(500);
        expect(JSON.stringify(payload)).not.toContain('relation');
        expect(payload).toMatchObject({ ok: false, error: 'internal', message: 'Не удалось загрузить данные. Попробуйте ещё раз.' });
    });

    it('answers 503 when the service client is not configured', async () => {
        signedIn('user-1');
        (createSupabaseAdminClient as jest.Mock).mockImplementation(() => {
            throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for server-side operations');
        });
        const response = await GET();
        expect(response.status).toBe(503);
        expect(JSON.stringify(await response.json())).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
    });
});

describe('POST /api/business-applications', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        __resetSharedCountersForTests();
        mockLocale = undefined;
    });

    const post = (body: string) => POST(new Request('http://localhost/api/business-applications', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
    }));

    it('limits an account to 3 submissions an hour, in the language of the request', async () => {
        signedIn('user-limits');
        (createSupabaseAdminClient as jest.Mock).mockReturnValue({ from: jest.fn() });
        // Missing fields: answered before any database query, but every attempt counts.
        for (let i = 0; i < 3; i += 1) expect((await post('{}')).status).toBe(400);
        mockLocale = 'en';
        const denied = await post('{}');
        expect(denied.status).toBe(429);
        expect(await denied.json()).toMatchObject({ ok: false, code: 'rate_limited', message: 'Too many applications in a short time. Try again in 60 min.' });
    });

    it('refuses an oversized body with 413 before reading the fields', async () => {
        signedIn('user-big');
        (createSupabaseAdminClient as jest.Mock).mockReturnValue({ from: jest.fn() });
        mockLocale = 'ky';
        const response = await post(JSON.stringify({ comment: 'x'.repeat(20 * 1024) }));
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({ ok: false, code: 'payload_too_large', message: 'Арыз өтө чоң. Текстти кыскартып, кайра жөнөтүңүз.' });
        expect(createSupabaseAdminClient).not.toHaveBeenCalled();
    });

    it('requires authentication before accepting an application', async () => {
        (createSupabaseServerClient as jest.Mock).mockResolvedValue({
            auth: {
                getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: null }),
            },
        });

        const response = await POST(new Request('http://localhost/api/business-applications', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
        }));
        const payload = await response.json();

        expect(response.status).toBe(401);
        expect(payload).toMatchObject({ ok: false, code: 'auth_required' });
    });

    it('returns an explicit safe response when privileged server configuration is missing', async () => {
        (createSupabaseServerClient as jest.Mock).mockResolvedValue({
            auth: {
                getUser: jest.fn().mockResolvedValue({
                    data: { user: { id: 'user-1' } },
                    error: null,
                }),
            },
        });
        (createSupabaseAdminClient as jest.Mock).mockImplementation(() => {
            throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for server-side operations');
        });

        const response = await POST(new Request('http://localhost/api/business-applications', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                contact_name: 'Owner',
                phone: '+996500000000',
                email: 'owner@example.com',
                business_name: 'Test business',
                category: 'barbershop',
            }),
        }));
        const payload = await response.json();

        expect(response.status).toBe(503);
        expect(payload).toEqual({
            ok: false,
            message: 'Business application submission is temporarily unavailable',
            code: 'service_unavailable',
        });
    });
});
