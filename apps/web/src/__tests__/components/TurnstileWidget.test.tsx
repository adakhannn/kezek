/** @jest-environment jsdom */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';

import { GuestBookingModal } from '@/app/b/[slug]/components/GuestBookingModal';
import { useGuestBooking } from '@/app/b/[slug]/hooks/useGuestBooking';
import { ru } from '@/app/_components/i18n/dictionaries';
import {
    __resetTurnstileScriptForTests,
    TURNSTILE_SCRIPT_URL,
    TurnstileWidget,
    type TurnstileApi,
} from '@/components/TurnstileWidget';
import { createGuestBookingRequest, QuickBookGuestClientError } from '@/lib/quickBookGuestClient';

jest.mock('@/lib/quickBookGuestClient', () => {
    const actual = jest.requireActual('@/lib/quickBookGuestClient');
    return { ...actual, createGuestBookingRequest: jest.fn() };
});
jest.mock('@/lib/funnelEvents', () => ({ getSessionId: jest.fn(), trackFunnelEvent: jest.fn() }));

const SITE_KEY = '1x00000000000000000000AA';
const t = (key: string, fallback?: string) => ru[key] ?? fallback ?? key;
const emptyForm = { client_name: '', client_phone: '', client_email: '' };

function fakeTurnstile() {
    const api = {
        render: jest.fn((_el: HTMLElement, _options: Parameters<TurnstileApi['render']>[1]) => 'widget-1'),
        reset: jest.fn(),
        remove: jest.fn(),
    };
    return api;
}

beforeEach(() => {
    jest.clearAllMocks();
    __resetTurnstileScriptForTests();
    delete window.turnstile;
    document.head.querySelectorAll('script').forEach((script) => script.remove());
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});

describe('TurnstileWidget', () => {
    test('renders nothing and loads no script without a site key', () => {
        const { container } = render(<TurnstileWidget action="guest_booking" locale="ru" onToken={jest.fn()} siteKey="" />);
        expect(container.innerHTML).toBe('');
        expect(document.head.querySelector('script')).toBeNull();
    });

    test('loads api.js once (explicit) and renders managed with the action and the page language', async () => {
        const onToken = jest.fn();
        render(<>
            <TurnstileWidget action="guest_booking" locale="en" onToken={onToken} siteKey={SITE_KEY} />
            <TurnstileWidget action="guest_booking" locale="en" onToken={jest.fn()} siteKey={SITE_KEY} />
        </>);
        const scripts = document.head.querySelectorAll('script');
        expect(scripts).toHaveLength(1);
        expect(scripts[0].getAttribute('src')).toBe(TURNSTILE_SCRIPT_URL);

        const api = fakeTurnstile();
        window.turnstile = api;
        await act(async () => { scripts[0].dispatchEvent(new Event('load')); });
        await waitFor(() => expect(api.render).toHaveBeenCalledTimes(2));
        const options = api.render.mock.calls[0][1];
        expect(options).toMatchObject({ sitekey: SITE_KEY, action: 'guest_booking', language: 'en' });
        act(() => options.callback?.('token-1'));
        expect(onToken).toHaveBeenCalledWith('token-1');
        act(() => options['expired-callback']?.());
        expect(onToken).toHaveBeenLastCalledWith(null);
    });

    test('Kyrgyz falls back to Russian (Turnstile has no ky); a new resetKey resets the widget and clears the token', async () => {
        const api = fakeTurnstile();
        window.turnstile = api;
        const onToken = jest.fn();
        const { rerender } = render(<TurnstileWidget action="guest_booking" locale="ky" onToken={onToken} siteKey={SITE_KEY} resetKey={0} />);
        await waitFor(() => expect(api.render).toHaveBeenCalled());
        expect(api.render.mock.calls[0][1].language).toBe('ru');
        rerender(<TurnstileWidget action="guest_booking" locale="ky" onToken={onToken} siteKey={SITE_KEY} resetKey={1} />);
        expect(api.reset).toHaveBeenCalledWith('widget-1');
        expect(onToken).toHaveBeenLastCalledWith(null);
    });
});

