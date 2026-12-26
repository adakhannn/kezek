import { createTableMock } from '../api/testHelpers';

import { BusinessApplicationPageContent } from '@/app/business/apply/BusinessApplicationPageContent';
import BusinessApplicationPage from '@/app/business/apply/page';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseAdminClient: jest.fn(),
    createSupabaseServerClient: jest.fn(),
}));

const PROFILE = {
    full_name: 'Тестовый владелец', phone: null, whatsapp_phone: '+996700000000', whatsapp_verified: true,
    telegram_id: 7, telegram_verified: true, notify_telegram: true,
};

function signIn(profile: Record<string, unknown> | null = PROFILE, signedIn = true) {
    const client = createTableMock({
        categories: { data: [{ slug: 'barbershop', name_ru: 'Барбершоп' }] },
        profiles: { data: profile },
    });
    client.auth.getUser.mockResolvedValue({
        data: { user: signedIn ? { id: 'user-1', email: 'account@example.com', phone: null, user_metadata: {} } : null },
    });
    (createSupabaseServerClient as jest.Mock).mockResolvedValue(client);
    return client;
}
function applications(result: { data?: unknown; error?: unknown }) {
    const admin = createTableMock({ business_registration_applications: result });
    (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin);
    return admin;
}

describe('BusinessApplicationPage data access', () => {
    it('reads nothing for a guest', async () => {
        const client = signIn(null, false);
        const element = await BusinessApplicationPage();
        expect(element.type).toBe(BusinessApplicationPageContent);
        expect(element.props).toEqual({ isAuthenticated: false });
        expect(client.from).not.toHaveBeenCalled();
    });

    it('loads the person’s own data through their session and only their own application', async () => {
        const client = signIn();
        const admin = applications({ data: null });
        const element = await BusinessApplicationPage();

        expect(client.queries.map(({ table }) => table)).toEqual(['categories', 'profiles']);
        expect(client.queries[1].calls).toContainEqual(['eq', 'id', 'user-1']);
        expect(admin.queries[0].calls).toContainEqual(['eq', 'applicant_user_id', 'user-1']);
        expect(element.props).toEqual({
            isAuthenticated: true,
            categories: [{ slug: 'barbershop', name: 'Барбершоп' }],
            initialValues: { contact_name: 'Тестовый владелец', phone: '+996700000000' },
            application: null,
            telegramReady: true,
        });
    });

    it('leaves the application to the page when it cannot be read here', async () => {
        signIn({ ...PROFILE, notify_telegram: false });
        applications({ error: { code: '57014', message: 'timeout' } });
        const element = await BusinessApplicationPage();
        expect(element.props).toMatchObject({ application: undefined, telegramReady: false });
    });
});
