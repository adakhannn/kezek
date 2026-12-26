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
import { exactHttpOrigin, mapPageMayLoad } from '../../lib/yandexMaps/shared';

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
        // Kezek's own categories are named in the language of the app.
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
        const window: Record<string, unknown> = { __kezekBranchMap: { run } };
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
    test('the page and frames stay, a tapped outside link opens outside', () => {
        const open = jest.fn();
        const base = 'https://kezek.vercel.app/';
        expect(mapPageMayLoad({ url: 'https://kezek.vercel.app/' }, base, open)).toBe(true);
        expect(mapPageMayLoad({ url: 'https://api-maps.yandex.ru/frame', isTopFrame: false }, base, open)).toBe(true);
        expect(mapPageMayLoad({ url: 'about:blank' }, base, open)).toBe(true);
        expect(mapPageMayLoad({ url: 'https://yandex.ru/legal/maps_termsofuse' }, base, open)).toBe(false);
        expect(open).toHaveBeenCalledWith('https://yandex.ru/legal/maps_termsofuse');
    });

    test('«В Карты» on Android opens the page of Yandex Maps, a link to no web page leaves the map alone (B-087)', () => {
        const open = jest.fn();
        const base = 'https://kezek.vercel.app/';
        const intent = (page: string) =>
            `intent://maps.yandex.ru/?z=14&ll=72.79,40.5#Intent;scheme=http;package=ru.yandex.yandexmaps;S.browser_fallback_url=${page};end`;
        expect(mapPageMayLoad({ url: intent('https://yandex.ru/maps/?z=14&ll=72.79,40.5') }, base, open)).toBe(false);
        expect(open).toHaveBeenLastCalledWith('https://yandex.ru/maps/?z=14&ll=72.79,40.5');
        expect(mapPageMayLoad({ url: intent(encodeURIComponent('https://yandex.ru/maps/?z=12')) }, base, open)).toBe(false);
        expect(open).toHaveBeenLastCalledWith('https://yandex.ru/maps/?z=12');

        open.mockClear();
        for (const url of [
            intent('javascript:alert(1)'),
            intent('%E0%A4%A'),
            'intent://maps.yandex.ru/#Intent;scheme=http;end',
            'market://details?id=com.yandex.browser',
            'javascript:alert(1)',
            'file:///data/index.html',
        ]) {
            expect(mapPageMayLoad({ url }, base, open)).toBe(false);
        }
        expect(open).not.toHaveBeenCalled();
    });

    test.each(['https://kezek.vercel.app', 'https://kezek.vercel.app/'])(
        'only the exact origin of the page stays in the WebView (audit M16, base %s)', (base) => {
            const open = jest.fn();
            for (const url of [
                'https://kezek.vercel.app',
                'https://kezek.vercel.app/top?x=1',
                'https://KEZEK.vercel.app/',
                'https://kezek.vercel.app:443/',
            ]) {
                expect(mapPageMayLoad({ url }, base, open)).toBe(true);
            }
            for (const url of [
                'https://kezek.vercel.app.evil.com/',
                'https://kezek.vercel.app.evil.com',
                'https://kezek.vercel.app@evil.com/',
                'https://user:pass@kezek.vercel.app/',
                'https://evil.com/?https://kezek.vercel.app/',
                'http://kezek.vercel.app/',
                'https://kezek.vercel.app:8443/',
                'https://evilkezek.vercel.app/',
            ]) {
                expect(mapPageMayLoad({ url }, base, open)).toBe(false);
                expect(open).toHaveBeenLastCalledWith(url);
            }
        });

    test('without a page address every top-level http link leaves the app', () => {
        const open = jest.fn();
        expect(mapPageMayLoad({ url: 'https://kezek.vercel.app/' }, undefined, open)).toBe(false);
        expect(mapPageMayLoad({ url: 'https://kezek.vercel.app/' }, 'not a url', open)).toBe(false);
        expect(open).toHaveBeenCalledTimes(2);
    });
});

describe('exactHttpOrigin', () => {
    test('gives the origin of http(s) addresses only, never one with credentials', () => {
        expect(exactHttpOrigin('https://kezek.vercel.app/path')).toBe('https://kezek.vercel.app');
        expect(exactHttpOrigin('http://localhost:8081/')).toBe('http://localhost:8081');
        expect(exactHttpOrigin('https://a@kezek.vercel.app/')).toBeNull();
        expect(exactHttpOrigin('javascript:alert(1)')).toBeNull();
        expect(exactHttpOrigin('file:///data/index.html')).toBeNull();
        expect(exactHttpOrigin('')).toBeNull();
        expect(exactHttpOrigin(undefined)).toBeNull();
    });
});

