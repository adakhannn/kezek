import { buildYandexMapPage, DEFAULT_MAP_CENTER, markerSvgDataUrl } from '../../lib/yandexMaps/shared';
import { BRANCH_MAP_SOURCE } from './branchMapBridge';

export type BranchMapPageConfig = {
    apiKey: string;
    lang: 'ru_RU' | 'en_US';
    /** Page background behind the tiles while they load (the app's page surface). */
    background: string;
    /** Marker and cluster fill (direction C: ink). */
    accent: string;
    /** Fill of the chosen branch's marker (drawn larger as well). */
    selectedAccent: string;
    /** The ring and centre disc of markers, the ring of the "you are here" dot. */
    ring: string;
    /** The core of the centre disc on branches with free time today (direction C §5.8: violet). */
    free: string;
    /** Fill of the "you are here" dot. */
    userDot: string;
    /** Darken the map tiles to match the app's dark theme. */
    dark: boolean;
    /** Room around the markers when the map fits them: [top, right, bottom, left] in px (chips, card). */
    fitMargin?: [number, number, number, number];
    /** Milliseconds before a map that never became ready is reported as failed. */
    timeoutMs?: number;
};

function userDotSvg(fill: string, ring: string): string {
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
        `<circle cx="12" cy="12" r="9" fill="${fill}" stroke="${ring}" stroke-width="3"/></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/* The page script. ES5 on purpose: it runs in whatever system WebView the phone has. */
const PAGE_SCRIPT = `
(function () {
    var C = window.__KEZEK_BRANCH_MAP_CONFIG__;
    var failed = false;
    var map = null;
    var clusterer = null;
    var marks = {};
    var free = {};
    var selected = null;
    var userMark = null;

    function post(message) {
        message.source = C.tag;
        if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
    function fail(reason) {
        if (failed || map) return;
        failed = true;
        post({ type: 'error', reason: reason });
    }
    var timer = setTimeout(function () { fail('timeout'); }, C.timeoutMs);

    function iconOptions(on, isFree) {
        return on ? {
            iconLayout: 'default#image',
            iconImageHref: isFree ? C.markerSelectedFree : C.markerSelected,
            iconImageSize: [52, 66],
            iconImageOffset: [-26, -64],
            zIndex: 1000
        } : {
            iconLayout: 'default#image',
            iconImageHref: isFree ? C.markerFree : C.marker,
            iconImageSize: [44, 56],
            iconImageOffset: [-22, -54],
            zIndex: 0
        };
    }

    function highlight(id, on) {
        var mark = marks[id];
        if (!mark) return;
        var options = iconOptions(on, !!free[id]);
        for (var key in options) {
            if (Object.prototype.hasOwnProperty.call(options, key)) mark.options.set(key, options[key]);
        }
    }

    function select(id) {
        if (selected && selected !== id) highlight(selected, false);
        selected = id && marks[id] ? id : null;
        if (selected) highlight(selected, true);
    }

    function addBranch(branch, objects) {
        free[branch.id] = !!branch.free;
        var options = iconOptions(branch.id === selected, !!branch.free);
        options.hasBalloon = false;
        options.hasHint = false;
        var mark = new ymaps.Placemark([branch.lat, branch.lon], {}, options);
        mark.events.add('click', function () {
            select(branch.id);
            map.panTo([branch.lat, branch.lon], { duration: 250 });
            post({ type: 'select', id: branch.id });
        });
        marks[branch.id] = mark;
        objects.push(mark);
    }

    function setBranches(list, fit) {
        clusterer.removeAll();
        marks = {};
        free = {};
        var objects = [];
        for (var i = 0; i < list.length; i++) addBranch(list[i], objects);
        if (objects.length) clusterer.add(objects);
        if (selected && !marks[selected]) selected = null;
        if (!fit || !objects.length) return;
        if (objects.length === 1) {
            map.setCenter([list[0].lat, list[0].lon], 15, { duration: 200 });
        } else {
            map.setBounds(clusterer.getBounds(), { checkZoomRange: true, zoomMargin: C.fitMargin, duration: 200 });
        }
    }

    function showUser(lat, lon) {
        var coords = [lat, lon];
        if (!userMark) {
            userMark = new ymaps.Placemark(coords, {}, {
                iconLayout: 'default#image',
                iconImageHref: C.userDot,
                iconImageSize: [24, 24],
                iconImageOffset: [-12, -12],
                hasBalloon: false,
                hasHint: false,
                zIndex: 500
            });
            map.geoObjects.add(userMark);
        } else {
            userMark.geometry.setCoordinates(coords);
        }
        map.setCenter(coords, Math.max(map.getZoom(), 14), { duration: 300 });
    }

    window.__kezekBranchMap = {
        run: function (json) {
            if (!map) return;
            var cmd;
            try { cmd = JSON.parse(json); } catch (e) { return; }
            if (cmd.type === 'setBranches' && cmd.branches) setBranches(cmd.branches, !!cmd.fit);
            else if (cmd.type === 'select') {
                select(cmd.id || null);
                // From the list: bring the chosen salon into view at street level.
                if (cmd.focus && selected) {
                    var at = marks[selected].geometry.getCoordinates();
                    map.setCenter(at, Math.max(map.getZoom(), 16), { duration: 300 });
                }
            }
            else if (cmd.type === 'showUser') showUser(cmd.lat, cmd.lon);
        }
    };

    function init() {
        clearTimeout(timer);
        if (failed) return;
        try {
            map = new ymaps.Map('map', {
                center: [C.center.lat, C.center.lon],
                zoom: C.zoom,
                controls: []
            }, {
                yandexMapDisablePoiInteractivity: true
            });
            // The card of a chosen salon opens under the map: the map is fitted to what is left, the salon in the middle of it.
            window.addEventListener('resize', function () {
                if (!map) return;
                map.container.fitToViewport();
                if (selected && marks[selected]) map.panTo(marks[selected].geometry.getCoordinates(), { duration: 250 });
            });
            // At street level every salon is its own marker, so a cluster never hides one for good.
            // Not inverted: a white disc with an ink ring and a dark count (direction C: no indigo fill).
            clusterer = new ymaps.Clusterer({
                preset: 'islands#violetClusterIcons',
                clusterIconColor: C.accent,
                groupByCoordinates: false,
                clusterHasBalloon: false,
                clusterHasHint: false,
                clusterDisableClickZoom: false,
                maxZoom: 16
            });
            map.geoObjects.add(clusterer);
            map.events.add('click', function () { post({ type: 'mapTap' }); });
            post({ type: 'ready' });
        } catch (e) {
            map = null;
            fail('init');
        }
    }

    var script = document.createElement('script');
    script.src = 'https://api-maps.yandex.ru/2.1/?apikey=' + encodeURIComponent(C.apiKey) + '&lang=' + C.lang;
    script.async = true;
    script.onerror = function () { clearTimeout(timer); fail('script'); };
    script.onload = function () {
        if (!window.ymaps) { clearTimeout(timer); return fail('script'); }
        window.ymaps.ready(init, function () { clearTimeout(timer); fail('init'); });
    };
    document.head.appendChild(script);
})();
`;

/**
 * The client map page: a full-bleed Yandex map (JS API 2.1, the website's version and key) with
 * the app's clustered ink markers (a violet core = free time today) and darkened tiles. Filters,
 * the card and buttons are native.
 */
export function buildBranchMapHtml(config: BranchMapPageConfig): string {
    return buildYandexMapPage({
        configGlobal: '__KEZEK_BRANCH_MAP_CONFIG__',
        config: {
            tag: BRANCH_MAP_SOURCE,
            apiKey: config.apiKey,
            lang: config.lang,
            center: DEFAULT_MAP_CENTER,
            zoom: 11,
            accent: config.accent,
            marker: markerSvgDataUrl(config.accent, config.ring),
            markerSelected: markerSvgDataUrl(config.selectedAccent, config.ring),
            markerFree: markerSvgDataUrl(config.accent, config.ring, config.free),
            markerSelectedFree: markerSvgDataUrl(config.selectedAccent, config.ring, config.free),
            userDot: userDotSvg(config.userDot, config.ring),
            fitMargin: config.fitMargin ?? [80, 40, 40, 40],
            timeoutMs: config.timeoutMs ?? 20000,
        },
        background: config.background,
        dark: config.dark,
        script: PAGE_SCRIPT,
    });
}
