import vm from 'node:vm';

/*
 * Runs a map page of the app (lib/maps/mapPage.ts) without a WebView: its own scripts, with a library of the map that draws nothing but remembers what it was
 * asked and lets a test press on it.
 */
type Handler = (event: Record<string, unknown>) => void;
type Move = { how: 'easeTo' | 'flyTo' | 'fitBounds'; to: Record<string, unknown>; options?: Record<string, unknown> };
type Feature = { geometry: { coordinates: [number, number] }; properties: Record<string, unknown> };

class Listeners {
    private handlers: [type: string, handler: Handler][] = [];
    on(type: string, handler: Handler) { this.handlers.push([type, handler]); return this; }
    once(type: string, handler: Handler) {
        const only: Handler = (event) => { this.handlers = this.handlers.filter(([, one]) => one !== only); handler(event); };
        return this.on(type, only);
    }
    fire(type: string, event: Record<string, unknown> = {}) { this.handlers.filter(([one]) => one === type).forEach(([, handler]) => handler(event)); }
}

export class PageMap extends Listeners {
    readonly moves: Move[] = [];
    /** The colours that a picture was painted with, by its name. */
    readonly images: Record<string, string[]> = {};
    readonly layers: Record<string, unknown>[] = [];
    readonly sources: Record<string, { options: Record<string, unknown>; features: Feature[] }> = {};
    /** What lies under the finger at the next press. */
    under: Partial<Feature>[] = [];
    zoom: number;
    centre: [number, number];
    touchZoomRotate = { disableRotation: jest.fn() };
    constructor(readonly options: { center: [number, number]; zoom: number; [name: string]: unknown }) {
        super();
        this.zoom = options.zoom;
        this.centre = options.center;
    }
    addImage(name: string, picture: { colours: string[] }) { this.images[name] = picture.colours; }
    addLayer(layer: Record<string, unknown>) { this.layers.push(layer); }
    addSource(name: string, { data, ...options }: { data: { features: Feature[] } }) { this.sources[name] = { options, features: data.features }; }
    getSource(name: string) {
        return {
            setData: ({ features }: { features: Feature[] }) => { this.sources[name].features = features; },
            getClusterExpansionZoom: async () => 15,
        };
    }
    easeTo(to: Record<string, unknown>) { this.moves.push({ how: 'easeTo', to }); }
    flyTo(to: Record<string, unknown>) { this.moves.push({ how: 'flyTo', to }); }
    fitBounds(box: unknown, options: Record<string, unknown>) { this.moves.push({ how: 'fitBounds', to: { box }, options }); }
    getZoom() { return this.zoom; }
    getCenter() { return { lng: this.centre[0], lat: this.centre[1] }; }
    queryRenderedFeatures() { return this.under; }
    /** The first piece of the town has come. */
    arrive() {
        this.fire('style.load');
        this.fire('sourcedata', { sourceId: 'map', tile: {} });
    }
    press(lat: number, lon: number, target: unknown = null) {
        this.fire('click', { point: { x: 100, y: 100 }, lngLat: { lat, lng: lon }, originalEvent: { target } });
    }
    ids(source: string) { return this.sources[source].features.map(({ properties }) => properties.id); }
}

class PageMark extends Listeners {
    place = { lat: 0, lng: 0 };
    constructor(readonly options: { element: { innerHTML: string } }) { super(); }
    setLngLat([lng, lat]: [number, number]) { this.place = { lng, lat }; return this; }
    getLngLat() { return this.place; }
    addTo() { return this; }
    getElement() { return { contains: (target: unknown) => target === this.options.element }; }
}

function element(tag: string) {
    const attributes: Record<string, string> = {};
    const colours: string[] = [];
    const pen = {
        fillStyle: '', strokeStyle: '', lineWidth: 0,
        scale() {}, beginPath() {}, arc() {}, stroke() {},
        fill() { colours.push(pen.fillStyle); },
        getImageData: () => ({ colours }),
    };
    return { tag, attributes, innerHTML: '', setAttribute: (name: string, value: string) => { attributes[name] = value; }, getContext: () => pen } as Record<string, unknown> & { innerHTML: string };
}

export async function openMapPage(html: string, { broken }: { broken?: 'library' | 'look' | 'drawing' | 'old phone' } = {}) {
    const posted: Record<string, unknown>[] = [];
    const maps: PageMap[] = [];
    const marks: PageMark[] = [];
    const asked: string[] = [];
    const timers: { act: () => void; ms: number }[] = [];
    const library = {
        Map: class extends PageMap {
            constructor(options: PageMap['options']) {
                super(options);
                if (broken === 'drawing') throw new Error('no WebGL2');
                maps.push(this);
            }
        },
        Marker: class extends PageMark { constructor(options: PageMark['options']) { super(options); marks.push(this); } },
    };
    const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) } };
    const context = vm.createContext({
        window,
        document: {
            createElement: element,
            head: {
                appendChild: (link: { href: string; onload: () => void; onerror: () => void }) => {
                    asked.push(link.href);
                    void Promise.resolve().then(broken === 'look' ? link.onerror : link.onload);
                },
            },
        },
        Path2D: class {},
        setTimeout: (act: () => void, ms: number) => timers.push({ act, ms }),
        clearTimeout: (timer: number) => { if (timers[timer - 1]) timers[timer - 1].act = () => {}; },
    });
    for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        vm.runInContext(code, context);
        // Node has no library behind this address.
        if (!window.__kezekMapImport) continue;
        window.__kezekMapImport = broken === 'old phone' ? undefined : (url: string) => {
            asked.push(url);
            return broken === 'library' ? Promise.reject(new Error('404')) : Promise.resolve(library);
        };
    }
    await new Promise((done) => setImmediate(done));
    return {
        posted,
        asked,
        timers,
        marks,
        map: maps[0],
        /** The words of the last event without its tag. */
        said: () => { const { source: _tag, ...event } = posted[posted.length - 1] ?? {}; return event; },
        run: (script: string) => vm.runInContext(script, context),
    };
}
