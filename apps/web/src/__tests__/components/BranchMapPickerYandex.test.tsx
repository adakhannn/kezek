/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import BranchMapPickerYandex from '@/components/admin/branches/BranchMapPickerYandex';
import { logWarn } from '@/lib/log';
import { loadYandexMaps } from '@/lib/yamaps';

jest.mock('@/lib/yamaps', () => ({
    loadYandexMaps: jest.fn().mockRejectedValue(new Error('controlled map failure')),
}));

jest.mock('@/lib/log', () => ({
    logWarn: jest.fn(),
}));

describe('BranchMapPickerYandex localization', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (loadYandexMaps as jest.Mock).mockRejectedValue(new Error('controlled map failure'));
        document.cookie = 'kezek_lang=en; path=/';
        window.localStorage.setItem('kezek_locale', 'en');
    });

    it('localizes map guidance and its recoverable error state', async () => {
        render(
            <LanguageProvider>
                <BranchMapPickerYandex onPick={jest.fn()} />
            </LanguageProvider>,
        );

        expect(await screen.findByText('Could not load the map')).toBeTruthy();
        expect(screen.getByText('The map is temporarily unavailable. Enter the branch address manually.')).toBeTruthy();
        expect(screen.getByText('Move the marker or select an address using map search.')).toBeTruthy();
        expect(screen.getByText('Yandex Maps')).toBeTruthy();
        expect(logWarn).toHaveBeenCalledWith(
            'BranchMapPicker',
            'Yandex Maps is temporarily unavailable',
            expect.any(Error),
        );

        const callsBeforeRetry = (loadYandexMaps as jest.Mock).mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: 'Retry map loading' }));
        await waitFor(() => expect(loadYandexMaps).toHaveBeenCalledTimes(callsBeforeRetry + 1));
    });

    it('a press anywhere on the map marks the branch: the places of Yandex itself are off (B-081)', async () => {
        const options: unknown[] = [];
        let press: (event: { get: () => [number, number] }) => Promise<void> = async () => {};
        const add = jest.fn();
        class YandexMap {
            controls = { add };
            geoObjects = { add };
            events = { add: (_type: string, handler: typeof press) => { press = handler; } };
            constructor(_element: HTMLElement, _state: object, given: object) { options.push(given); }
            destroy() {}
        }
        class Control { events = { add }; }
        (loadYandexMaps as jest.Mock).mockResolvedValue({
            Map: YandexMap, Placemark: Control, control: { ZoomControl: Control, GeolocationControl: Control, SearchControl: Control },
            geocode: async () => ({ geoObjects: { get: () => undefined } }),
        });
        const onPick = jest.fn();
        render(<LanguageProvider><BranchMapPickerYandex onPick={onPick} /></LanguageProvider>);
        await waitFor(() => expect(options.at(-1)).toEqual({ yandexMapDisablePoiInteractivity: true }));
        await press({ get: () => [40.5, 72.8] });
        expect(onPick).toHaveBeenCalledWith(40.5, 72.8, undefined);
    });
});
