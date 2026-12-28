// The ignored build step of the site on Vercel ("ignoreCommand" in both vercel.json files): exit code 0 cancels the build, 1 goes on.
// Every build is paid for, and a commit that changes only documents, checks, the app or the database gives the same site. Any doubt
// builds: an extra build costs a little, a missed one leaves people with an old site.
// https://vercel.com/docs/project-configuration/project-settings#ignored-build-step
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** What no page and no route of the site is made of. A path that is not here is taken for a part of the site. */
const NOT_THE_SITE = [
    /^docs\//,
    /\.md$/,
    /^\.(github|claude|cursor|husky)\//,
    /^apps\/mobile\//,
    /^supabase\//,
    /^scripts\//,
    /^apps\/web\/e2e\//,
    /(^|\/)__tests__\//,
    /\.(test|spec)\.tsx?$/,
    // Written from the database for the type checker alone: every import of it is an `import type`, and the test keeps it so.
    /^apps\/web\/src\/types\/supabase\.ts$/,
];

/** A push is built within minutes. An older commit is a person's Redeploy, most often after a variable was changed. */
const FRESH_MINUTES = 30;

export const isPartOfTheSite = (file) => !NOT_THE_SITE.some((rule) => rule.test(file));

/** `files`: what differs from the last successful deployment of the branch; null when that is not known. */
export function decide({ files, ageMinutes }) {
    if (!files) return { build: true, why: 'the last deployment of this branch is not known' };
    if (files.length === 0) return { build: true, why: 'the same commit again: somebody asked for it' };
    if (!(ageMinutes < FRESH_MINUTES)) return { build: true, why: 'not a fresh push: somebody asked for it' };
    const part = files.find(isPartOfTheSite);
    if (part) return { build: true, why: `${part} is a part of the site` };
    return { build: false, why: `none of the ${files.length} changed files is a part of the site` };
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });

/** Vercel's clone holds the ten latest commits: an older deployment cannot be compared with. */
function changedSince(previous) {
    if (!/^[0-9a-f]{40}$/.test(previous ?? '')) return null;
    try {
        return git('diff', '--name-only', '--no-renames', '-z', previous, 'HEAD').split('\0').filter(Boolean);
    } catch {
        return null;
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const files = changedSince(process.env.VERCEL_GIT_PREVIOUS_SHA);
    const ageMinutes = files ? Date.now() / 60_000 - Number(git('log', '-1', '--format=%ct')) / 60 : NaN;
    const { build, why } = decide({ files, ageMinutes });
    console.log(`${build ? 'Building' : 'Not building'}: ${why}.`);
    process.exit(build ? 1 : 0);
}
