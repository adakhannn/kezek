/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { QrPosterDialog } from '@/components/QrPosterDialog';
import { logError } from '@/lib/log';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    (useLanguage as jest.Mock).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key as keyof typeof dictionary] ?? fallback ?? key });
    return dictionary;
}

const LINK = 'https://kelchi.kg/b/salon-one/booking';
const drawing = { drawImage: jest.fn(), translate: jest.fn(), scale: jest.fn(), fill: jest.fn(), fillStyle: '' };
const decode = jest.fn();
let sheet: { width: number; height: number } | null = null;

beforeEach(() => {
    jest.clearAllMocks();
    sheet = null;
    decode.mockResolvedValue(undefined);
    Object.assign(HTMLImageElement.prototype, { decode });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 2048 });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', { configurable: true, get: () => 3072 });
    HTMLCanvasElement.prototype.getContext = jest.fn(() => drawing) as never;
    HTMLCanvasElement.prototype.toBlob = function toBlob(this: HTMLCanvasElement, done: BlobCallback) {
        sheet = { width: this.width, height: this.height };
        done(new Blob(['poster'], { type: 'image/png' }));
    };
    Object.assign(globalThis, { Path2D: class { constructor(public dots: string) {} } });
    URL.createObjectURL = jest.fn(() => 'blob:poster');
    URL.revokeObjectURL = jest.fn();
});

const open = (onClose = jest.fn()) => render(<QrPosterDialog url={LINK} place="Salon One" fileName="kelchi-salon-one-poster" onClose={onClose} />);

describe('QrPosterDialog', () => {
    it.each(['ru', 'ky', 'en'] as const)('shows the poster and saves the same picture in %s', async (locale) => {
        const dictionary = setLanguage(locale);
        open();

        const picture = await screen.findByRole('img', { name: dictionary['qr.alt'] });
        const link = screen.getByRole('link', { name: dictionary['qr.download'] });
        expect(link.getAttribute('href')).toBe(picture.getAttribute('src'));
        expect(link.getAttribute('download')).toBe('kelchi-salon-one-poster.png');
        expect(screen.getByRole('dialog', { name: dictionary['qr.title'] })).toBeTruthy();
        expect(screen.getByText('Salon One')).toBeTruthy();
    });

    it('draws the sheet in the size of the template, whatever the screen is', async () => {
        setLanguage('ru');
        open();
        await screen.findByRole('link');

        expect(sheet).toEqual({ width: 2048, height: 3072 });
        // The code stands in the white square with an empty border of four dots, in whole pixels.
        const [[dot]] = drawing.scale.mock.calls;
        const [[left, top]] = drawing.translate.mock.calls;
        expect(Number.isInteger(dot) && Number.isInteger(left) && Number.isInteger(top)).toBe(true);
        expect(left - 502).toBeGreaterThanOrEqual(4 * dot);
        expect(top - 1250).toBe(left - 502);
        expect(drawing.fill.mock.calls[0][0].dots).toMatch(/^M/);
    });

    it('says when the poster could not be drawn and tries again', async () => {
        const dictionary = setLanguage('ru');
        decode.mockRejectedValueOnce(new Error('offline'));
        open();

        expect((await screen.findByRole('alert')).textContent).toBe(dictionary['qr.failed']);
        expect(logError).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: dictionary['qr.retry'] }));

        expect(await screen.findByRole('link', { name: dictionary['qr.download'] })).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('frees the picture when the window is closed', async () => {
        setLanguage('ru');
        const { unmount } = open();
        await screen.findByRole('link');
        unmount();
        await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:poster'));
    });
});
