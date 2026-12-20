/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { GuestTelegramReminders } from '@/app/booking/[id]/GuestTelegramReminders';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));

describe('GuestTelegramReminders (audit P10a)', () => {
    const tab = { opener: {}, location: { href: '' }, close: jest.fn() };
    beforeEach(() => {
        tab.location.href = '';
        jest.spyOn(window, 'open').mockReturnValue(tab as never);
    });
    afterEach(() => jest.restoreAllMocks());

    test('opens the bot link in a tab opened by the click', async () => {
        global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ ok: true, data: { url: 'https://t.me/kezek_auth_bot?start=gr_x' } }) }) as never;
        render(<GuestTelegramReminders bookingId="b-1" />);
        await act(async () => { fireEvent.click(screen.getByRole('button')); });
        expect(global.fetch).toHaveBeenCalledWith('/api/bookings/b-1/telegram-reminders', { method: 'POST' });
        expect(tab.opener).toBeNull();
        expect(tab.location.href).toBe('https://t.me/kezek_auth_bot?start=gr_x');
        expect(screen.getByRole('status').textContent).toBe('booking.guestTelegram.opened');
    });

    test('says so and closes the empty tab when there is no link', async () => {
        global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ ok: false }) }) as never;
        render(<GuestTelegramReminders bookingId="b-1" />);
        await act(async () => { fireEvent.click(screen.getByRole('button')); });
        expect(tab.close).toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toBe('booking.guestTelegram.failed');
    });
});
