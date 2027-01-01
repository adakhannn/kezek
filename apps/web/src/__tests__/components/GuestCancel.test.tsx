/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { GuestCancel } from '@/app/booking/[id]/GuestCancel';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: (key: string) => key }) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));

const answer = (ok: boolean, body: object) => { global.fetch = jest.fn().mockResolvedValue({ ok, json: async () => body }) as never; };
const click = (testId: string) => act(async () => { fireEvent.click(screen.getByTestId(testId)); });
const type = (value: string) => fireEvent.change(screen.getByTestId('guest-cancel-digits'), { target: { value } });

describe('«Отменить запись» of a guest (W-024)', () => {
    beforeEach(async () => {
        mockRefresh.mockReset();
        answer(true, { ok: true });
        render(<GuestCancel bookingId="b-1" />);
        await click('booking-guest-cancel');
    });

    test('takes four digits, sends them and shows the booking anew', async () => {
        type('0-1a119');
        expect(screen.getByTestId<HTMLInputElement>('guest-cancel-digits').value).toBe('0111');
        await click('guest-cancel-submit');
        expect(global.fetch).toHaveBeenCalledWith('/api/bookings/b-1/guest-cancel', expect.objectContaining({ method: 'POST', body: '{"phone_end":"0111"}' }));
        expect(mockRefresh).toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('fewer digits are not sent', async () => {
        type('01');
        await click('guest-cancel-submit');
        expect(global.fetch).not.toHaveBeenCalled();
        expect(screen.getByText('booking.guestCancel.digits')).toBeTruthy();
    });

    test('a refusal is shown and the dialog stays', async () => {
        answer(false, { ok: false, message: 'Цифры не совпали' });
        type('9999');
        await click('guest-cancel-submit');
        expect(screen.getByText('Цифры не совпали')).toBeTruthy();
        expect(mockRefresh).not.toHaveBeenCalled();
    });
});
