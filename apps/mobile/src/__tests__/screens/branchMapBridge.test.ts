import vm from 'node:vm';

import {
    ALL_CATEGORIES,
    BRANCH_MAP_SOURCE,
    branchCardActions,
    branchListEntries,
    branchMapCategories,
    buildBranchMapCommand,
    filterBranchesByCategory,
    formatDistance,
    markersCommand,
    nearbyEndpoint,
    normalizeBranchMapRows,
    normalizeNearbyRows,
    parseBranchMapMessage,
    type BranchMapCommand,
    type BranchMapItem,
} from '../../screens/map/branchMapBridge';
import { buildBranchMapHtml } from '../../screens/map/branchMapHtml';
import { exactHttpOrigin, mapPageMayLoad, readMapSources, scriptSafeJson } from '../../lib/maps/mapPage';
import { openMapPage } from '../mapPageInTest';

const row = (over: Partial<BranchMapItem> = {}): BranchMapItem => ({
    id: 'br-1',
    businessId: 'biz-1',
    businessName: 'Low Fade',
    businessSlug: 'low-fade',
    branchName: 'Центр',
    address: 'Ош, Ленина 1',
    lat: 40.513,
    lon: 72.816,
    categoryId: 'cat-hair',
    categoryName: 'Парикмахерские',
    ...over,
});

describe('branches of the map (GET /api/branches/map)', () => {
    test('takes the { ok, data } answer and skips rows without coordinates or id', () => {
        const rows = normalizeBranchMapRows({
            ok: true,
            data: [
                row(),
                row({ id: 'br-2', lat: Number.NaN }),
                { ...row({ id: 'br-3' }), lat: null },
                row({ id: 'br-4', lat: 0, lon: 0 }),
                row({ id: '' }),
                row({ id: 'br-1' }), // a duplicate
                { ...row({ id: 'br-5' }), lat: '40.52', lon: '72.8', businessSlug: '  ', address: '' },
                null,
                'junk',
            ],
        });
        expect(rows.map((r) => r.id)).toEqual(['br-1', 'br-5']);
        expect(rows[1]).toMatchObject({ lat: 40.52, lon: 72.8, businessSlug: null, address: null });
        expect(normalizeBranchMapRows([row()])).toHaveLength(1);
        expect(normalizeBranchMapRows({ ok: false })).toEqual([]);
        expect(normalizeBranchMapRows(null)).toEqual([]);
    });

    test('the logo and the public rating fields (W6); an older server without them reads as no logo, no reviews', () => {
        const [rated, older] = normalizeBranchMapRows([
            { ...row(), businessLogoUrl: ' https://cdn.example/logo.png ', reviewAvg: '4.8', reviewCount: 21 },
            row({ id: 'br-2' }),
        ]);
        expect(rated).toMatchObject({ businessLogoUrl: 'https://cdn.example/logo.png', reviewAvg: 4.8, reviewCount: 21 });
        expect(older).toMatchObject({ businessLogoUrl: null, reviewAvg: null, reviewCount: 0 });
    });

    test('categories come from the data, labelled by name else id, sorted (Russian order), with counts', () => {
        const branches = [
            row(),
            row({ id: 'br-2', categoryId: 'cat-nails', categoryName: 'Ногти' }),
            row({ id: 'br-3' }),
            row({ id: 'br-4', categoryId: 'cat-x', categoryName: null }),
            row({ id: 'br-5', categoryId: null, categoryName: null }),
        ];
        expect(branchMapCategories(branches)).toEqual([
            { id: 'cat-nails', label: 'Ногти', count: 1 },
            { id: 'cat-hair', label: 'Парикмахерские', count: 2 },
            { id: 'cat-x', label: 'cat-x', count: 1 },
        ]);
        // Kelchi's own categories are named in the language of the app.
        expect(branchMapCategories([row({ categoryId: 'massazh', categoryName: 'Массаж' })], 'en')).toEqual([{ id: 'massazh', label: 'Massage', count: 1 }]);
        expect(filterBranchesByCategory(branches, ALL_CATEGORIES)).toHaveLength(5);
        expect(filterBranchesByCategory(branches, 'cat-hair').map((b) => b.id)).toEqual(['br-1', 'br-3']);
        expect(filterBranchesByCategory(branches, 'gone')).toEqual([]);
    });
});

