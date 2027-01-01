import { mapCommandScript, readMapSources } from '../../lib/maps/mapPage';
import { applyMapPick, applyOwnPlace, mapPickerPointFrom, NEW_BRANCH_FORM } from '../../screens/manage/catalog/branchForm';
import { MAP_PICKER_SOURCE, mapPickerStart, parseMapPickerMessage, type MapPickerCommand } from '../../screens/manage/catalog/mapPicker/mapPickerBridge';
import { buildMapPickerHtml } from '../../screens/manage/catalog/mapPicker/mapPickerHtml';
import { openMapPage } from '../mapPageInTest';

const ENTRANCE = { lat: 40.5283, lon: 72.7975 };

describe('map picker bridge: WebView -> React Native', () => {
    const msg = (body: Record<string, unknown>) => JSON.stringify({ source: MAP_PICKER_SOURCE, ...body });

    test('parses the events the page posts', () => {
        expect(parseMapPickerMessage(msg({ type: 'ready' }))).toEqual({ type: 'ready' });
        expect(parseMapPickerMessage(msg({ type: 'pick', ...ENTRANCE }))).toEqual({ type: 'pick', ...ENTRANCE });
        expect(parseMapPickerMessage(msg({ type: 'look', ...ENTRANCE }))).toEqual({ type: 'look', ...ENTRANCE });
        expect(parseMapPickerMessage(msg({ type: 'error', reason: 'data' }))).toEqual({ type: 'error', reason: 'data' });
        expect(parseMapPickerMessage(msg({ type: 'error', reason: 'other' }))).toEqual({ type: 'error', reason: 'init' });
    });

    test('ignores foreign, malformed and out-of-range messages', () => {
        for (const text of ['not json', 'null', '[]', JSON.stringify({ type: 'ready' }), JSON.stringify({ type: 'pick', ...ENTRANCE, source: 'kezek-branch-map' }),
            msg({ type: 'unknown' }), msg({ type: 'pick', lat: 91, lon: 74 }), msg({ type: 'pick', lat: '42', lon: 74 }), msg({ type: 'look', lat: 42 })]) {
            expect(parseMapPickerMessage(text)).toBeNull();
        }
    });
});

test('the map opens on the entrance, else near the phone, else on the whole town', () => {
    const phone = { lat: 42.8746, lon: 74.5698 };
    expect(mapPickerStart(ENTRANCE, phone)).toEqual({ ...ENTRANCE, zoom: 16 });
    expect(mapPickerStart(null, phone)).toEqual({ ...phone, zoom: 14 });
    expect(mapPickerStart(null, { lat: Number.NaN, lon: 74 })).toMatchObject({ lat: 40.5146, lon: 72.803 });
    expect(mapPickerStart(null, null)).toMatchObject({ lat: 40.5146, lon: 72.803, zoom: 11.3 });
});

