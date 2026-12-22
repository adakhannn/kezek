// The site's texts are split in two (apps/web/src/app/_components/i18n/dictionaries): *.client.ts travels with every
// page, *.work.ts only with the pages inside <WorkTexts> (the cabinets of a business, a master and the admin panel).
// A page outside it that uses a work text would show the Russian fallback or the bare key. This check walks the
// imports of every such page, layout and error screen and fails when a module that runs in the browser names a text of
// the work part. Usage: node scripts/check-i18n-client.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const src = 'apps/web/src';
const app = `${src}/app`;
const dictDir = `${app}/_components/i18n/dictionaries`;
const alias = { '@/': `${src}/`, '@core-domain/': 'packages/core-domain/src/', '@shared-client/': 'packages/shared-client/src/' };
const ENTRY = /^(page|layout|error|loading|not-found|global-error|template)\.tsx$/;
const errors = [];

const keysOf = (part) => {
    const keys = new Set();
    for (const [, file] of fs.readFileSync(`${dictDir}/ru.${part}.ts`, 'utf8').matchAll(/from '\.\/([\w.]+)';/g)) {
        for (const [, key] of fs.readFileSync(`${dictDir}/${file}.ts`, 'utf8').matchAll(/^\s+['"]([\w.-]+)['"]\s*:/gm)) keys.add(key);
    }
    return keys;
};
const clientKeys = keysOf('client');
const workKeys = new Set([...keysOf('work')].filter((key) => !clientKeys.has(key)));
if (clientKeys.size < 1000 || workKeys.size < 1000) errors.push(`dictionaries were not read: ${clientKeys.size} client and ${workKeys.size} work texts`);

function resolve(from, spec) {
    const prefix = Object.keys(alias).find((key) => spec.startsWith(key));
    if (!prefix && !spec.startsWith('.')) return null;
    const base = prefix ? alias[prefix] + spec.slice(prefix.length) : path.posix.join(path.posix.dirname(from), spec);
    return ['.ts', '.tsx', '/index.ts', '/index.tsx', ''].map((end) => base + end).find((file) => fs.existsSync(file) && fs.statSync(file).isFile()) ?? null;
}

const modules = new Map();
function read(file) {
    if (modules.has(file)) return modules.get(file);
    const text = fs.readFileSync(file, 'utf8');
    const imports = [];
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[\w*{][^;'"]*?\sfrom\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/g)) {
        const target = m[1] ? null : resolve(file, m[2] ?? m[3]);
        if (target && !target.startsWith(dictDir)) imports.push(target);
    }
    // Whole keys, and the constant start of a composed one: `staff.role.${role}`.
    const named = [];
    for (const [, name, end] of text.matchAll(/['"`]([A-Za-z][\w-]*(?:\.[\w-]+)+)(['"`]|\.?\$\{)/g)) {
        if (end.length === 1) { if (workKeys.has(name)) named.push(name); } else named.push(...[...workKeys].filter((key) => key.startsWith(name)));
    }
    const client = /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use client['"]/.test(text);
    modules.set(file, { client, imports, named });
    return modules.get(file);
}

/** Pages whose layout adds the work texts; the layout itself still counts as outside. */
const wrapped = [];
const entries = [];
(function walk(dir) {
    const layout = `${dir}/layout.tsx`;
    if (fs.existsSync(layout) && /<WorkTexts>/.test(fs.readFileSync(layout, 'utf8'))) { wrapped.push(dir); return; }
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = `${dir}/${item.name}`;
        if (item.isDirectory()) { if (item.name !== '__tests__' && item.name !== 'api') walk(file); } else if (ENTRY.test(item.name)) entries.push(file);
    }
})(app);

for (const entry of entries) {
    const seen = new Set();
    const queue = [[entry, false]];
    while (queue.length) {
        const [file, fromClient] = queue.pop();
        const module = read(file);
        const inBrowser = fromClient || module.client;
        if (seen.has(`${file}|${inBrowser}`)) continue;
        seen.add(`${file}|${inBrowser}`);
        if (inBrowser && module.named.length) {
            const shown = [...new Set(module.named)];
            errors.push(`${entry.slice(app.length)} loads ${file.slice(src.length + 1)}, which uses the work texts ${shown.slice(0, 3).join(', ')}${shown.length > 3 ? ` and ${shown.length - 3} more` : ''}`);
        }
        for (const next of module.imports) queue.push([next, inBrowser]);
    }
}

if (errors.length) {
    console.error(`i18n client part: ${errors.length} problem(s). Move the group to *.client.ts in ru, ky and en, or wrap the pages in <WorkTexts>.`);
    for (const error of errors.slice(0, 40)) console.error(`- ${error}`);
    process.exit(1);
}
console.log(`i18n client part: ${entries.length} entries outside the work cabinets use none of the ${workKeys.size} work texts (${wrapped.map((dir) => dir.slice(app.length)).join(', ')} have them).`);
