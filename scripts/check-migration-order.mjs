#!/usr/bin/env node
// Audit A9 (docs/AUDIT_2026-12-21.md): a new migration must sort after every migration that already exists.
// Supabase applies files by their 14-digit prefix; a file dated before the applied ones is skipped on a linked
// project (or applied out of order on a fresh one). Since 2026-12-31… prefixes are already in use, the next files
// continue 2026123149…, 2026123150… or start with 2027…; never an honest earlier date.
//
//   node scripts/check-migration-order.mjs            # pre-commit: staged and untracked files against HEAD
//   node scripts/check-migration-order.mjs --base REF # CI: files of the checkout against REF
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = 'supabase/migrations';
const NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;

const argv = process.argv.slice(2);
const baseIndex = argv.indexOf('--base');
const base = baseIndex >= 0 ? argv[baseIndex + 1] : 'HEAD';

function git(args) {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

let known;
try {
    known = git(['ls-tree', '--name-only', `${base}:${DIR}`]).split('\n').filter(Boolean);
} catch {
    console.log(`check-migration-order: ${base} is not available here; skipped.`);
    process.exit(0);
}

const problems = [];
const current = readdirSync(path.join(ROOT, DIR)).filter((file) => file.endsWith('.sql'));
const versions = new Map();
for (const file of current) {
    const match = NAME.exec(file);
    if (!match) {
        problems.push(`${file}: the name must be <14 digits>_<lower_snake_case>.sql`);
        continue;
    }
    if (versions.has(match[1])) problems.push(`${file}: the version ${match[1]} is also ${versions.get(match[1])}`);
    versions.set(match[1], file);
}

const knownSet = new Set(known);
const highest = known.map((file) => NAME.exec(file)?.[1]).filter(Boolean).sort().pop() ?? '';
for (const file of current.filter((name) => !knownSet.has(name)).sort()) {
    const version = NAME.exec(file)?.[1];
    if (version && version <= highest) {
        problems.push(`${file}: new, but sorts before or at ${highest} (already in ${base}); use a version after it`);
    }
}

if (problems.length) {
    console.error('Migration order check failed (audit A9, CONTRIBUTING «Миграции»):');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
}
console.log(`Migration order: ${current.length} files, new ones sort after ${highest || 'nothing'}.`);
