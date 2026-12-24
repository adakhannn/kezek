import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildOpenApi, checkOpenApi, writeOpenApi, openApiPath } from './generate-openapi.mjs';
import { apiRouteRecords } from './generate-api-catalog.mjs';

const operations = spec => Object.entries(spec.paths).flatMap(([route, methods]) => Object.keys(methods).map(method => `${method.toUpperCase()} ${route}`)).sort();
function removeTemporaryDirectory(directory) {
    const parent = path.resolve(os.tmpdir());
    const target = path.resolve(directory);
    assert.equal(path.dirname(target), parent);
    assert.match(path.basename(target), /^kezek-openapi-/);
    fs.rmSync(target, { recursive: true, force: true });
}

test('inventory exactly covers AST exports, including .tsx, non-api routes and dynamic segments', () => {
    const { 'openapi.json': full } = buildOpenApi();
    const expected = apiRouteRecords().filter(record => !record.fallback && !record.proxy).flatMap(record => record.methods.map(method => `${method} ${openApiPath(record.route)}`)).sort();
    assert.deepEqual(operations(full), expected);
    assert.ok(full.paths['/api/users/search'].post['x-source-file'].endsWith('route.tsx'));
    assert.ok(full.paths['/auth/callback/google'].GET === undefined);
    assert.ok(full.paths['/auth/callback/google'].get);
    assert.ok(Object.keys(full.paths).some(route => route.startsWith('/admin/')));
    for (const [route, methods] of Object.entries(full.paths)) for (const operation of Object.values(methods)) {
        assert.ok(fs.existsSync(operation['x-manual-contract']));
        if (operation['x-contract-status'] === 'inventory-only') {
            assert.equal(operation.security, undefined);
            assert.equal(operation.requestBody, undefined);
            assert.deepEqual(Object.keys(operation.responses), ['default']);
            assert.deepEqual(operation.parameters.map(parameter => parameter.name), [...route.matchAll(/\{([^}]+)\}/g)].map(match => match[1]));
        }
    }
    const reviewed = Object.entries(full.paths).flatMap(([route, methods]) => Object.entries(methods).filter(([, operation]) => operation['x-contract-status'] !== 'inventory-only').map(([method]) => `${method.toUpperCase()} ${route}`)).sort();
    assert.deepEqual(reviewed, ['POST /api/quick-book-guest', 'POST /api/quick-hold', 'POST /api/staff/shift/close', 'POST /api/staff/shift/items']);
});

test('new catch-all route requires deliberate path modeling', () => {
    assert.equal(openApiPath('/api/staff/[id]/close'), '/api/staff/{id}/close');
    assert.throws(() => openApiPath('/api/[...slug]'), /Review catch-all/);
    assert.throws(() => openApiPath('/api/[[...slug]]'), /Review catch-all/);
});

test('generation is deterministic outside repo cwd and check detects stale artifacts', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kezek-openapi-'));
    const cwd = process.cwd();
    try {
        const before = buildOpenApi();
        process.chdir(directory);
        assert.deepEqual(writeOpenApi(directory), before);
        checkOpenApi(directory);
        fs.appendFileSync(path.join(directory, 'openapi.json'), ' ');
        assert.throws(() => checkOpenApi(directory), /is stale/);
        writeOpenApi(directory);
        checkOpenApi(directory);
        assert.ok(before['openapi.json']['x-reviewed-sources'].includes('apps/web/src/lib/validation/schemas.ts'));
    } finally { process.chdir(cwd); removeTemporaryDirectory(directory); }
});
