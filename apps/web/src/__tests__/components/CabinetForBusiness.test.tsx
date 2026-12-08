/** @jest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';

import { CabinetForBusiness } from '@/app/cabinet/components/CabinetForBusiness';

const getSession = jest.fn();
const rpc = jest.fn();

jest.mock('@/lib/supabaseClient', () => ({
    supabase: {
        auth: { getSession: () => getSession() },
        rpc: (name: string) => rpc(name),
    },
}));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key }),
}));

function signedInWith(roles: string[], superAdmin = false) {
    getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    rpc.mockImplementation(async (name: string) =>
        name === 'is_super_admin' ? { data: superAdmin } : { data: roles },
    );
}

describe('«Для бизнеса» on the cabinet profile', () => {
    beforeEach(() => jest.clearAllMocks());

    test('a plain client sees only the two applications', async () => {
        signedInWith([]);
        render(<CabinetForBusiness />);
        expect(screen.getByRole('heading', { name: 'Для бизнеса' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Подключить бизнес' }).getAttribute('href')).toBe('/business/apply');
        expect(screen.getByRole('link', { name: 'Присоединиться к команде' }).getAttribute('href')).toBe('/business/role-apply');
        await waitFor(() => expect(rpc).toHaveBeenCalledWith('my_role_keys'));
        expect(screen.queryByTestId('cabinet-for-business-dashboard')).toBeNull();
        expect(screen.queryByTestId('cabinet-for-business-staff')).toBeNull();
    });

    test('an owner who is also staff gets both cabinets first, without a dismiss button', async () => {
        signedInWith(['owner', 'staff']);
        render(<CabinetForBusiness />);
        expect((await screen.findByTestId('cabinet-for-business-dashboard')).getAttribute('href')).toBe('/dashboard');
        expect(screen.getByTestId('cabinet-for-business-staff').getAttribute('href')).toBe('/staff');
        expect(screen.queryByTestId('cabinet-for-business-admin')).toBeNull();
        const links = screen.getAllByRole('link').map((a) => a.textContent);
        expect(links).toEqual(['Кабинет бизнеса', 'Кабинет сотрудника', 'Подключить бизнес', 'Присоединиться к команде']);
        expect(screen.queryByRole('button')).toBeNull();
    });

    test('a signed-out read keeps the applications and asks for no roles', async () => {
        getSession.mockResolvedValue({ data: { session: null } });
        render(<CabinetForBusiness />);
        await waitFor(() => expect(getSession).toHaveBeenCalled());
        expect(rpc).not.toHaveBeenCalled();
        expect(screen.getAllByRole('link')).toHaveLength(2);
    });
});
