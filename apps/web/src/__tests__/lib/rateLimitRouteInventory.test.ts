import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * GET handlers that ask the paid shared store on purpose (RATE_LIMITING.md): each starts a sign-in or calls an outside service, and no page repeats it by itself.
 */
const SHARED_READS = [
    '/api/admin/promotions/debug', '/api/admin/ratings/debug-entities', '/api/auth/yandex/start', '/api/network-check/dns',
    '/api/whatsapp/diagnose', '/api/whatsapp/get-phone-numbers', '/auth/handoff',
];

test('every limited route passes its stable route template explicitly, and a read is counted in memory', () => {
    const root = path.resolve(__dirname, '../../app');
    const failures: string[] = [];
    const sharedReads: string[] = [];
    let calls = 0;
    function walk(directory: string) {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const filename = path.join(directory, entry.name);
            if (entry.isDirectory()) { walk(filename); continue; }
            if (!/^route\.tsx?$/.test(entry.name)) continue;
            const text = fs.readFileSync(filename, 'utf8');
            const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
            const expected = '/' + path.relative(root, directory).split(path.sep)
                .filter(segment => !segment.startsWith('(')).join('/');
            /** A config with the constants of its file written out. */
            const written = (config: string, seen = new Set<string>()): string => config + (config.match(/\b[A-Za-z_]\w*\b/g) ?? []).map(name => {
                const declared = seen.has(name) ? undefined : text.match(new RegExp(`const ${name} = [^;]*;`))?.[0];
                return declared ? written(declared, seen.add(name)) : '';
            }).join('');
            const reads = (node: ts.Node): boolean => (ts.isFunctionDeclaration(node) && node.name?.text === 'GET')
                || (ts.isVariableDeclaration(node) && node.name.getText() === 'GET') || (!!node.parent && reads(node.parent));
            function visit(node: ts.Node) {
                if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'withRateLimit') {
                    calls++;
                    const memory = /RateLimitConfigs\.(read|publicRead|telemetry)\b|inMemory: true/.test(written(node.arguments[1].getText()));
                    if (!memory && reads(node)) sharedReads.push(expected);
                    const route = node.arguments[3];
                    if (node.arguments.length !== 4 || !route || !ts.isStringLiteral(route) || route.text !== expected) {
                        failures.push(path.relative(root, filename));
                    }
                }
                ts.forEachChild(node, visit);
            }
            visit(source);
        }
    }
    walk(root);
    expect(calls).toBeGreaterThanOrEqual(67);
    expect(failures).toEqual([]);
    expect(sharedReads.sort()).toEqual(SHARED_READS);
});
