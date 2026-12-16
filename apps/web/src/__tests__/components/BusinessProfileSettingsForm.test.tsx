/** @jest-environment jsdom */

import { act, fireEvent, render, screen } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import BusinessInfo from '@/app/b/[slug]/BusinessInfo';
import { BusinessProfileSettingsForm } from '@/app/dashboard/settings/BusinessProfileSettingsForm';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ prefetchQuery: jest.fn() }) }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/components/business/PublicContactActions', () => ({ PublicContactActions: () => null }));
jest.mock('@/app/b/[slug]/queue/WalkInQueueBlock', () => ({ WalkInQueueBlock: () => null }));
jest.mock('@/app/b/[slug]/hooks/useBookingData', () => ({ useServiceStaff: () => ({ data: [] }) }));
jest.mock('@/app/b/[slug]/hooks/useBookingWindowLocations', () => ({ useBookingWindowLocations: () => ({ answer: null, loading: false }) }));

const t = (key: string, fallback?: string) => ru[key as keyof typeof ru] ?? fallback ?? key;
const LOGO = 'https://db.test/storage/v1/object/public/avatars/business-logos/biz-1/1.png';

function respond(body: unknown, status = 200) {
    return Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
}

beforeEach(() => {
    (useLanguage as jest.Mock).mockReturnValue({ locale: 'ru', t });
    global.fetch = jest.fn();
});

describe('BusinessProfileSettingsForm', () => {
    it('saves the description through the settings route', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: true, data: { description: 'Уютный салон' } }));
        render(<BusinessProfileSettingsForm bizId="biz-1" initial={{ description: null, logo_url: null }} />);

        fireEvent.change(screen.getByLabelText(ru['business.profileSettings.descriptionLabel']), { target: { value: ' Уютный салон ' } });
        expect(screen.getByTestId('business-description-counter').textContent).toBe('12 из 500');
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['business.profileSettings.descriptionSave'] })); });

        expect(global.fetch).toHaveBeenCalledWith('/api/dashboard/contact-settings', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ description: ' Уютный салон ' }),
        }));
        expect(screen.getByText(ru['business.profileSettings.descriptionSaved'])).toBeTruthy();
    });

    it('does not send a description over 500 characters', () => {
        render(<BusinessProfileSettingsForm bizId="biz-1" initial={{ description: null, logo_url: null }} />);

        fireEvent.change(screen.getByLabelText(ru['business.profileSettings.descriptionLabel']), { target: { value: 'а'.repeat(501) } });

        expect(screen.getByTestId('business-description-counter').textContent).toBe(ru['business.profileSettings.descriptionTooLong']);
        expect((screen.getByRole('button', { name: ru['business.profileSettings.descriptionSave'] }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('uploads a photo and shows it', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: true, data: { logo_url: LOGO } }));
        render(<BusinessProfileSettingsForm bizId="biz-1" initial={{ description: null, logo_url: null }} />);

        const photo = new File([Uint8Array.from([0x89, 0x50])], 'logo.png', { type: 'image/png' });
        await act(async () => { fireEvent.change(screen.getByTestId('business-logo-input'), { target: { files: [photo] } }); });

        const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(url).toBe('/api/dashboard/business-logo');
        expect(init.method).toBe('POST');
        expect((init.body as FormData).get('file')).toBe(photo);
        expect(screen.getByAltText(ru['business.profileSettings.photoAlt']).getAttribute('src')).toBe(LOGO);
        expect(screen.getByRole('button', { name: ru['business.profileSettings.photoChange'] })).toBeTruthy();
    });

    it.each([
        ['a GIF', new File(['x'], 'a.gif', { type: 'image/gif' }), 'business.profileSettings.photoWrongType'],
        ['a 6 MB photo', Object.defineProperty(new File(['x'], 'a.jpg', { type: 'image/jpeg' }), 'size', { value: 6 * 1024 * 1024 }), 'business.profileSettings.photoTooLarge'],
    ] as const)('checks %s before the upload', async (_name, photo, key) => {
        render(<BusinessProfileSettingsForm bizId="biz-1" initial={{ description: null, logo_url: null }} />);

        await act(async () => { fireEvent.change(screen.getByTestId('business-logo-input'), { target: { files: [photo] } }); });

        expect(global.fetch).not.toHaveBeenCalled();
        expect(screen.getByText(ru[key])).toBeTruthy();
    });

    it('removes the photo', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: true, data: { logo_url: null } }));
        render(<BusinessProfileSettingsForm bizId="biz-1" initial={{ description: 'Салон', logo_url: LOGO }} />);

        await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['business.profileSettings.photoRemove'] })); });

        expect(global.fetch).toHaveBeenCalledWith('/api/dashboard/business-logo', { method: 'DELETE', headers: { 'x-kezek-biz-id': 'biz-1' } });
        expect(screen.queryByAltText(ru['business.profileSettings.photoAlt'])).toBeNull();
        expect(screen.getByText(ru['business.profileSettings.photoRemoved'])).toBeTruthy();
    });

    it('shows the server message when the upload is refused', async () => {
        (global.fetch as jest.Mock).mockReturnValue(respond({ ok: false, message: 'Подойдёт фото в формате JPEG, PNG или WebP' }, 400));
        render(<BusinessProfileSettingsForm bizId="biz-1" initial={{ description: null, logo_url: null }} />);

        await act(async () => {
            fireEvent.change(screen.getByTestId('business-logo-input'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
        });

        expect(screen.getByText('Подойдёт фото в формате JPEG, PNG или WebP')).toBeTruthy();
    });
});

describe('the public page shows the salon description and photo', () => {
    const data = {
        biz: { id: 'biz-1', slug: 'salon', name: 'Salon One', address: '', phones: [], rating_score: null, description: 'Уютный салон в центре', logo_url: LOGO },
        branches: [{ id: 'br-1', name: 'Центр', rating_score: null }],
        services: [],
        staff: [],
    };

    it('with them', () => {
        render(<BusinessInfo data={data} />);

        expect(screen.getByText('Уютный салон в центре')).toBeTruthy();
        expect(screen.getByTestId('salon-thumb-image').getAttribute('src')).toContain('business-logos/biz-1/1.png');
    });

    it('without them', () => {
        render(<BusinessInfo data={{ ...data, biz: { ...data.biz, description: null, logo_url: null } }} />);

        expect(screen.queryByTestId('salon-thumb-image')).toBeNull();
        expect(screen.queryByText('Уютный салон в центре')).toBeNull();
    });
});