describe('branch map bridge: WebView -> React Native', () => {
    const msg = (body: Record<string, unknown>) => JSON.stringify({ source: BRANCH_MAP_SOURCE, ...body });

    test('parses the page events and ignores everything else', () => {
        expect(parseBranchMapMessage(msg({ type: 'ready' }))).toEqual({ type: 'ready' });
        expect(parseBranchMapMessage(msg({ type: 'select', id: 'br-1' }))).toEqual({ type: 'select', id: 'br-1' });
        expect(parseBranchMapMessage(msg({ type: 'select', id: 42 }))).toBeNull();
        expect(parseBranchMapMessage(msg({ type: 'mapTap' }))).toEqual({ type: 'mapTap' });
        expect(parseBranchMapMessage(msg({ type: 'error', reason: 'timeout' }))).toEqual({ type: 'error', reason: 'timeout' });
        expect(parseBranchMapMessage(msg({ type: 'error', reason: 'weird' }))).toEqual({ type: 'error', reason: 'init' });
        expect(parseBranchMapMessage(msg({ type: 'unknown' }))).toBeNull();
        expect(parseBranchMapMessage(JSON.stringify({ source: 'kezek-map-picker', type: 'ready' }))).toBeNull();
        expect(parseBranchMapMessage('not json')).toBeNull();
    });
});

describe('branch map bridge: React Native -> WebView', () => {
    test('the injected script hands the page the command as a JSON string, never as code', () => {
        const run = jest.fn();
        const window: Record<string, unknown> = { __kezekMap: { run } };
        const command: BranchMapCommand = { type: 'select', id: `"); window.hacked = true; ("</script>` };
        expect(vm.runInContext(buildBranchMapCommand(command), vm.createContext({ window }))).toBe(true);
        expect(window.hacked).toBeUndefined();
        expect(JSON.parse(run.mock.calls[0][0])).toEqual(command);
        expect(vm.runInContext(buildBranchMapCommand(command), vm.createContext({ window: {} }))).toBe(true);
    });

    test('markers carry only the id and coordinates', () => {
        expect(markersCommand([row()], true)).toEqual({ type: 'setBranches', branches: [{ id: 'br-1', lat: 40.513, lon: 72.816 }], fit: true });
    });
});

describe('the card of a chosen branch', () => {
    test('booking with the branch chosen, the business page and directions', () => {
        expect(branchCardActions(row(), 'android')).toEqual({
            booking: { slug: 'low-fade', branch: 'br-1', previewName: 'Low Fade' },
            business: { slug: 'low-fade', previewName: 'Low Fade' },
            directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=40.513%2C72.816',
        });
        expect(branchCardActions(row(), 'ios').directionsUrl).toBe('https://maps.apple.com/?daddr=40.513%2C72.816');
    });

    test('a business without a public page offers no booking, only directions', () => {
        const actions = branchCardActions(row({ businessSlug: null }), 'android');
        expect(actions.booking).toBeNull();
        expect(actions.business).toBeNull();
        expect(actions.directionsUrl).toContain('destination=40.513');
    });
});

describe('the list and «Рядом со мной»', () => {
    test('asks /branches/nearby for the phone position with the largest page', () => {
        expect(nearbyEndpoint(40.51, 72.8)).toBe('/branches/nearby?lat=40.51&lon=72.8&limit=50');
    });

    test('nearby rows become id + distance, nearest first; invalid rows are skipped', () => {
        expect(normalizeNearbyRows({
            ok: true,
            data: [
                { ...row({ id: 'far' }), distanceKm: 5.5 },
                { ...row({ id: 'near' }), distanceKm: 0.3 },
                { ...row({ id: 'nodist' }) },
                { ...row({ id: 'nocoords', lat: Number.NaN }), distanceKm: 1 },
                { ...row({ id: 'near' }), distanceKm: 0.3 },
            ],
        })).toEqual([{ id: 'near', distanceKm: 0.3 }, { id: 'far', distanceKm: 5.5 }]);
        expect(normalizeNearbyRows(null)).toEqual([]);
    });

    test('the list keeps the data order without a position and puts the nearest first with one', () => {
        const branches = [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })];
        expect(branchListEntries(branches, null).map((e) => [e.branch.id, e.distanceKm])).toEqual([['a', null], ['b', null], ['c', null]]);
        expect(branchListEntries(branches, []).map((e) => e.branch.id)).toEqual(['a', 'b', 'c']);
        // A nearby salon hidden by the category filter stays hidden.
        expect(branchListEntries(branches, [{ id: 'c', distanceKm: 0.2 }, { id: 'x', distanceKm: 0.5 }, { id: 'a', distanceKm: 3 }])
            .map((e) => [e.branch.id, e.distanceKm])).toEqual([['c', 0.2], ['a', 3], ['b', null]]);
    });

    test('distances read like people say them, in the app language', () => {
        expect(formatDistance(0.004, 'ru')).toEqual({ key: 'booking.map.distance.m', value: '10' });
        expect(formatDistance(0.347, 'ru')).toEqual({ key: 'booking.map.distance.m', value: '350' });
        expect(formatDistance(0.999, 'ru')).toEqual({ key: 'booking.map.distance.m', value: '990' });
        expect(formatDistance(1.234, 'ru')).toEqual({ key: 'booking.map.distance.km', value: '1,2' });
        expect(formatDistance(1.234, 'ky')).toEqual({ key: 'booking.map.distance.km', value: '1,2' });
        expect(formatDistance(1.234, 'en')).toEqual({ key: 'booking.map.distance.km', value: '1.2' });
        expect(formatDistance(3, 'ru').value).toBe('3');
        expect(formatDistance(14.6, 'ru').value).toBe('15');
    });
});

