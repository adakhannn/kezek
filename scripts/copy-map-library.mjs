// Copies the library of the map out of the installed package to where the website serves it and the app loads it from (docs/MAP.md).
// After an update of maplibre-gl in apps/web: node scripts/copy-map-library.mjs, then MAP_LIBRARY_PATH in packages/shared-client/src/mapStyle.ts.
// The folders of earlier versions stay: installed builds of the app ask for theirs.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web');
const from = join(web, 'node_modules', 'maplibre-gl');
const { version } = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
const to = join(web, 'public', 'vendor', 'maplibre-gl', version);

mkdirSync(to, { recursive: true });
for (const name of ['dist/maplibre-gl.mjs', 'dist/maplibre-gl-worker.mjs', 'dist/maplibre-gl.css', 'LICENSE.txt']) {
    copyFileSync(join(from, name), join(to, name.replace('dist/', '')));
}
console.log(`maplibre-gl ${version} -> apps/web/public/vendor/maplibre-gl/${version}`);
