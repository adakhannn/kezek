/** @jest-environment jsdom
 * @jest-environment-options {"url":"https://kezek.invalid/auth/sign-in"}
 */

import { act, render } from '@testing-library/react';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import { TelegramLoginWidget } from '@/components/auth/TelegramLoginWidget';
import { logError } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

const stableRouter = { refresh: jest.fn(), push: jest.fn() };
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { setSession: jest.fn() }, rpc: jest.fn() } }));
jest.mock('next/navigation', () => ({ useRouter: () => stableRouter }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/components/auth/TelegramAccountSwitchHelp', () => ({ TelegramAccountSwitchHelp: () => <p data-testid="switch-help" /> }));

describe('TelegramLoginWidget login failures (ARCH-04)', () => {
    const originalFetch = global.fetch;
    const mockFetch = jest.fn();
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        global.fetch = mockFetch;
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        global.fetch = originalFetch;
        consoleError.mockRestore();
    });

    async function authenticate() {
        const name = document.querySelector('script[data-onauth]')!
            .getAttribute('data-onauth')!.replace('(user)', '');
        const callback = (window as unknown as Record<string, (user: object) => Promise<void>>)[name];
        await act(async () => { await callback({ id: 123, auth_date: 123, hash: 'test' }); });
    }

    test('an unexpected failure is logged exactly once, without the message in the log text', async () => {
        const onError = jest.fn();
        mockFetch.mockResolvedValue({ json: async () => ({ ok: false, message: 'Server failure' }) });
        render(<TelegramLoginWidget onError={onError} />);
        await authenticate();
        expect(onError).toHaveBeenCalledWith('Server failure');
        expect(logError).toHaveBeenCalledTimes(1);
        expect(logError).toHaveBeenCalledWith('TelegramLoginWidget', 'Error during login', expect.any(Error));
        expect(consoleError).not.toHaveBeenCalled();
    });

    test.each([
        'Превышен лимит запросов. Попробуйте через 30 секунд.',
        'Rate limit exceeded',
        'Вход через Telegram временно недоступен. Обратитесь к администратору сайта.',
    ])('an expected rejection (%s) is shown but not logged', async (message) => {
        const onError = jest.fn();
        mockFetch.mockResolvedValue({ json: async () => ({ ok: false, message }) });
        render(<TelegramLoginWidget onError={onError} />);
        await authenticate();
        expect(onError).toHaveBeenCalledWith(message);
        expect(logError).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
    });
});

describe('where the widget leads (B-117)', () => {
    const ME = '11111111-1111-4111-8111-111111111111';
    const originalFetch = global.fetch;
    const location = Object.getOwnPropertyDescriptor(window, 'location')!;
    const assign = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        // The server names no page of its own: `redirect` of its answer is always the home page.
        global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true, data: { userId: ME, accessToken: 'a1', refreshToken: 'r1', redirect: '/' } }) })) as never;
        jest.mocked(supabase.auth.setSession).mockResolvedValue({ data: { user: { id: ME }, session: {} }, error: null } as never);
        jest.mocked(supabase.rpc).mockResolvedValue({ data: viewerAnswer(ME, { staff_card: true }), error: null } as never);
        Object.defineProperty(window, 'location', { configurable: true, value: { hostname: 'kezek.invalid', hash: '', assign } });
    });
    afterEach(() => {
        global.fetch = originalFetch;
        Object.defineProperty(window, 'location', location);
    });

    test.each([
        ['a master who pressed «Войти»: their work', '/', '/staff', 1],
        ['who came from the page of a place: back to it', '/b/e2e-salon/booking?step=5', '/b/e2e-salon/booking?step=5', 0],
        ['the app: its own address untouched', '/auth/callback-mobile?state=1', '/auth/callback-mobile?state=1', 0],
    ])('%s', async (_name, redirectTo, place, questions) => {
        const onError = jest.fn();
        render(<TelegramLoginWidget redirectTo={redirectTo} onError={onError} />);
        const name = document.querySelector('script[data-onauth]')!.getAttribute('data-onauth')!.replace('(user)', '');
        await act(async () => { await (window as unknown as Record<string, (user: object) => Promise<void>>)[name]({ id: 123, auth_date: 123, hash: 'test' }); });
        expect(onError).not.toHaveBeenCalled();
        expect(supabase.auth.setSession).toHaveBeenCalledWith({ access_token: 'a1', refresh_token: 'r1' });
        expect(assign.mock.calls).toEqual([[place]]);
        expect(supabase.rpc).toHaveBeenCalledTimes(questions);
    });
});

describe('TelegramLoginWidget without a widget (audit U2)', () => {
    test('no «другой аккаунт» hint before an error; the strip collapses when Telegram gives no widget', () => {
        jest.useFakeTimers();
        try {
            const { getByTestId, queryByTestId } = render(<TelegramLoginWidget redirectTo="/" />);
            expect(queryByTestId('switch-help')).toBeNull();
            expect(getByTestId('telegram-widget').className).not.toContain('hidden');
            act(() => { jest.advanceTimersByTime(6000); });
            expect(getByTestId('telegram-widget').className).toContain('hidden');
        } finally {
            jest.useRealTimers();
        }
    });

    test('the strip stays when Telegram put its button in', () => {
        jest.useFakeTimers();
        try {
            const { getByTestId } = render(<TelegramLoginWidget redirectTo="/" />);
            getByTestId('telegram-widget').appendChild(document.createElement('iframe'));
            act(() => { jest.advanceTimersByTime(6000); });
            expect(getByTestId('telegram-widget').className).not.toContain('hidden');
        } finally {
            jest.useRealTimers();
        }
    });
});
