/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import { SignOutButton } from '@/app/_components/SignOutButton';
import { SignOutDialog } from '@/app/_components/SignOutDialog';

const signOut = jest.fn((..._args: unknown[]) => new Promise(() => undefined));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { signOut: (...args: unknown[]) => signOut(...args) } } }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => fallback ?? key }),
}));

/** A menu that unmounts its «Выйти» on the press, as the header menus do. */
function Menu() {
    const [open, setOpen] = useState(true);
    return (
        <>
            {open ? <SignOutButton onAction={() => setOpen(false)} /> : null}
            <SignOutDialog />
        </>
    );
}

beforeEach(() => signOut.mockClear());

test('one press only asks; «Отмена» keeps the session', () => {
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    expect(screen.getByRole('dialog').textContent).toContain('Выйти из аккаунта?');
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
});

test('the confirmation signs out', async () => {
    localStorage.setItem('sb-test-auth-token', 'x');
    localStorage.setItem('kezek_locale', 'ky');
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    expect(localStorage.getItem('sb-test-auth-token')).toBeNull();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem('kezek_locale')).toBe('ky');
});
