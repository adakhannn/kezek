/** @jest-environment jsdom
 * @jest-environment-options {"url":"https://kezek.invalid/auth/sign-in"}
 */

import { act, render } from '@testing-library/react';

import { TelegramLoginWidget } from '@/components/auth/TelegramLoginWidget';
import { logError } from '@/lib/log';

const stableRouter = { refresh: jest.fn(), push: jest.fn() };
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
