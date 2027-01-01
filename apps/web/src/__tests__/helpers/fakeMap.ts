/**
 * The library of the map (docs/MAP.md) without a picture: remembers what the page asks of it and lets a test press on the map. Use it as
 * `jest.mock('@/lib/mapLibrary', () => ({ loadMapLibrary: () => mockLoad() }))` with `mockLoad` answering `fakeMap().library`.
 */
type Handler = (event: Record<string, unknown>) => void;
type Options = { container: HTMLElement; center: [number, number]; zoom: number; [name: string]: unknown };

class Listeners {
    private readonly handlers = new Map<string, Set<Handler>>();
    on(type: string, handler: Handler) {
        this.handlers.set(type, (this.handlers.get(type) ?? new Set()).add(handler));
        return { unsubscribe: () => { this.handlers.get(type)?.delete(handler); } };
    }
    once(type: string, handler: Handler) {
        const only = this.on(type, (event) => { only.unsubscribe(); handler(event); });
        return this;
    }
    fire(type: string, event: Record<string, unknown> = {}) { [...(this.handlers.get(type) ?? [])].forEach((handler) => handler(event)); }
}

class DrawnMap extends Listeners {
    readonly moves: Record<string, unknown>[] = [];
    readonly styles: { layers: { layout?: Record<string, unknown>; paint?: Record<string, unknown> }[] }[] = [];
    removed = false;
    resize = jest.fn();
    zoomIn = jest.fn();
    zoomOut = jest.fn();
    touchZoomRotate = { disableRotation: jest.fn() };
    keyboard = { disableRotation: jest.fn() };
    /** Where a person has moved the map to. */
    view: { lat: number; lon: number; zoom: number };
    private readonly canvas = document.createElement('canvas');
    constructor(readonly options: Options) {
        super();
        this.view = { lon: options.center[0], lat: options.center[1], zoom: options.zoom };
    }
    setStyle(style: DrawnMap['styles'][number]) { this.styles.push(style); }
    easeTo(move: Record<string, unknown>) { this.moves.push(move); }
    flyTo(move: Record<string, unknown>) { this.moves.push(move); }
    getCenter() { return { lng: this.view.lon, lat: this.view.lat }; }
    getZoom() { return this.view.zoom; }
    getCanvas() { return this.canvas; }
    remove() { this.removed = true; }
    /** The first pieces have come and the map is drawn. */
    arrive() {
        this.fire('sourcedata', { tile: {} });
        this.fire('load');
    }
    /** A press of a person on the map itself. */
    press(lat: number, lon: number, target: Element = this.options.container) {
        this.fire('click', { lngLat: { lat, lng: lon }, originalEvent: { target } });
    }
}

class DrawnMark extends Listeners {
    place = { lat: 0, lng: 0 };
    removed = false;
    constructor(readonly options: { element: HTMLElement; anchor?: string; draggable?: boolean }, private readonly marks: DrawnMark[]) {
        super();
        marks.push(this);
    }
    setLngLat([lng, lat]: [number, number]) { this.place = { lng, lat }; return this; }
    getLngLat() { return this.place; }
    addTo() { return this; }
    remove() { this.removed = true; this.marks.splice(this.marks.indexOf(this), 1); return this; }
}

export function fakeMap() {
    const maps: DrawnMap[] = [];
    /** The marks that stand on the map now. */
    const marks: DrawnMark[] = [];
    const library = {
        Map: class extends DrawnMap { constructor(options: Options) { super(options); maps.push(this); } },
        Marker: class extends DrawnMark { constructor(options: DrawnMark['options']) { super(options, marks); } },
    };
    return { library, maps, marks };
}
