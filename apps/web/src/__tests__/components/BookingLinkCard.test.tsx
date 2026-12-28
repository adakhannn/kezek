/** @jest-environment jsdom */

import { act, fireEvent, render, screen } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingLinkCard } from '@/app/dashboard/components/home/BookingLinkCard';
import { publicBookingUrl } from '@/lib/bookingLink';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
const poster = jest.fn();
jest.mock('@/components/QrPosterDialog', () => ({
    QrPosterDialog: (props: { onClose: () => void }) => { poster(props); return <button type="button" onClick={props.onClose}>close the poster</button>; },
}));

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    (useLanguage as jest.Mock).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key as keyof typeof dictionary] ?? fallback ?? key });
    return dictionary;
}

const URL_VALUE = 'https://kelchi.kg/b/salon-one/booking';

function setNavigator({ clipboard, share }: { clipboard?: unknown; share?: unknown }) {
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
}

describe('publicBookingUrl', () => {
    const original = process.env.NEXT_PUBLIC_SITE_ORIGIN;
    afterEach(() => {
        if (original === undefined) delete process.env.NEXT_PUBLIC_SITE_ORIGIN;
        else process.env.NEXT_PUBLIC_SITE_ORIGIN = original;
    });

    it('is built from the site origin, kelchi.kg by default, never kezek.kg', () => {
        delete process.env.NEXT_PUBLIC_SITE_ORIGIN;
        expect(publicBookingUrl('salon-one')).toBe(URL_VALUE);
        process.env.NEXT_PUBLIC_SITE_ORIGIN = 'https://new-domain.example/';
        expect(publicBookingUrl('salon one')).toBe('https://new-domain.example/b/salon%20one/booking');
    });
});

describe('BookingLinkCard', () => {
    afterEach(() => setNavigator({}));

    it.each(['ru', 'ky', 'en'] as const)('shows the link and the buttons in %s', (locale) => {
        const dictionary = setLanguage(locale);

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);

        expect(screen.getByText(dictionary['dashboard.bookingLink.title'])).toBeTruthy();
        expect(screen.getByTestId('booking-link-url').textContent).toBe(URL_VALUE);
        expect(screen.getByTestId('booking-link-hint').textContent).toBe(dictionary['dashboard.bookingLink.description']);
        for (const key of ['dashboard.bookingLink.copy', 'dashboard.bookingLink.share', 'dashboard.bookingLink.qr'] as const) {
            expect(screen.getByRole('button', { name: dictionary[key] })).toBeTruthy();
        }
    });

    it('says the link starts working after the launch steps while the checklist is not ready', () => {
        const dictionary = setLanguage('ru');

        const { rerender } = render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready={false} bookable={false} />);
        expect(screen.getByTestId('booking-link-hint').textContent).toBe(dictionary['dashboard.bookingLink.notBookable']);
        // A new master without a schedule: the others can be booked already.
        rerender(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready={false} bookable />);
        expect(screen.getByTestId('booking-link-hint').textContent).toBe(dictionary['dashboard.bookingLink.notReady']);
    });

    it('says that a place out of the catalogue opens only by this link', () => {
        const dictionary = setLanguage('ru');
        const { rerender } = render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        expect(screen.queryByTestId('booking-link-only')).toBeNull();
        rerender(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable inCatalog={false} />);
        expect(screen.getByTestId('booking-link-only').textContent).toBe(dictionary['dashboard.bookingLink.linkOnly']);
    });

    it('copies the link', async () => {
        const dictionary = setLanguage('ru');
        const writeText = jest.fn().mockResolvedValue(undefined);
        setNavigator({ clipboard: { writeText } });

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.copy'] })); });

        expect(writeText).toHaveBeenCalledWith(URL_VALUE);
        expect(screen.getByRole('status').textContent).toBe(dictionary['dashboard.bookingLink.copied']);
    });

    it('asks to copy by hand when the clipboard is unavailable', async () => {
        const dictionary = setLanguage('ru');
        setNavigator({});

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.copy'] })); });

        expect(screen.getByRole('status').textContent).toBe(dictionary['dashboard.bookingLink.copyFailed']);
    });

    it('shares through the Web Share API', async () => {
        const dictionary = setLanguage('ru');
        const share = jest.fn().mockResolvedValue(undefined);
        const writeText = jest.fn();
        setNavigator({ share, clipboard: { writeText } });

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.share'] })); });

        expect(share).toHaveBeenCalledWith({ title: 'Salon One', text: 'Запишитесь онлайн в Salon One', url: URL_VALUE });
        expect(writeText).not.toHaveBeenCalled();
    });

    it('falls back to copying when the browser cannot share', async () => {
        const dictionary = setLanguage('ru');
        const writeText = jest.fn().mockResolvedValue(undefined);
        setNavigator({ clipboard: { writeText } });

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.share'] })); });

        expect(writeText).toHaveBeenCalledWith(URL_VALUE);
        expect(screen.getByRole('status').textContent).toBe(dictionary['dashboard.bookingLink.copied']);
    });

    it('does nothing more when the owner closes the share sheet', async () => {
        const dictionary = setLanguage('ru');
        const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
        const writeText = jest.fn();
        setNavigator({ share: jest.fn().mockRejectedValue(abort), clipboard: { writeText } });

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.share'] })); });

        expect(writeText).not.toHaveBeenCalled();
    });

    it('draws the QR code of the link in the browser and offers to download it', () => {
        const dictionary = setLanguage('ru');

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        expect(screen.queryByTestId('booking-link-qr')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.qr'] }));

        const qr = screen.getByRole('img', { name: dictionary['dashboard.bookingLink.qrAlt'] });
        expect(qr.tagName.toLowerCase()).toBe('svg');
        expect(qr.querySelectorAll('path').length).toBeGreaterThan(0);
        expect(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.qrDownload'] })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.qrHide'] }));
        expect(screen.queryByTestId('booking-link-qr')).toBeNull();
    });

    it('opens the poster of the same link', () => {
        const dictionary = setLanguage('ru');

        render(<BookingLinkCard url={URL_VALUE} bizName="Salon One" ready bookable />);
        fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.qr'] }));
        fireEvent.click(screen.getByRole('button', { name: dictionary['dashboard.bookingLink.poster'] }));

        expect(poster).toHaveBeenLastCalledWith(expect.objectContaining({ url: URL_VALUE, place: 'Salon One', fileName: 'kelchi-salon-one-poster' }));
        fireEvent.click(screen.getByRole('button', { name: 'close the poster' }));
        expect(screen.queryByRole('button', { name: 'close the poster' })).toBeNull();
    });
});