describe('map page navigation', () => {
    test('the page and frames stay, a tapped name of who the map is from opens outside', () => {
        const open = jest.fn();
        const base = 'https://kelchi.kg/';
        expect(mapPageMayLoad({ url: 'https://kelchi.kg/' }, base, open)).toBe(true);
        expect(mapPageMayLoad({ url: 'https://tiles.openfreemap.org/frame', isTopFrame: false }, base, open)).toBe(true);
        expect(mapPageMayLoad({ url: 'about:blank' }, base, open)).toBe(true);
        expect(mapPageMayLoad({ url: 'https://www.openstreetmap.org/copyright' }, base, open)).toBe(false);
        expect(open).toHaveBeenCalledWith('https://www.openstreetmap.org/copyright');
    });

    test('a link to no web page leaves the map alone', () => {
        const open = jest.fn();
        for (const url of ['intent://maps/#Intent;scheme=http;end', 'market://details?id=com.example', 'javascript:alert(1)', 'file:///data/index.html']) {
            expect(mapPageMayLoad({ url }, 'https://kelchi.kg/', open)).toBe(false);
        }
        expect(open).not.toHaveBeenCalled();
    });

    test.each(['https://kelchi.kg', 'https://kelchi.kg/'])(
        'only the exact origin of the page stays in the WebView (audit M16, base %s)', (base) => {
            const open = jest.fn();
            for (const url of [
                'https://kelchi.kg',
                'https://kelchi.kg/top?x=1',
                'https://KELCHI.kg/',
                'https://kelchi.kg:443/',
            ]) {
                expect(mapPageMayLoad({ url }, base, open)).toBe(true);
            }
            for (const url of [
                'https://kelchi.kg.evil.com/',
                'https://kelchi.kg.evil.com',
                'https://kelchi.kg@evil.com/',
                'https://user:pass@kelchi.kg/',
                'https://evil.com/?https://kelchi.kg/',
                'http://kelchi.kg/',
                'https://kelchi.kg:8443/',
                'https://evilkelchi.kg/',
            ]) {
                expect(mapPageMayLoad({ url }, base, open)).toBe(false);
                expect(open).toHaveBeenLastCalledWith(url);
            }
        });

    test('without a page address every top-level http link leaves the app', () => {
        const open = jest.fn();
        expect(mapPageMayLoad({ url: 'https://kelchi.kg/' }, undefined, open)).toBe(false);
        expect(mapPageMayLoad({ url: 'https://kelchi.kg/' }, 'not a url', open)).toBe(false);
        expect(open).toHaveBeenCalledTimes(2);
    });
});

describe('exactHttpOrigin', () => {
    test('gives the origin of http(s) addresses only, never one with credentials', () => {
        expect(exactHttpOrigin('https://kelchi.kg/path')).toBe('https://kelchi.kg');
        expect(exactHttpOrigin('http://localhost:8081/')).toBe('http://localhost:8081');
        expect(exactHttpOrigin('https://a@kelchi.kg/')).toBeNull();
        expect(exactHttpOrigin('javascript:alert(1)')).toBeNull();
        expect(exactHttpOrigin('file:///data/index.html')).toBeNull();
        expect(exactHttpOrigin('')).toBeNull();
        expect(exactHttpOrigin(undefined)).toBeNull();
    });
});

