import { buildMapStyle, MAP_TILES_URL } from './mapStyle';

const styles = (['ru', 'ky', 'en'] as const).flatMap((locale) => [false, true].map((dark) => ({ locale, dark, style: buildMapStyle({ locale, dark }) })));

describe('the look of the map', () => {
    it('takes its data from one place and asks nobody else for anything', () => {
        for (const { style } of styles) {
            expect(Object.keys(style).sort()).toEqual(['layers', 'sources', 'version']);
            expect(style.sources).toEqual({ map: { type: 'vector', url: MAP_TILES_URL } });
            expect(JSON.stringify(style).match(/https?:\/\/[^"]+/g)).toEqual([MAP_TILES_URL]);
        }
        expect(buildMapStyle({ locale: 'ru', dark: false, tilesUrl: 'https://tiles.example/own' }).sources.map.url).toBe('https://tiles.example/own');
    });

    it('has the same layers in every language and by day and night, in other colours', () => {
        const ids = styles[0].style.layers.map((layer) => layer.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { style } of styles) expect(style.layers.map((layer) => layer.id)).toEqual(ids);
        const [day, night] = styles.map(({ style }) => style.layers[0].paint?.['background-color']);
        expect(day).not.toBe(night);
    });

    it('names the streets in the language of the page and falls back to what the map has', () => {
        const names = (locale: 'ru' | 'ky' | 'en') => JSON.stringify(buildMapStyle({ locale, dark: false }).layers.map((layer) => layer.layout?.['text-field']));
        expect(names('ru')).toContain('name:ru');
        expect(names('ky')).toContain('name:ky');
        expect(names('en')).toContain('name:en');
        for (const locale of ['ru', 'ky', 'en'] as const) expect(names(locale)).toContain('["get","name"]');
    });

    it('does not name the salons of others: the places of Kelchi are the only ones', () => {
        const landmarks = styles[0].style.layers.filter((layer) => layer['source-layer'] === 'poi');
        expect(landmarks.length).toBeGreaterThan(0);
        for (const layer of landmarks) {
            for (const kind of ['hairdresser', 'beauty', 'massage']) expect(JSON.stringify(layer.filter)).toContain(`"${kind}"`);
        }
    });
});
