import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { ISOLATION_CASES, NOT_IN_MATRIX } from '../../../e2e/isolationMatrix';

const API = path.join(__dirname, '../../app/api');

/** Folders of src/app/api that hold a route and take a value from the path. */
function routesWithId(folder = ''): string[] {
    return readdirSync(path.join(API, folder), { withFileTypes: true }).flatMap((entry) => {
        const name = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) return routesWithId(name);
        return entry.name === 'route.ts' && folder.includes('[') ? [folder] : [];
    });
}

const covered = new Set(ISOLATION_CASES.map((item) => item.route));
const named = (route: string) => NOT_IN_MATRIX.some((item) => (item.route.endsWith('/') ? route.startsWith(item.route) : route === item.route));

describe('business isolation matrix (audit A12)', () => {
    it('every route that takes an id is called with a foreign id or named with a reason', () => {
        const routes = routesWithId();
        expect(routes.length).toBeGreaterThan(80);
        // A new route: add it to ISOLATION_CASES of e2e/isolationMatrix.ts (or, with the reason, to NOT_IN_MATRIX).
        expect(routes.filter((route) => !covered.has(route) && !named(route))).toEqual([]);
        expect(routes.filter((route) => covered.has(route) && named(route))).toEqual([]);
    });

    it('names only routes that exist, with the path of the route', () => {
        for (const item of ISOLATION_CASES) {
            expect(existsSync(path.join(API, item.route, 'route.ts'))).toBe(true);
            const shape = (value: string) => value.replace(/\?.*$/, '').replace(/\{[^}]+\}|\[[^\]]+\]/g, '*');
            expect(shape(item.path)).toBe(shape(item.route));
        }
        for (const item of NOT_IN_MATRIX) expect(existsSync(path.join(API, item.route))).toBe(true);
    });
});
