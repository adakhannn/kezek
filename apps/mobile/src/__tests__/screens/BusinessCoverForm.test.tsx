import React from 'react';
import * as ImagePicker from 'expo-image-picker';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createTranslate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { checkCoverFile, removeBusinessCover, uploadBusinessCover } from '../../lib/businessCover';
import { LogoUploadError, MAX_LOGO_BYTES, uploadBusinessImage } from '../../lib/businessLogo';
import BusinessSettingsScreen from '../../screens/manage/catalog/BusinessSettingsScreen';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('../../lib/businessLogo', () => {
    const actual = jest.requireActual('../../lib/businessLogo');
    return { ...actual, uploadBusinessImage: jest.fn() };
});

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const t = createTranslate('ru');
const COVER = 'https://db.test/storage/v1/object/public/business-covers/biz-1/1.jpg';
const params = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const props = { navigation: { navigate: jest.fn(), goBack: jest.fn() }, route: { key: 'k', name: 'ManageSettings', params } } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const settings = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek', description: null, logo_url: null, cover_url: null };
const wide = { uri: 'file:///cover.jpg', mimeType: 'image/jpeg', fileSize: 900_000, width: 1920, height: 1080 };

function serve(initial: Record<string, unknown> = settings) {
    api.mockImplementation(async (endpoint: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') return { ok: true, data: { cover_url: null } };
        return endpoint.includes('contact-settings') ? { ok: true, data: initial } : { ok: true, data: null };
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <BusinessSettingsScreen {...props} />
    </QueryClientProvider>,
);

const pickNext = (asset: Record<string, unknown> | null) =>
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce(asset ? { canceled: false, assets: [asset] } : { canceled: true, assets: null });

beforeEach(() => jest.clearAllMocks());

describe('cover rules (the server limits)', () => {
    test('JPEG, PNG or WebP up to 5 MB, at least 640 × 360 in either orientation', () => {
        expect(checkCoverFile(wide)).toBe('ok');
        expect(checkCoverFile({ ...wide, width: 1080, height: 1920 })).toBe('ok');
        expect(checkCoverFile({ ...wide, width: 640, height: 360 })).toBe('ok');
        expect(checkCoverFile({ ...wide, width: 600, height: 400 })).toBe('tooSmall');
        expect(checkCoverFile({ ...wide, width: 1000, height: 300 })).toBe('tooSmall');
        expect(checkCoverFile({ ...wide, mimeType: 'image/heic' })).toBe('wrongType');
        expect(checkCoverFile({ ...wide, fileSize: MAX_LOGO_BYTES + 1 })).toBe('tooLarge');
        // Unknown size or pixels: the server decides.
        expect(checkCoverFile({ uri: 'x' })).toBe('ok');
    });

    test('the cover goes to its own route and answer field', async () => {
        (uploadBusinessImage as jest.Mock).mockResolvedValue(COVER);
        const onProgress = jest.fn();

        expect(await uploadBusinessCover('biz-1', wide, onProgress)).toBe(COVER);
        expect(uploadBusinessImage).toHaveBeenCalledWith('biz-1', { endpoint: '/api/dashboard/business-cover', field: 'cover_url', name: 'cover' }, wide, onProgress);

        api.mockResolvedValue({ ok: true });
        await removeBusinessCover('biz-1');
        expect(api).toHaveBeenCalledWith('/api/dashboard/business-cover', { method: 'DELETE' });
    });
});

describe('BusinessSettingsScreen: salon cover', () => {
    test('shows the empty 16:9 frame, picks a photo without cropping and previews it', async () => {
        serve();
        pickNext(wide);
        (uploadBusinessImage as jest.Mock).mockResolvedValue(COVER);
        renderScreen();

        expect(await screen.findByText(t('catalog.business.cover.empty'), {}, { timeout: 5000 })).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByTestId('settings-cover-frame').props.style).aspectRatio).toBeCloseTo(16 / 9);
        fireEvent.press(screen.getByTestId('settings-cover-pick'));

        expect(await screen.findByText(t('catalog.business.cover.saved'))).toBeTruthy();
        expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ allowsEditing: false }));
        expect(uploadBusinessImage).toHaveBeenCalledWith('biz-1', expect.objectContaining({ endpoint: '/api/dashboard/business-cover' }),
            { uri: wide.uri, mimeType: wide.mimeType, fileSize: wide.fileSize }, expect.any(Function));
        const image = screen.getByTestId('settings-cover-image');
        expect(image.props.source).toEqual({ uri: COVER });
        expect(image.props.resizeMode).toBe('cover');
        expect(screen.getByText(t('catalog.business.cover.change'))).toBeTruthy();
        expect(screen.getByTestId('settings-cover-remove')).toBeTruthy();
    });

    test('a too small photo is refused before the upload', async () => {
        serve();
        pickNext({ ...wide, width: 320, height: 180 });
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-cover-pick', {}, { timeout: 5000 }));

        expect(await screen.findByText(t('catalog.business.cover.tooSmall'))).toBeTruthy();
        expect(uploadBusinessImage).not.toHaveBeenCalled();
    });

    test('a cancelled pick changes nothing', async () => {
        serve();
        pickNext(null);
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-cover-pick', {}, { timeout: 5000 }));

        await waitFor(() => expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalled());
        expect(uploadBusinessImage).not.toHaveBeenCalled();
        expect(screen.getByText(t('catalog.business.cover.empty'))).toBeTruthy();
    });

    test('shows the server reason when the upload is refused and keeps the old cover', async () => {
        serve({ ...settings, cover_url: COVER });
        pickNext(wide);
        (uploadBusinessImage as jest.Mock).mockRejectedValue(new LogoUploadError('Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей', 400));
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-cover-pick', {}, { timeout: 5000 }));

        expect(await screen.findByText('Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей')).toBeTruthy();
        expect(screen.getByTestId('settings-cover-image').props.source).toEqual({ uri: COVER });
    });

    test('removes the cover', async () => {
        serve({ ...settings, cover_url: COVER });
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-cover-remove', {}, { timeout: 5000 }));

        expect(await screen.findByText(t('catalog.business.cover.removed'))).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/business-cover', { method: 'DELETE' });
        expect(screen.queryByTestId('settings-cover-image')).toBeNull();
        expect(screen.queryByTestId('settings-cover-remove')).toBeNull();
    });
});