describe('where the map comes from', () => {
    const builtIn = { tilesUrl: 'https://tiles.openfreemap.org/planet', libraryPath: '/vendor/maplibre-gl/6.23.1' };

    test('the website may send installed apps to other data and another library', () => {
        expect(readMapSources({ tilesUrl: 'https://map.example/planet', libraryPath: '/vendor/maplibre-gl/7.0.1' }))
            .toEqual({ tilesUrl: 'https://map.example/planet', libraryPath: '/vendor/maplibre-gl/7.0.1' });
    });

    test('an older website, no answer and an answer that makes no sense leave what the app was built with', () => {
        for (const answer of [undefined, null, 'x', {}, { yandexMapsApiKey: 'key' }, { tilesUrl: 7, libraryPath: null },
            { tilesUrl: 'http://map.example/planet', libraryPath: 'https://evil.example/x' },
            { tilesUrl: 'javascript:alert(1)', libraryPath: '/vendor/maplibre-gl/../../api' },
            { tilesUrl: 'https://kelchi.kg@evil.example/', libraryPath: '//evil.example/vendor' }]) {
            expect(readMapSources(answer)).toEqual(builtIn);
        }
    });

    test('what goes into the page cannot leave its script', () => {
        const text = '</script><script>alert(1)</script><!-- & \u2028\u2029';
        const safe = scriptSafeJson({ text });
        expect(safe).not.toMatch(/[<>&\u2028\u2029]/);
        expect(JSON.parse(safe)).toEqual({ text });
    });
});

/* ===== the page itself, with a library that draws nothing ===== */

