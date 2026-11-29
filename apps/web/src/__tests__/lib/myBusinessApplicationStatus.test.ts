import {
    normalizeInstagram,
    normalizeTwoGis,
    readMyLatestBusinessApplication,
    validateApplicationContacts,
} from '@/lib/businessApplicationService';

type Row = Record<string, unknown>;

/** A service client over in-memory rows that applies eq filters like PostgREST does. */
function createAdmin(tables: Record<string, Row[]>) {
    const filters: Array<{ table: string; key: string; value: unknown }> = [];
    const admin = {
        from: jest.fn((table: string) => {
            const own: Array<[string, unknown]> = [];
            const query = {
                select: jest.fn(() => query),
                eq: jest.fn((key: string, value: unknown) => {
                    own.push([key, value]);
                    filters.push({ table, key, value });
                    return query;
                }),
                order: jest.fn(() => query),
                limit: jest.fn(() => query),
                maybeSingle: jest.fn(async () => {
                    const rows = (tables[table] ?? [])
                        .filter((row) => own.every(([key, value]) => row[key] === value))
                        .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
                    return { data: rows[0] ?? null, error: null };
                }),
            };
            return query;
        }),
    };
    return { admin, filters };
}

const base = {
    created_at: '2026-11-20T10:00:00.000Z',
    reviewed_at: null,
    category: 'barbershop',
    review_note: null,
    created_business_id: null,
};

describe('readMyLatestBusinessApplication', () => {
    test('never returns another user\'s application', async () => {
        const { admin, filters } = createAdmin({
            business_registration_applications: [
                { ...base, id: 'other', applicant_user_id: 'user-2', status: 'new', business_name: 'Other salon', created_at: '2026-11-25T10:00:00.000Z' },
            ],
        });

        await expect(readMyLatestBusinessApplication({ admin: admin as never, userId: 'user-1' })).resolves.toBeNull();
        expect(filters).toContainEqual({ table: 'business_registration_applications', key: 'applicant_user_id', value: 'user-1' });
    });

    test('returns the latest own application as pending (new and contacted)', async () => {
        const { admin } = createAdmin({
            business_registration_applications: [
                { ...base, id: 'old', applicant_user_id: 'user-1', status: 'rejected', business_name: 'Old', created_at: '2026-11-01T10:00:00.000Z', review_note: 'old note' },
                { ...base, id: 'new', applicant_user_id: 'user-1', status: 'contacted', business_name: 'Salon Osh' },
                { ...base, id: 'foreign', applicant_user_id: 'user-2', status: 'approved', business_name: 'Foreign', created_at: '2026-11-28T10:00:00.000Z' },
            ],
        });

        const result = await readMyLatestBusinessApplication({ admin: admin as never, userId: 'user-1' });

        expect(result).toEqual({
            id: 'new',
            status: 'pending',
            created_at: '2026-11-20T10:00:00.000Z',
            reviewed_at: null,
            business_name: 'Salon Osh',
            category: 'barbershop',
            rejection_reason: null,
            business: null,
        });
    });

    test('a rejected application carries the reviewer\'s reason', async () => {
        const { admin } = createAdmin({
            business_registration_applications: [
                { ...base, id: 'a', applicant_user_id: 'user-1', status: 'rejected', business_name: 'Salon', review_note: '  Нет ссылки на салон  ' },
            ],
        });

        const result = await readMyLatestBusinessApplication({ admin: admin as never, userId: 'user-1' });
        expect(result).toMatchObject({ status: 'rejected', rejection_reason: 'Нет ссылки на салон' });
    });

    test('an approved application returns the created business with its slug', async () => {
        const { admin } = createAdmin({
            business_registration_applications: [
                { ...base, id: 'a', applicant_user_id: 'user-1', status: 'approved', business_name: 'Salon', created_business_id: 'biz-1', review_note: 'internal' },
            ],
            businesses: [{ id: 'biz-1', slug: 'salon' }],
        });

        const result = await readMyLatestBusinessApplication({ admin: admin as never, userId: 'user-1' });
        expect(result).toMatchObject({ status: 'approved', rejection_reason: null, business: { id: 'biz-1', slug: 'salon' } });
    });

    test('a failed query throws a safe message, not the database text', async () => {
        const admin = {
            from: () => {
                const query = {
                    select: () => query, eq: () => query, order: () => query, limit: () => query,
                    maybeSingle: async () => ({ data: null, error: { code: '42P01', message: 'relation does not exist', details: null, hint: null } }),
                };
                return query;
            },
        };
        await expect(readMyLatestBusinessApplication({ admin: admin as never, userId: 'user-1' }))
            .rejects.toThrow('Не удалось загрузить данные. Попробуйте ещё раз.');
    });
});

describe('application contact rule', () => {
    test('a phone is enough; e-mail is optional', () => {
        expect(validateApplicationContacts({ phone: '+996555123456', email: '' })).toEqual({ ok: true });
    });

    test('without a phone the contacts are incomplete even with an e-mail', () => {
        expect(validateApplicationContacts({ phone: null, email: 'owner@example.com' })).toEqual({ ok: false, code: 'required_fields' });
    });

    test('an e-mail, when given, must be valid', () => {
        expect(validateApplicationContacts({ phone: '+996555123456', email: 'not-an-email' })).toEqual({ ok: false, code: 'invalid_email' });
    });
});

describe('directory field normalization', () => {
    test.each([
        ['@salon_osh', 'https://instagram.com/salon_osh'],
        ['salon.osh', 'https://instagram.com/salon.osh'],
        ['instagram.com/salon_osh', 'https://instagram.com/salon_osh'],
        ['https://www.instagram.com/salon_osh/', 'https://www.instagram.com/salon_osh/'],
    ])('Instagram %s becomes a link', (input, url) => {
        expect(normalizeInstagram(input)).toEqual({ url, note: null });
    });

    test('Instagram text that is not a handle or link is kept as a note', () => {
        expect(normalizeInstagram('Салон Ош на Ленина')).toEqual({ url: null, note: 'Салон Ош на Ленина' });
    });

    test('2GIS accepts a link without the scheme and keeps an address as a note', () => {
        expect(normalizeTwoGis('2gis.kg/osh/firm/123')).toEqual({ url: 'https://2gis.kg/osh/firm/123', note: null });
        expect(normalizeTwoGis('Ош, ул. Ленина 1')).toEqual({ url: null, note: 'Ош, ул. Ленина 1' });
        expect(normalizeTwoGis('')).toEqual({ url: null, note: null });
    });
});
