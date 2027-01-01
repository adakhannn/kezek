/**
 * @jest-environment jsdom
 *
 * The library of the map lies in `public` as a copy (docs/MAP.md, scripts/copy-map-library.mjs).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MAP_LIBRARY_PATH } from '@shared-client/mapStyle';

const copy = join(process.cwd(), 'public', MAP_LIBRARY_PATH);
const installed = join(process.cwd(), 'node_modules', 'maplibre-gl');

test('the copy is the installed version, byte for byte, and its address holds the version', () => {
    const { version } = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')) as { version: string };
    expect(MAP_LIBRARY_PATH).toBe(`/vendor/maplibre-gl/${version}`);
    expect(readdirSync(copy).sort()).toEqual(['LICENSE.txt', 'maplibre-gl-worker.mjs', 'maplibre-gl.css', 'maplibre-gl.mjs']);
    for (const name of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) {
        expect(readFileSync(join(copy, name)).equals(readFileSync(join(installed, 'dist', name)))).toBe(true);
    }
});

describe('the loader', () => {
    const look = () => document.getElementById('kelchi-map-look') as HTMLLinkElement;

    test('a library that did not arrive is asked for again, one look at a time', async () => {
        const { loadMapLibrary } = await import('@/lib/mapLibrary');
        // There is no website behind a unit test: the module cannot arrive.
        const first = loadMapLibrary();
        expect(loadMapLibrary()).toBe(first);
        expect(look().getAttribute('href')).toBe(`${MAP_LIBRARY_PATH}/maplibre-gl.css`);
        await expect(first).rejects.toThrow();

        const second = loadMapLibrary();
        expect(second).not.toBe(first);
        expect(document.querySelectorAll('link[rel=stylesheet]')).toHaveLength(1);
        // Under the old address the browser would answer with the same failure.
        expect(look().getAttribute('href')).toBe(`${MAP_LIBRARY_PATH}/maplibre-gl.css?again=1`);
        await expect(second).rejects.toThrow();
    });
});