/* ===== the page script itself, against a fake Yandex Maps API ===== */

type Placemark = { coords: number[]; options: Record<string, unknown>; handlers: Record<string, () => void> };

function fakeYmaps() {
    const mapHandlers: Record<string, () => void> = {};
    const placemarks: Placemark[] = [];
    const clusterers: { options: Record<string, unknown>; objects: Placemark[] }[] = [];
    const state = { center: [0, 0], zoom: 0, bounds: null as unknown, added: [] as unknown[], options: null as unknown, fits: 0 };
    const api = {
        ready: (ok: () => void) => ok(),
        Map: function Map(this: Record<string, unknown>, _id: string, opts: { center: number[]; zoom: number }, options: unknown) {
            state.center = opts.center;
            state.zoom = opts.zoom;
            state.options = options;
            this.container = { fitToViewport: () => { state.fits += 1; } };
            this.events = { add: (type: string, cb: () => void) => { mapHandlers[type] = cb; } };
            this.geoObjects = { add: (o: unknown) => state.added.push(o) };
            this.getZoom = () => state.zoom;
            this.setCenter = (c: number[], z: number) => { state.center = c; state.zoom = z; };
            this.panTo = (c: number[]) => { state.center = c; };
            this.setBounds = (b: unknown) => { state.bounds = b; };
        },
        Clusterer: function Clusterer(this: Record<string, unknown>, options: Record<string, unknown>) {
            const cluster = { options, objects: [] as Placemark[] };
            clusterers.push(cluster);
            this.add = (objects: { __mark: Placemark }[]) => { cluster.objects.push(...objects.map((o) => o.__mark)); };
            this.removeAll = () => { cluster.objects = []; };
            this.getBounds = () => [[40, 72], [41, 73]];
        },
        Placemark: function Placemark(this: Record<string, unknown>, coords: number[], _props: unknown, options: Record<string, unknown>) {
            const mark: Placemark = { coords, options: { ...options }, handlers: {} };
            placemarks.push(mark);
            this.__mark = mark;
            this.options = { set: (key: string, value: unknown) => { mark.options[key] = value; } };
            this.geometry = { getCoordinates: () => mark.coords, setCoordinates: (c: number[]) => { mark.coords = c; } };
            this.events = { add: (type: string, cb: () => void) => { mark.handlers[type] = cb; } };
        },
    };
    return { api, mapHandlers, placemarks, clusterers, state };
}

function runPage(html: string, ymaps: ReturnType<typeof fakeYmaps>) {
    const posted: Record<string, unknown>[] = [];
    let script: Record<string, (() => void) | string | boolean> = {};
    const listeners: Record<string, () => void> = {};
    const window: Record<string, unknown> = {
        ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
        addEventListener: (type: string, listener: () => void) => { listeners[type] = listener; },
    };
    const context = vm.createContext({
        window,
        document: { createElement: () => (script = {}), head: { appendChild: () => undefined } },
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        encodeURIComponent,
        JSON,
        Math,
        Object,
    });
    for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(code, context);
    const load = () => {
        window.ymaps = ymaps.api;
        (context as Record<string, unknown>).ymaps = ymaps.api;
        (script.onload as () => void)();
    };
    const run = (command: BranchMapCommand) => vm.runInContext(buildBranchMapCommand(command), vm.createContext({ window }));
    return { posted, script: () => script, load, run, resize: () => listeners.resize() };
}

