import React from 'react';
import * as ImagePicker from 'expo-image-picker';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createTranslate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { checkLogoFile, LogoUploadError, MAX_LOGO_BYTES, removeBusinessLogo, uploadBusinessLogo } from '../../lib/businessLogo';
import BusinessSettingsScreen from '../../screens/manage/catalog/BusinessSettingsScreen';
import { descriptionLength } from '../../screens/manage/catalog/BusinessProfileForm';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('../../lib/businessLogo', () => {
    const actual = jest.requireActual('../../lib/businessLogo');
    return { ...actual, uploadBusinessLogo: jest.fn(), removeBusinessLogo: jest.fn() };
});

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const t = createTranslate('ru');
const LOGO = 'https://db.test/storage/v1/object/public/avatars/business-logos/biz-1/1.png';
const params = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const props = { navigation: { navigate: jest.fn(), goBack: jest.fn() }, route: { key: 'k', name: 'ManageSettings', params } } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const settings = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek', description: null, logo_url: null };

function serve(initial: Record<string, unknown> = settings, saved: Record<string, unknown> = {}) {
    api.mockImplementation(async (_endpoint: string, init?: RequestInit) => (init?.method === 'POST'
        ? { ok: true, data: { ...initial, ...saved } }
        : { ok: true, data: initial }));
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <BusinessSettingsScreen {...props} />
    </QueryClientProvider>,
);

beforeEach(() => jest.clearAllMocks());

describe('logo and description rules (the server limits)', () => {
    test('JPEG, PNG or WebP up to 5 MB', () => {
        expect(checkLogoFile({ uri: 'x', mimeType: 'image/png', fileSize: MAX_LOGO_BYTES })).toBe('ok');
        expect(checkLogoFile({ uri: 'x', mimeType: 'image/heic', fileSize: 10 })).toBe('wrongType');
        expect(checkLogoFile({ uri: 'x', mimeType: 'image/jpeg', fileSize: MAX_LOGO_BYTES + 1 })).toBe('tooLarge');
        expect(checkLogoFile({ uri: 'x' })).toBe('ok');
    });

    test('the description is counted after trimming, as code points', () => {
        expect(descriptionLength('  😀 а  ')).toBe(3);
    });
});

describe('BusinessSettingsScreen: description and photo (the website block)', () => {
    test('saves the description through the settings route', async () => {
        serve(settings, { description: 'Уютный салон' });
        renderScreen();

        fireEvent.changeText(await screen.findByTestId('settings-profile-description', {}, { timeout: 5000 }), 'Уютный салон');
        expect(screen.getByText('12 из 500')).toBeTruthy();
        fireEvent.press(screen.getByTestId('settings-profile-description-save'));

        await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/contact-settings', expect.objectContaining({ method: 'POST' })));
        const post = api.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
        expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({ description: 'Уютный салон' });
        expect(await screen.findByText(t('catalog.business.profile.descriptionSaved'))).toBeTruthy();
    });

    test('a description over 500 characters cannot be saved', async () => {
        serve();
        renderScreen();

        fireEvent.changeText(await screen.findByTestId('settings-profile-description', {}, { timeout: 5000 }), 'а'.repeat(501));

        expect(screen.getByText(t('catalog.business.profile.descriptionTooLong'))).toBeTruthy();
        fireEvent.press(screen.getByTestId('settings-profile-description-save'));
        expect(api.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false);
    });

    test('uploads the picked photo', async () => {
        serve();
        (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
            canceled: false,
            assets: [{ uri: 'file:///logo.png', mimeType: 'image/png', fileSize: 1000 }],
        });
        (uploadBusinessLogo as jest.Mock).mockResolvedValue(LOGO);
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-profile-photo-pick', {}, { timeout: 5000 }));

        expect(await screen.findByText(t('catalog.business.profile.photoSaved'))).toBeTruthy();
        expect(uploadBusinessLogo).toHaveBeenCalledWith('biz-1', { uri: 'file:///logo.png', mimeType: 'image/png', fileSize: 1000 }, expect.any(Function));
        expect(screen.getByTestId('settings-profile-photo-remove')).toBeTruthy();
    });

    test('a photo over 5 MB is refused before the upload', async () => {
        serve();
        (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
            canceled: false,
            assets: [{ uri: 'file:///big.jpg', mimeType: 'image/jpeg', fileSize: MAX_LOGO_BYTES + 1 }],
        });
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-profile-photo-pick', {}, { timeout: 5000 }));

        expect(await screen.findByText(t('catalog.business.profile.photoTooLarge'))).toBeTruthy();
        expect(uploadBusinessLogo).not.toHaveBeenCalled();
    });

    test('shows the server reason when the upload is refused', async () => {
        serve();
        (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
            canceled: false,
            assets: [{ uri: 'file:///logo.png', mimeType: 'image/png', fileSize: 1000 }],
        });
        (uploadBusinessLogo as jest.Mock).mockRejectedValue(new LogoUploadError('Подойдёт фото в формате JPEG, PNG или WebP', 400));
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-profile-photo-pick', {}, { timeout: 5000 }));

        expect(await screen.findByText('Подойдёт фото в формате JPEG, PNG или WebP')).toBeTruthy();
    });

    test('removes the photo', async () => {
        serve({ ...settings, logo_url: LOGO });
        (removeBusinessLogo as jest.Mock).mockResolvedValue(undefined);
        renderScreen();

        fireEvent.press(await screen.findByTestId('settings-profile-photo-remove', {}, { timeout: 5000 }));

        expect(await screen.findByText(t('catalog.business.profile.photoRemoved'))).toBeTruthy();
        expect(removeBusinessLogo).toHaveBeenCalledWith('biz-1');
        expect(screen.queryByTestId('settings-profile-photo-remove')).toBeNull();
    });
});
