/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { GuestKeepBooking } from '@/app/booking/[id]/GuestKeepBooking';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));

const renderBlock = () => render(<GuestKeepBooking bookingId="b-1" shareTitle="Салон Ак, Пт, 27 ноября, 10:00–11:00" />);
const click = (testId: string) => act(async () => { fireEvent.click(screen.getByTestId(testId)); });

describe('«Сохраните запись» of a guest (docs/BUGS.md B-040)', () => {
    afterEach(() => jest.restoreAllMocks());

    describe('Telegram (audit P10a)', () => {
        const tab = { opener: {}, location: { href: '' }, close: jest.fn() };
        beforeEach(() => {
            tab.location.href = '';
            jest.spyOn(window, 'open').mockReturnValue(tab as never);
        });

        test('opens the bot link in a tab opened by the click', async () => {
            global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ ok: true, data: { url: 'https://t.me/kezek_auth_bot?start=gr_x' } }) }) as never;
            renderBlock();
            await click('guest-telegram');
            expect(global.fetch).toHaveBeenCalledWith('/api/bookings/b-1/telegram-reminders', { method: 'POST' });
            expect(tab.opener).toBeNull();
            expect(tab.location.href).toBe('https://t.me/kezek_auth_bot?start=gr_x');
            expect(screen.getByRole('status').textContent).toBe('booking.guestTelegram.opened');
        });

        test('says so and closes the empty tab when there is no link', async () => {
            global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ ok: false }) }) as never;
            renderBlock();
            await click('guest-telegram');
            expect(tab.close).toHaveBeenCalled();
            expect(screen.getByRole('alert').textContent).toBe('booking.guestTelegram.failed');
        });
    });

    describe('the link', () => {
        const LINK = 'http://localhost/booking/b-1';
        const writeText = jest.fn();
        const share = jest.fn();
        const setNavigator = (name: 'clipboard' | 'share', value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true });
        const setPointer = (coarse: boolean) => { window.matchMedia = jest.fn().mockReturnValue({ matches: coarse }) as never; };
        beforeEach(() => {
            writeText.mockReset().mockResolvedValue(undefined);
            share.mockReset().mockResolvedValue(undefined);
            setNavigator('clipboard', { writeText });
            setNavigator('share', share);
            // The person came from the booking flow: the saved link has no ?created=1.
            window.history.replaceState(null, '', '/booking/b-1?created=1');
        });

        test('a phone opens its share sheet; closing it is not an error', async () => {
            setPointer(true);
            renderBlock();
            await click('guest-save-link');
            expect(share).toHaveBeenCalledWith({ title: 'Салон Ак, Пт, 27 ноября, 10:00–11:00', url: LINK });
            share.mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }));
            await click('guest-save-link');
            expect(writeText).not.toHaveBeenCalled();
            expect(screen.queryByRole('status')).toBeNull();
            expect(screen.queryByRole('alert')).toBeNull();
        });

        test('a computer copies the link, a phone too when it cannot share', async () => {
            setPointer(false);
            const { unmount } = renderBlock();
            await click('guest-save-link');
            expect(share).not.toHaveBeenCalled();
            expect(writeText).toHaveBeenCalledWith(LINK);
            expect(screen.getByRole('status').textContent).toBe('booking.keep.linkCopied');
            unmount();
            setPointer(true);
            share.mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
            renderBlock();
            await click('guest-save-link');
            expect(writeText).toHaveBeenCalledTimes(2);
        });

        test('says so when the browser does not copy', async () => {
            setPointer(false);
            writeText.mockRejectedValue(new Error('denied'));
            renderBlock();
            await click('guest-save-link');
            expect(screen.getByRole('alert').textContent).toBe('booking.keep.linkFailed');
        });
    });

    test('the calendar entry is a plain link: an iPhone offers to add the event', () => {
        renderBlock();
        const link = screen.getByTestId('booking-calendar');
        expect(link.getAttribute('href')).toBe('/api/bookings/b-1/calendar');
        expect(link.hasAttribute('download')).toBe(false);
    });
});
