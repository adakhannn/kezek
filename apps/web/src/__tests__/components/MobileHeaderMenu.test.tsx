/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { MobileHeaderMenu } from '@/app/_components/MobileHeaderMenu';
import type { ShellAccount } from '@/lib/shellAccount';
import { supabase } from '@/lib/supabaseClient';

let mockPathname = '/';

jest.mock('next/navigation', () => ({
    usePathname: () => mockPathname,
    useRouter: () => ({
        refresh: jest.fn(),
        push: jest.fn(),
    }),
}));

// The account comes from the server (lib/shellViewer); opening the menu must not query identity.
jest.mock('@/lib/supabaseClient', () => ({
    supabase: {
        auth: {
            getUser: jest.fn(),
            signOut: jest.fn(),
            onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
        },
        from: jest.fn(),
    },
}));

const staffAccount: ShellAccount = {
    userId: 'staff-1',
    label: 'Synthetic Master',
    roles: { hasDashboard: false, hasStaff: true, hasCabinet: true, hasAdmin: false },
};

describe('MobileHeaderMenu', () => {
    beforeEach(() => { mockPathname = '/'; jest.clearAllMocks(); });
    afterEach(() => {
        expect(supabase.auth.getUser).not.toHaveBeenCalled();
        expect(supabase.from).not.toHaveBeenCalled();
    });

    test('closes on navigation and does not restore an open menu when returning', () => {
        const { rerender } = render(<MobileHeaderMenu account={null} />);
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        expect(screen.getByRole('button', { name: 'Меню', expanded: true })).toBeTruthy();

        mockPathname = '/catalog';
        rerender(<MobileHeaderMenu account={null} />);
        expect(screen.getByRole('button', { name: 'Меню', expanded: false })).toBeTruthy();
        mockPathname = '/';
        rerender(<MobileHeaderMenu account={null} />);
        expect(screen.getByRole('button', { name: 'Меню', expanded: false })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.getByRole('button', { name: 'Меню', expanded: false })).toBeTruthy();
    });

    test('a press outside closes it, so the language menu beside it never opens under it', () => {
        render(<MobileHeaderMenu account={null} />);
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        fireEvent.mouseDown(screen.getByRole('link', { name: 'Войти' }));
        expect(screen.getByRole('button', { name: 'Меню', expanded: true })).toBeTruthy();
        fireEvent.mouseDown(document.body);
        expect(screen.getByRole('button', { name: 'Меню', expanded: false })).toBeTruthy();
    });

    test('closes immediately when the sign-in link is selected', async () => {
        render(<MobileHeaderMenu account={null} />);

        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        await waitFor(() => expect(screen.getByRole('link', { name: 'Войти' })).not.toBeNull());

        fireEvent.click(screen.getByRole('link', { name: 'Войти' }));

        expect(screen.queryByRole('button', { name: 'Закрыть' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Меню' }).getAttribute('aria-expanded')).toBe('false');
    });

    test('a visitor and a client without a workspace find both applications; staff and owners are not offered them', () => {
        const { unmount } = render(<MobileHeaderMenu account={null} />);
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        expect(screen.getByRole('link', { name: 'Подключить бизнес' }).getAttribute('href')).toBe('/business/apply');
        fireEvent.click(screen.getByRole('link', { name: 'Стать сотрудником' }));
        expect(screen.queryByRole('link', { name: 'Стать сотрудником' })).toBeNull();
        unmount();

        const client = { ...staffAccount, roles: { ...staffAccount.roles, hasStaff: false } };
        const { unmount: unmountClient } = render(<MobileHeaderMenu account={client} />);
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        expect(screen.getByRole('link', { name: 'Стать сотрудником' }).getAttribute('href')).toBe('/business/staff-apply');
        unmountClient();

        render(<MobileHeaderMenu account={staffAccount} />);
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        expect(screen.queryByRole('link', { name: 'Стать сотрудником' })).toBeNull();
    });

    test('lists the server account with its cabinets as plain links, and a generic label without a name', () => {
        mockPathname = '/cabinet/bookings';
        const { rerender } = render(<MobileHeaderMenu account={staffAccount} />);
        fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
        expect(screen.getByText('Synthetic Master')).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Войти' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Кабинет сотрудника' }).getAttribute('href')).toBe('/staff');
        expect(screen.getByRole('link', { name: 'Мои записи' }).getAttribute('aria-current')).toBe('page');
        expect(screen.getByRole('button', { name: 'Выйти' })).toBeTruthy();
        // No nested dropdown inside the burger.
        expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull();

        rerender(<MobileHeaderMenu account={{ ...staffAccount, label: null, roles: { ...staffAccount.roles, hasStaff: false } }} />);
        expect(screen.getByText('Аккаунт')).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Кабинет сотрудника' })).toBeNull();
    });
});
