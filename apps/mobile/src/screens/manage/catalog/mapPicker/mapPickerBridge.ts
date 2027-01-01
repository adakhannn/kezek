/*
 * The message bridge of the branch map picker (BranchMapPicker.tsx): the page in the WebView (mapPickerHtml.ts) posts events, React Native sends commands.
 * Pure functions only, so the contract is unit-tested.
 */
import { TOWN_VIEW } from '@shared-client/mapStyle';

import { isValidLatLon, readMapErrorReason, readPageMessage, type LatLon, type MapLoadErrorReason, type MapView } from '../../../../lib/maps/mapPage';

export type { LatLon } from '../../../../lib/maps/mapPage';

/** Every event the page posts carries this tag; other messages are ignored. */
export const MAP_PICKER_SOURCE = 'kezek-map-picker';

/** WebView -> React Native. */
export type MapPickerEvent =
    | { type: 'ready' }
    /** The entrance marked by hand: a press on the map or the mark carried to another place. */
    | { type: 'pick'; lat: number; lon: number }
    /** Where the map looks now: an address is searched for near it. */
    | { type: 'look'; lat: number; lon: number }
    | { type: 'error'; reason: MapLoadErrorReason };

/** React Native -> WebView: puts the mark (`mark`) or only brings the map there (`go`). */
export type MapPickerCommand = { type: 'mark' | 'go'; lat: number; lon: number; zoom?: number };

/** A posted message as a typed event; null for anything the picker page did not produce. */
export function parseMapPickerMessage(data: string): MapPickerEvent | null {
    const message = readPageMessage(data, MAP_PICKER_SOURCE);
    if (!message) return null;
    switch (message.type) {
        case 'ready':
            return { type: 'ready' };
        case 'pick':
        case 'look':
            return isValidLatLon(message.lat, message.lon)
                ? { type: message.type, lat: message.lat as number, lon: message.lon as number }
                : null;
        case 'error':
            return { type: 'error', reason: readMapErrorReason(message.reason) };
        default:
            return null;
    }
}

/** Where the map opens: on the marked entrance, else where the phone was last, else on the whole town. */
export function mapPickerStart(point: LatLon | null, phone: LatLon | null): MapView {
    if (point) return { ...point, zoom: 16 };
    return phone && isValidLatLon(phone.lat, phone.lon) ? { ...phone, zoom: 14 } : TOWN_VIEW;
}
