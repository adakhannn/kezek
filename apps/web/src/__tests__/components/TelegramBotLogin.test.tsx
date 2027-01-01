/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TelegramBotLogin, safeTelegramLoginRedirect } from '@/components/auth/TelegramBotLogin';
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const t = (key: string) => key;
    return { useLanguage: () => ({ t }) };
});
describe('Telegram bot browser login', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        global.fetch = jest.fn(async (_, options) => {
            const action = JSON.parse(options?.body as string).action;
            return { ok: true, json: async () => ({ ok: true, data: action === 'create'
                ? { token: 't'.repeat(32), botDeepLink: 'https://t.me/test_bot?start=kw1_test', code: 'ABC123', expiresAt: new Date(Date.now()+300000).toISOString() }
                : action === 'status' ? { status: 'approved', account: { id: 123, name: 'Test account' } } : { status: 'cancelled' } }) } as Response;
        });
    });
    afterEach(() => { jest.useRealTimers(); window.sessionStorage.clear(); });
    test('shows a bot link and comparison code, then requires browser confirmation', async () => {
        render(<TelegramBotLogin />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(screen.getByText('ABC123')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'auth.botLogin.open' }).getAttribute('href')).toContain('https://t.me/');
        await act(async () => { jest.advanceTimersByTime(1600); });
        expect(screen.getByText('Test account', { exact: false })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'auth.botLogin.finish' })).toBeTruthy();
        expect((fetch as jest.Mock).mock.calls.some(([, o]) => JSON.parse(o.body).action === 'finish')).toBe(false);
    });
    const actions = () => (fetch as jest.Mock).mock.calls.map(([, o]) => JSON.parse(o.body).action);
    test('goes on with the same attempt when the page was loaded anew while the person was in Telegram', async () => {
        const first = render(<TelegramBotLogin />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
        // The phone dropped the page, or the page of the bot took its place inside Instagram.
        first.unmount();
        (fetch as jest.Mock).mockClear();
        await act(async () => { render(<TelegramBotLogin />); });
        expect(screen.getByText('ABC123')).toBeTruthy();
        await act(async () => { jest.advanceTimersByTime(1600); });
        expect(screen.getByRole('button', { name: 'auth.botLogin.finish' })).toBeTruthy();
        expect(actions()).toEqual(['status']);
    });
    test('a closed or an expired attempt does not come back', async () => {
        const first = render(<TelegramBotLogin />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegramCancel' })); });
        first.unmount();
        const second = render(<TelegramBotLogin />);
        expect(screen.queryByRole('dialog')).toBeNull();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
        second.unmount();
        jest.setSystemTime(Date.now() + 301000);
        await act(async () => { render(<TelegramBotLogin />); });
        expect(screen.queryByRole('dialog')).toBeNull();
    });
    test.each([
        ['their cabinet, which the server knows', '/', '/staff', '/staff'],
        ['the page they came from', '/b/e2e-salon/booking?step=5', '/b/e2e-salon/booking?step=5', '/b/e2e-salon/booking?step=5'],
        ['the page they came from, if the server is older and names none', '/b/e2e-salon', undefined, '/b/e2e-salon'],
    ])('the person goes to %s (B-117)', async (_name, redirectTo, redirect, place) => {
        const location = Object.getOwnPropertyDescriptor(window, 'location')!;
        const assign = jest.fn();
        Object.defineProperty(window, 'location', { configurable: true, value: { origin: 'https://kelchi.kg', assign } });
        const answers: Record<string, object> = {
            create: { token: 't'.repeat(32), botDeepLink: 'https://t.me/test_bot?start=kw1_test', code: 'ABC123', expiresAt: new Date(Date.now() + 300000).toISOString() },
            status: { status: 'approved', account: { id: 123, name: 'Test account' } },
            finish: { status: 'signed_in', redirect },
        };
        global.fetch = jest.fn(async (_, options) => ({ ok: true, json: async () => ({ ok: true, data: answers[JSON.parse(options?.body as string).action] }) }) as Response);
        try {
            render(<TelegramBotLogin redirectTo={redirectTo} />);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
            await act(async () => { jest.advanceTimersByTime(1600); });
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.botLogin.finish' })); });
            const finish = (fetch as jest.Mock).mock.calls.map(([, o]) => JSON.parse(o.body)).find(({ action }) => action === 'finish');
            expect(finish).toEqual({ action: 'finish', token: 't'.repeat(32), telegramId: 123, redirect: redirectTo });
            expect(assign.mock.calls).toEqual([[place]]);
            // The next page is on its way: a second press would only be told that the attempt is closed.
            expect(screen.getByRole<HTMLButtonElement>('button', { name: 'auth.botLogin.finish' }).disabled).toBe(true);
        } finally {
            Object.defineProperty(window, 'location', location);
        }
    });
    describe('a Telegram nobody has signed in with yet (W-026)', () => {
        const bodies = () => (fetch as jest.Mock).mock.calls.map(([, o]) => JSON.parse(o.body));
        beforeEach(async () => {
            const usual = (global.fetch as jest.Mock).getMockImplementation()!;
            (global.fetch as jest.Mock).mockImplementation(async (address, options) => (JSON.parse(options.body).action === 'finish'
                ? { ok: true, json: async () => ({ ok: true, data: { status: 'new_account' } }) }
                : usual(address, options)));
            render(<TelegramBotLogin />);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
            await act(async () => { jest.advanceTimersByTime(1600); });
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.botLogin.finish' })); });
        });
        test('the person is asked, and only their yes makes an account', async () => {
            expect(screen.getByTestId('telegram-first-time')).toBeTruthy();
            expect(screen.queryByRole('button', { name: 'auth.botLogin.new' })).toBeNull();
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.botLogin.first.create' })); });
            expect(bodies().filter(({ action }) => action === 'finish').map(({ createAccount }) => createAccount)).toEqual([undefined, true]);
        });
        test('«У меня уже есть аккаунт» closes the attempt and goes back to the other ways', async () => {
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.botLogin.first.have' })); });
            expect(screen.queryByRole('dialog')).toBeNull();
            expect(bodies().filter(({ action }) => action === 'finish')).toHaveLength(1);
        });
    });
    test('a refused sign-in can be tried again', async () => {
        const answer = global.fetch as jest.Mock;
        const usual = answer.getMockImplementation()!;
        answer.mockImplementation(async (address, options) => (JSON.parse(options.body).action === 'finish'
            ? { ok: false, json: async () => ({ ok: false, message: 'Запрос закрыт' }) }
            : usual(address, options)));
        render(<TelegramBotLogin />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.signIn.telegram' })); });
        await act(async () => { jest.advanceTimersByTime(1600); });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.botLogin.finish' })); });
        expect(screen.getByRole('alert').textContent).toBe('Запрос закрыт');
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'auth.botLogin.new' })); });
        expect(screen.getByText('ABC123')).toBeTruthy();
    });
    test('blocks external redirect destinations, including protocol-relative and backslash forms', () => {
        for (const value of ['https://evil.test/', '//evil.test/', '\\\\evil.test/', 'javascript:alert(1)']) {
            expect(safeTelegramLoginRedirect(value, 'https://kezek.test')).toBe('/');
        }
        expect(safeTelegramLoginRedirect('/dashboard?tab=staff', 'https://kezek.test')).toBe('/dashboard?tab=staff');
    });
});