describe('map picker page (mapPickerHtml)', () => {
    const open = async (mark: typeof ENTRANCE | null = null) => {
        const page = await openMapPage(buildMapPickerHtml({
            locale: 'ru', title: 'Место филиала', markLabel: 'Место филиала', sources: readMapSources(null), baseUrl: 'https://kelchi.kg/', start: mapPickerStart(mark, null), mark,
        }));
        page.map.arrive();
        return { ...page, tell: (command: MapPickerCommand) => page.run(mapCommandScript(command)) };
    };

    test('a press on the map puts the mark there and is told; the next one carries it', async () => {
        const { map, marks, said, posted } = await open();
        // Before anything else the app learns where the map looks: the first search is asked for near it.
        expect(posted).toEqual([{ type: 'look', lat: 40.5146, lon: 72.803, source: MAP_PICKER_SOURCE }, { type: 'ready', source: MAP_PICKER_SOURCE }]);
        expect(marks).toHaveLength(0);
        map.press(40.5, 72.8);
        expect(said()).toEqual({ type: 'pick', lat: 40.5, lon: 72.8 });
        map.press(40.6, 72.9);
        expect(said()).toEqual({ type: 'pick', lat: 40.6, lon: 72.9 });
        expect(marks.map(({ place }) => place)).toEqual([{ lat: 40.6, lng: 72.9 }]);
    });

    test('the entrance marked before stands there; it can be carried, and a press on it changes nothing', async () => {
        const { map, marks: [mark], said, posted } = await open(ENTRANCE);
        expect(map.options).toMatchObject({ center: [72.7975, 40.5283], zoom: 16 });
        expect(mark.place).toEqual({ lat: 40.5283, lng: 72.7975 });
        expect(mark.options).toMatchObject({ draggable: true, anchor: 'bottom', element: { attributes: { role: 'img', 'aria-label': 'Место филиала' } } });
        map.press(0, 0, mark.options.element);
        expect(said()).toEqual({ type: 'ready' });

        mark.setLngLat([72.8, 40.53]).fire('dragend');
        expect(said()).toEqual({ type: 'pick', lat: 40.53, lon: 72.8 });
    });

    test('a late answer does not take the mark out of the hand', async () => {
        const { marks: [mark], tell, said } = await open(ENTRANCE);
        mark.fire('dragstart');
        tell({ type: 'mark', lat: 40.6, lon: 72.9, zoom: 17 });
        expect(mark.place).toEqual({ lat: 40.5283, lng: 72.7975 });
        mark.setLngLat([72.8, 40.53]).fire('dragend');
        expect(said()).toEqual({ type: 'pick', lat: 40.53, lon: 72.8 });
        tell({ type: 'mark', lat: 40.6, lon: 72.9, zoom: 17 });
        expect(mark.place).toEqual({ lat: 40.6, lng: 72.9 });
    });

    test('the app puts the mark or only goes there; neither is told back as a press', async () => {
        const { map, marks, tell, said } = await open();
        tell({ type: 'go', lat: 40.5, lon: 72.8, zoom: 15 });
        expect(marks).toHaveLength(0);
        expect(map.moves).toEqual([{ how: 'flyTo', to: { center: [72.8, 40.5], zoom: 15, duration: 700 } }]);
        tell({ type: 'mark', ...ENTRANCE, zoom: 17 });
        expect(marks.map(({ place }) => place)).toEqual([{ lat: 40.5283, lng: 72.7975 }]);
        expect(map.moves[1].to).toMatchObject({ center: [72.7975, 40.5283], zoom: 17 });
        expect(said()).toEqual({ type: 'ready' });

        // Where the map has come to rest: an address is looked for near it.
        map.centre = [72.79, 40.52];
        map.fire('moveend');
        expect(said()).toEqual({ type: 'look', lat: 40.52, lon: 72.79 });
    });
});

describe('branch form wiring of the picker', () => {
    const typed = { ...NEW_BRANCH_FORM, name: 'Центр', address: 'Как ввели' };

    test('the picker opens on valid form coordinates only', () => {
        expect(mapPickerPointFrom({ lat: '42,8746', lon: ' 74.5698 ' })).toEqual({ lat: 42.8746, lon: 74.5698 });
        expect(mapPickerPointFrom({ lat: '', lon: '' })).toBeNull();
        expect(mapPickerPointFrom({ lat: '42', lon: '' })).toBeNull();
        expect(mapPickerPointFrom({ lat: '100', lon: '74' })).toBeNull();
    });

    test('a pick brings the point and the address left above the map; an emptied one does not wipe the form', () => {
        expect(applyMapPick(typed, { lat: 42.874612345, lon: 74.5698, address: 'Бишкек, Чуй 120' }))
            .toEqual({ ...typed, lat: '42.874612', lon: '74.569800', address: 'Бишкек, Чуй 120' });
        expect(applyMapPick(typed, { lat: 40.5, lon: 72.8, address: '' })).toEqual({ ...typed, lat: '40.500000', lon: '72.800000' });
    });

    test('the address that the phone knows goes into an empty field or over an earlier suggestion, never over typed words', () => {
        const place = { lat: 40.5, lon: 72.8, address: 'Ош, Масалиева 30' };
        expect(applyOwnPlace({ ...typed, address: ' ' }, place, null).address).toBe('Ош, Масалиева 30');
        expect(applyOwnPlace({ ...typed, address: 'Ош, Навои' }, place, 'Ош, Навои').address).toBe('Ош, Масалиева 30');
        expect(applyOwnPlace(typed, place, 'Ош, Навои')).toEqual({ ...typed, lat: '40.500000', lon: '72.800000' });
        expect(applyOwnPlace({ ...typed, address: '' }, { ...place, address: '' }, null).address).toBe('');
    });
});
