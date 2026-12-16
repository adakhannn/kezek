/** @jest-environment jsdom */

import { act, fireEvent, render, screen } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BusinessCoverSettingsForm } from '@/app/dashboard/settings/BusinessCoverSettingsForm';
import { BUSINESS_COVER_MAX_BYTES } from '@/lib/businessProfile';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const t = (key: string, fallback?: string) => ru[key as keyof typeof ru] ?? fallback ?? key;
const COVER = 'https://db.test/storage/v1/object/public/business-covers/biz-1/1.jpg';

function respond(body: unknown, status = 200) {
    return Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
}

const photo = (type = 'image/jpeg', size?: number) => {
    const file = new File([Uint8Array.from([0xff, 0xd8, 0xff])], 'cover.jpg', { type });
    if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
    return file;
};

beforeEach(() => {
    (useLanguage as jest.Mock).mockReturnValue({ locale: 'ru', t });
    global.fetch = jest.fn();
});

describe('BusinessCoverSettingsForm', () => {
    it('shows the empty frame and uploads a cover, then previews it 16:9', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: true, data: { cover_url: COVER } }));
        render(<BusinessCoverSettingsForm bizId="biz-1" initial={null} />);
        expect(screen.getByText(ru['business.coverSettings.empty'])).toBeTruthy();

        await act(async () => { fireEvent.change(screen.getByTestId('business-cover-input'), { target: { files: [photo()] } }); });

        const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(url).toBe('/api/dashboard/business-cover');
        expect(init.method).toBe('POST');
        expect((init.body as FormData).get('file')).toBeInstanceOf(File);
        const preview = screen.getByTestId('business-cover-preview') as HTMLImageElement;
        expect(preview.getAttribute('src')).toBe(COVER);
        expect(preview.className).toContain('object-cover');
        expect(preview.parentElement?.className).toContain('aspect-video');
        expect(screen.getByText(ru['business.coverSettings.saved'])).toBeTruthy();
        expect(screen.getByRole('button', { name: ru['business.coverSettings.change'] })).toBeTruthy();
    });

    it('replaces and removes an existing cover', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: true, data: { cover_url: null } }));
        render(<BusinessCoverSettingsForm bizId="biz-1" initial={COVER} />);
        expect(screen.getByRole('button', { name: ru['business.coverSettings.change'] })).toBeTruthy();

        await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['business.coverSettings.remove'] })); });

        expect(global.fetch).toHaveBeenCalledWith('/api/dashboard/business-cover', { method: 'DELETE', headers: { 'x-kezek-biz-id': 'biz-1' } });
        expect(screen.queryByTestId('business-cover-preview')).toBeNull();
        expect(screen.getByText(ru['business.coverSettings.removed'])).toBeTruthy();
        expect(screen.getByRole('button', { name: ru['business.coverSettings.upload'] })).toBeTruthy();
    });

    it('refuses a wrong type or a file over 5 MB without a request', async () => {
        render(<BusinessCoverSettingsForm bizId="biz-1" initial={null} />);

        await act(async () => { fireEvent.change(screen.getByTestId('business-cover-input'), { target: { files: [photo('image/gif')] } }); });
        expect(screen.getByText(ru['business.coverSettings.wrongType'])).toBeTruthy();

        await act(async () => { fireEvent.change(screen.getByTestId('business-cover-input'), { target: { files: [photo('image/jpeg', BUSINESS_COVER_MAX_BYTES + 1)] } }); });
        expect(screen.getByText(ru['business.coverSettings.tooLarge'])).toBeTruthy();
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('shows the server reason and keeps the previous cover', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: false, message: 'Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей' }, 400));
        render(<BusinessCoverSettingsForm bizId="biz-1" initial={COVER} />);

        await act(async () => { fireEvent.change(screen.getByTestId('business-cover-input'), { target: { files: [photo()] } }); });

        expect(screen.getByText('Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей')).toBeTruthy();
        expect(screen.getByTestId('business-cover-preview').getAttribute('src')).toBe(COVER);
    });

    it('has every text in ru, ky and en', () => {
        const keys = Object.keys(ru).filter((key) => key.startsWith('business.coverSettings.'));
        expect(keys.length).toBeGreaterThanOrEqual(11);
        for (const key of keys) {
            expect(ky[key as keyof typeof ky]).toBeTruthy();
            expect(en[key as keyof typeof en]).toBeTruthy();
            expect(ky[key as keyof typeof ky]).not.toBe(ru[key as keyof typeof ru]);
        }
    });
});