describe('GuestBookingModal captcha gating', () => {
    const modal = (captcha?: Parameters<typeof GuestBookingModal>[0]['captcha']) => (
        <GuestBookingModal isOpen loading={false} form={emptyForm} onClose={jest.fn()} onFormChange={jest.fn()}
            onSubmit={jest.fn()} t={t} captcha={captcha} />
    );
    const submit = () => screen.getByRole('button', { name: ru['booking.guest.book'] }) as HTMLButtonElement;

    test('without a site key there is no widget, no hint and submit stays enabled', () => {
        render(modal({ required: false, token: null, resetKey: 0, locale: 'ru', onToken: jest.fn() }));
        expect(screen.queryByTestId('turnstile-widget')).toBeNull();
        expect(screen.queryByText(ru['booking.guest.captchaHint'])).toBeNull();
        expect(submit().disabled).toBe(false);
    });

    test('with a site key: widget and hint, submit disabled until a token exists', () => {
        process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = SITE_KEY;
        window.turnstile = fakeTurnstile();
        const { rerender } = render(modal({ required: true, token: null, resetKey: 0, locale: 'ru', onToken: jest.fn() }));
        expect(screen.getByTestId('turnstile-widget')).toBeTruthy();
        expect(screen.getByText(ru['booking.guest.captchaHint'])).toBeTruthy();
        expect(submit().disabled).toBe(true);
        rerender(modal({ required: true, token: 'tok', resetKey: 0, locale: 'ru', onToken: jest.fn() }));
        expect(screen.queryByText(ru['booking.guest.captchaHint'])).toBeNull();
        expect(submit().disabled).toBe(false);
    });
});

describe('useGuestBooking captcha flow', () => {
    const hook = (showError = jest.fn()) => renderHook(() => useGuestBooking({
        bizId: 'biz', businessTz: 'Asia/Bishkek', branchId: 'branch', staffId: 'staff',
        services: [{ id: 'service', branch_id: 'branch', name_ru: 'Test', duration_min: 60, price_from: 100, price_to: 300 }],
        t, feedback: { showError },
    }));
    const fill = (result: ReturnType<typeof hook>['result']) => act(() => {
        result.current.openModal(new Date('2035-10-12T03:00:00Z'));
        result.current.setForm({ client_name: 'Synthetic Guest', client_phone: '+996555123456', client_email: '' });
    });

    test('without a site key the guest books as before, without a token', async () => {
        (createGuestBookingRequest as jest.Mock).mockRejectedValue(new Error('stop'));
        const { result } = hook();
        expect(result.current.captchaRequired).toBe(false);
        fill(result);
        await act(async () => { await result.current.createGuestBooking(); });
        expect(createGuestBookingRequest).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ captchaToken: null }));
    });

    test('with a site key: no token, no request; the token is sent; a failure resets the widget', async () => {
        process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = SITE_KEY;
        const showError = jest.fn();
        const { result } = hook(showError);
        expect(result.current.captchaRequired).toBe(true);
        fill(result);
        await act(async () => { await result.current.createGuestBooking(); });
        expect(showError).toHaveBeenCalledWith(ru['booking.guest.captchaHint']);
        expect(createGuestBookingRequest).not.toHaveBeenCalled();

        (createGuestBookingRequest as jest.Mock).mockRejectedValue(
            new QuickBookGuestClientError('server text', { status: 400, code: 'captcha_failed' }),
        );
        act(() => result.current.setCaptchaToken('tok-1'));
        await act(async () => { await result.current.createGuestBooking(); });
        expect(createGuestBookingRequest).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ captchaToken: 'tok-1' }));
        expect(showError).toHaveBeenLastCalledWith(ru['booking.guest.captchaFailed']);
        expect(result.current.captchaToken).toBeNull();
        expect(result.current.captchaResetKey).toBe(1);
    });
});

test('the submit button is clickable once a token is set', () => {
    const onSubmit = jest.fn();
    render(<GuestBookingModal isOpen loading={false} form={emptyForm} onClose={jest.fn()} onFormChange={jest.fn()}
        onSubmit={onSubmit} t={t} captcha={{ required: true, token: 'tok', resetKey: 0, locale: 'ru', onToken: jest.fn() }} />);
    fireEvent.click(screen.getByRole('button', { name: ru['booking.guest.book'] }));
    expect(onSubmit).toHaveBeenCalled();
});