describe('branch map page (branchMapHtml)', () => {
    const config = {
        apiKey: 'key',
        lang: 'ru_RU' as const,
        background: '#0b0c0f',
        accent: '#f1f3f6',
        selectedAccent: '#f1f3f6',
        ring: '#0b0c0f',
        free: '#a888f2',
        userDot: '#60a5fa',
        dark: true,
    };

    test('loads API 2.1 with the key, darkens tiles, clusters markers and fits them', () => {
        const html = buildBranchMapHtml(config);
        expect(html).toContain('ground-pane');
        expect(buildBranchMapHtml({ ...config, dark: false })).not.toContain('ground-pane');
        const ymaps = fakeYmaps();
        const page = runPage(html, ymaps);
        expect(page.script().src).toBe('https://api-maps.yandex.ru/2.1/?apikey=key&lang=ru_RU');
        page.load();
        expect(page.posted).toEqual([{ type: 'ready', source: BRANCH_MAP_SOURCE }]);
        expect(ymaps.clusterers[0].options).toMatchObject({ clusterIconColor: '#f1f3f6', clusterHasBalloon: false, preset: 'islands#violetClusterIcons' });

        page.run(markersCommand([row(), row({ id: 'br-2', lat: 40.52, lon: 72.8 })], true));
        expect(ymaps.clusterers[0].objects.map((m) => m.coords)).toEqual([[40.513, 72.816], [40.52, 72.8]]);
        expect(ymaps.state.bounds).toEqual([[40, 72], [41, 73]]);

        // One branch: the map centres on it instead of fitting a zero-size box.
        page.run(markersCommand([row()], true));
        expect(ymaps.clusterers[0].objects).toHaveLength(1);
        expect(ymaps.state.center).toEqual([40.513, 72.816]);
        expect(ymaps.state.zoom).toBe(15);
    });

    test('a marker tap selects it; a map tap and the select command clear it', () => {
        const ymaps = fakeYmaps();
        const page = runPage(buildBranchMapHtml(config), ymaps);
        page.load();
        page.run(markersCommand([row(), row({ id: 'br-2' })], false));
        const [first, second] = ymaps.clusterers[0].objects;

        first.handlers.click();
        expect(page.posted[page.posted.length - 1]).toEqual({ type: 'select', id: 'br-1', source: BRANCH_MAP_SOURCE });
        expect(first.options.iconImageSize).toEqual([52, 66]);

        second.handlers.click();
        expect(first.options.iconImageSize).toEqual([44, 56]);
        expect(second.options.iconImageSize).toEqual([52, 66]);

        page.run({ type: 'select', id: null });
        expect(second.options.iconImageSize).toEqual([44, 56]);

        // Chosen in the list: highlighted and brought into view at street level.
        page.run({ type: 'select', id: 'br-1', focus: true });
        expect(first.options.iconImageSize).toEqual([52, 66]);
        expect(ymaps.state.center).toEqual([40.513, 72.816]);
        expect(ymaps.state.zoom).toBe(16);

        ymaps.mapHandlers.click();
        expect(page.posted[page.posted.length - 1]).toEqual({ type: 'mapTap', source: BRANCH_MAP_SOURCE });
    });

    test('the marks of Yandex are not switched off; a card under the map leaves the chosen salon in the middle (B-087)', () => {
        const ymaps = fakeYmaps();
        const page = runPage(buildBranchMapHtml(config), ymaps);
        page.load();
        expect(ymaps.state.options).toEqual({ yandexMapDisablePoiInteractivity: true });
        page.run(markersCommand([row(), row({ id: 'br-2', lat: 40.52, lon: 72.8 })], false));

        ymaps.state.center = [41, 74];
        page.resize();
        expect(ymaps.state.fits).toBe(1);
        expect(ymaps.state.center).toEqual([41, 74]);

        page.run({ type: 'select', id: 'br-2' });
        page.resize();
        expect(ymaps.state.fits).toBe(2);
        expect(ymaps.state.center).toEqual([40.52, 72.8]);
    });

    test('direction C: a branch free today gets the violet core, chosen or not', () => {
        const ymaps = fakeYmaps();
        const page = runPage(buildBranchMapHtml(config), ymaps);
        page.load();
        page.run(markersCommand([row(), row({ id: 'br-2' })], false, new Set(['br-2'])));
        const [plain, free] = ymaps.clusterers[0].objects;
        const href = (mark: typeof plain) => decodeURIComponent(String(mark.options.iconImageHref));
        expect(href(plain)).not.toContain('#a888f2');
        expect(href(plain)).toContain('fill="#f1f3f6"');
        expect(href(free)).toContain('fill="#a888f2"');

        free.handlers.click();
        expect(free.options.iconImageSize).toEqual([52, 66]);
        expect(href(free)).toContain('fill="#a888f2"');
        plain.handlers.click();
        expect(free.options.iconImageSize).toEqual([44, 56]);
        expect(href(free)).toContain('fill="#a888f2"');
    });

    test('showUser places one dot and centres on it', () => {
        const ymaps = fakeYmaps();
        const page = runPage(buildBranchMapHtml(config), ymaps);
        page.load();
        page.run({ type: 'showUser', lat: 40.5, lon: 72.8 });
        page.run({ type: 'showUser', lat: 40.6, lon: 72.9 });
        const dots = ymaps.placemarks.filter((m) => (m.options.iconImageSize as number[])[0] === 24);
        expect(dots).toHaveLength(1);
        expect(dots[0].coords).toEqual([40.6, 72.9]);
        expect(ymaps.state.center).toEqual([40.6, 72.9]);
        expect(ymaps.state.zoom).toBe(14);
    });

    test('a script that fails to load is reported', () => {
        const page = runPage(buildBranchMapHtml(config), fakeYmaps());
        (page.script().onerror as () => void)();
        expect(page.posted).toEqual([{ type: 'error', reason: 'script', source: BRANCH_MAP_SOURCE }]);
    });
});