describe('branch map page (branchMapHtml)', () => {
    const html = (over: Partial<Parameters<typeof buildBranchMapHtml>[0]> = {}) =>
        buildBranchMapHtml({ locale: 'ru', title: 'Карта', sources: readMapSources(null), baseUrl: 'https://kelchi.kg/', ...over });
    const open = async () => {
        const page = await openMapPage(html());
        page.map.arrive();
        return { ...page, tell: (command: BranchMapCommand) => page.run(buildBranchMapCommand(command)) };
    };
    const two = [row(), row({ id: 'br-2', lat: 40.52, lon: 72.8 })];
    const pressed = (id: string) => [{ properties: { id } }];

    test('the library and its look come from the website, the town from the free map; it is there with the first piece', async () => {
        const page = await openMapPage(html({ sources: { tilesUrl: 'https://map.example/planet', libraryPath: '/vendor/maplibre-gl/7.0.1' } }));
        expect(page.asked).toEqual([
            'https://kelchi.kg/vendor/maplibre-gl/7.0.1/maplibre-gl.mjs',
            'https://kelchi.kg/vendor/maplibre-gl/7.0.1/maplibre-gl.css',
        ]);
        const { options } = page.map;
        expect(options.style).toMatchObject({ sources: { map: { url: 'https://map.example/planet' } } });
        expect(options).toMatchObject({ center: [72.803, 40.5146], zoom: 11.3 });
        // Who the map is from stands on it in full: their licences ask for it.
        expect(options.attributionControl).toEqual({ compact: false });
        expect(html()).not.toMatch(/maplibregl-ctrl-attrib[^}]*display:\s*none/);

        page.map.fire('style.load');
        page.map.fire('sourcedata', { sourceId: 'salons', tile: {} });
        page.map.fire('sourcedata', { sourceId: 'map' });
        expect(page.posted).toEqual([]);
        page.map.arrive();
        page.map.arrive();
        page.map.fire('load');
        expect(page.posted).toEqual([{ type: 'ready', source: BRANCH_MAP_SOURCE }]);
    });

    test('salons are fitted into the map; a single one is shown from near', async () => {
        const { map, tell } = await open();
        tell(markersCommand(two, true));
        expect(map.ids('salons')).toEqual(['br-1', 'br-2']);
        expect(map.sources.salons.features[0].geometry.coordinates).toEqual([72.816, 40.513]);
        expect(map.sources.salons.options).toMatchObject({ cluster: true });
        expect(map.moves[map.moves.length - 1]).toMatchObject({ how: 'fitBounds', to: { box: [[72.8, 40.513], [72.816, 40.52]] } });

        tell(markersCommand([two[0]], true));
        expect(map.moves[map.moves.length - 1]).toMatchObject({ how: 'easeTo', to: { center: [72.816, 40.513], zoom: 14 } });
        const moves = map.moves.length;
        tell(markersCommand(two, false));
        expect(map.moves).toHaveLength(moves);
    });

    test('a pressed salon is chosen and told; a press beside it and the command clear the choice', async () => {
        const { map, tell, said } = await open();
        tell(markersCommand(two, false));
        map.under = pressed('br-2');
        map.press(0, 0);
        expect(said()).toEqual({ type: 'select', id: 'br-2' });
        // The chosen one lies above the others and cannot hide in a group.
        expect(map.ids('chosen')).toEqual(['br-2']);
        expect(map.ids('salons')).toEqual(['br-1']);

        map.under = [];
        map.press(0, 0);
        expect(said()).toEqual({ type: 'mapTap' });
        tell({ type: 'select', id: null });
        expect(map.ids('chosen')).toEqual([]);
        expect(map.ids('salons')).toEqual(['br-1', 'br-2']);

        // Chosen in the list: brought into view at street level. One that the filter took away is chosen no longer.
        tell({ type: 'select', id: 'br-1', focus: true });
        expect(map.ids('chosen')).toEqual(['br-1']);
        expect(map.moves[map.moves.length - 1].to).toMatchObject({ center: [72.816, 40.513], zoom: 15 });
        tell(markersCommand([two[1]], false));
        expect(map.ids('chosen')).toEqual([]);
    });

    test('a pressed group opens and says nothing', async () => {
        const { map, tell, posted } = await open();
        tell(markersCommand(two, false));
        const before = posted.length;
        map.under = [{ geometry: { coordinates: [72.81, 40.51] }, properties: { cluster: true, cluster_id: 3, point_count: 2 } }];
        map.press(0, 0);
        await new Promise((done) => setImmediate(done));
        expect(map.moves[map.moves.length - 1].to).toMatchObject({ center: [72.81, 40.51], zoom: 15.3 });
        expect(posted).toHaveLength(before);
    });

    test('a card under the map leaves the chosen salon in the middle (B-087)', async () => {
        const { map, tell } = await open();
        tell(markersCommand(two, false));
        const moves = map.moves.length;
        map.fire('resize');
        expect(map.moves).toHaveLength(moves);
        tell({ type: 'select', id: 'br-2' });
        map.fire('resize');
        expect(map.moves[map.moves.length - 1].to).toMatchObject({ center: [72.8, 40.52] });
        expect(map.moves[map.moves.length - 1].to.zoom).toBeUndefined();
    });

    test('direction C: a salon free today has the violet core, chosen or not', async () => {
        const { map, tell } = await open();
        expect(Object.keys(map.images).sort()).toEqual(['pin', 'pin-chosen', 'pin-chosen-free', 'pin-free']);
        for (const [name, colours] of Object.entries(map.images)) expect([name, colours.includes('#a888f2')]).toEqual([name, name.endsWith('-free')]);
        for (const [id, image] of [['pins', 'pin'], ['chosen', 'pin-chosen']]) {
            expect(map.layers.find((layer) => layer.id === id)).toMatchObject({ layout: { 'icon-image': ['case', ['get', 'free'], `${image}-free`, image] } });
        }
        tell(markersCommand(two, false, new Set(['br-2'])));
        expect(map.sources.salons.features.map(({ properties }) => properties.free)).toEqual([false, true]);
    });

    test('the phone is one dot; the map comes near it and never goes further off', async () => {
        const { map, tell } = await open();
        tell({ type: 'showUser', lat: 40.5, lon: 72.8 });
        expect(map.moves[map.moves.length - 1].to).toMatchObject({ center: [72.8, 40.5], zoom: 13 });
        map.zoom = 16;
        tell({ type: 'showUser', lat: 40.6, lon: 72.9 });
        expect(map.sources.you.features.map(({ geometry }) => geometry.coordinates)).toEqual([[72.9, 40.6]]);
        expect(map.moves[map.moves.length - 1].to.zoom).toBeUndefined();
    });

    test.each([['library', 'script'], ['look', 'script'], ['old phone', 'script'], ['drawing', 'init']] as const)('a broken %s is told as «%s»', async (broken, reason) => {
        const page = await openMapPage(html(), { broken });
        expect(page.posted).toEqual([{ type: 'error', reason, source: BRANCH_MAP_SOURCE }]);
    });

    test('not one piece of the town, or nothing at all for twenty seconds: told once', async () => {
        const empty = await openMapPage(html());
        empty.map.fire('style.load');
        empty.map.fire('load');
        empty.map.arrive();
        expect(empty.posted).toEqual([{ type: 'error', reason: 'data', source: BRANCH_MAP_SOURCE }]);

        const silent = await openMapPage(html());
        expect(silent.timers.map(({ ms }) => ms)).toEqual([20_000]);
        silent.timers[0].act();
        silent.map.arrive();
        expect(silent.posted).toEqual([{ type: 'error', reason: 'timeout', source: BRANCH_MAP_SOURCE }]);
    });
});
