import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { decide, isPartOfTheSite } from './vercel-ignore-build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts/vercel-ignore-build.mjs');

test('documents, checks, the app and the database are not the site', () => {
    for (const file of ['docs/BUGS.md', 'README.md', 'apps/web/src/lib/notifications/README.md', '.github/workflows/ci.yml', 'apps/mobile/src/App.tsx',
        'supabase/migrations/20261231760000_booking_client_note.sql', 'scripts/test-queue-and-slots-db.mjs', 'apps/web/e2e/live-queue.spec.ts',
        'apps/web/src/__tests__/api/quick-hold.test.ts', 'packages/core-domain/src/booking/clientNote.test.ts', 'apps/web/src/types/supabase.ts']) assert.equal(isPartOfTheSite(file), false, file);
});

test('everything else is', () => {
    for (const file of ['apps/web/src/app/page.tsx', 'apps/web/public/icon.png', 'apps/web/package.json', 'apps/web/vercel.json', 'vercel.json', 'package.json', 'pnpm-lock.yaml',
        'pnpm-workspace.yaml', '.npmrc', 'packages/shared-client/src/branchHours.ts', 'packages/core-domain/package.json', 'apps/web/src/lib/docs/page.ts', 'something-new/file.ts']) assert.equal(isPartOfTheSite(file), true, file);
});

test('the generated types of the database leave nothing in the site', () => {
    const imports = execFileSync('git', ['grep', '-h', '-E', "types/supabase['\"]", '--', 'apps/web/src', 'packages'], { cwd: root, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    assert.ok(imports.length > 5, 'the types are imported somewhere');
    for (const line of imports) assert.match(line, /^(import|export) type \{/, line);
});

test('one file of the site among many documents is enough', () => {
    assert.equal(decide({ files: ['docs/A.md', 'docs/B.md'], ageMinutes: 1 }).build, false);
    assert.equal(decide({ files: ['docs/A.md', 'apps/web/src/app/page.tsx', 'docs/B.md'], ageMinutes: 1 }).build, true);
});

test('any doubt builds: no last deployment, the same commit, a commit that is not fresh', () => {
    assert.equal(decide({ files: null, ageMinutes: 1 }).build, true);
    assert.equal(decide({ files: [], ageMinutes: 1 }).build, true);
    assert.equal(decide({ files: ['docs/A.md'], ageMinutes: 31 }).build, true);
    assert.equal(decide({ files: ['docs/A.md'], ageMinutes: NaN }).build, true);
});

test('the command itself, in a repository of its own', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kezek-ignore-build-'));
    try {
        const git = (args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
        const commit = (file, env) => {
            fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
            fs.appendFileSync(path.join(repo, file), 'x\n');
            git(['add', '.']);
            git(['commit', '-q', '--no-verify', '-m', file], env);
            return git(['rev-parse', 'HEAD']);
        };
        // run from the folder of the site, as Vercel does
        const exit = (previous) => spawnSync(process.execPath, [script], { cwd: path.join(repo, 'apps/web'), env: { ...process.env, VERCEL_GIT_PREVIOUS_SHA: previous } }).status;
        git(['init', '-q']);
        const site = commit('apps/web/src/page.tsx');
        assert.equal(exit(site), 1, 'the same commit again');
        assert.equal(exit(''), 1, 'the first deployment of a branch');
        const documents = commit('docs/Записи дня.md');
        assert.equal(exit(site), 0, 'documents only');
        assert.equal(exit('0'.repeat(40)), 1, 'a deployment that is not in the clone');
        commit('apps/web/src/page.tsx');
        assert.equal(exit(documents), 1, 'the site changed');
        const later = commit('docs/more.md');
        assert.equal(exit(documents), 1, 'the site changed one commit earlier, and its build failed or was not over');
        commit('docs/old.md', { GIT_COMMITTER_DATE: new Date(Date.now() - 3 * 3_600_000).toISOString() });
        assert.equal(exit(later), 1, 'a redeploy of an old commit');
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
    }
});

test('both Vercel manifests run it from wherever the root directory of the project is', () => {
    for (const file of ['vercel.json', 'apps/web/vercel.json']) {
        assert.equal(JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')).ignoreCommand, 'node "$(git rev-parse --show-toplevel)/scripts/vercel-ignore-build.mjs"', file);
    }
});
